//! The AI services an admin offers, and the models on them.
//!
//! The admin pages call these functions. None of them returns a key.

use inn_protocol::{
    AiJob, ErrorCode, ModelPurpose, OfferedModel, PictureSetup, Private, ProviderKind,
};
use inn_providers::Service;
use sqlx::{FromRow, SqliteConnection, SqlitePool, types::Json};
use url::{Host, Url};
use uuid::Uuid;

use super::seal;
use crate::{error::ApiError, secret::ServerSecret};

/// What an admin sees of a service.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServiceInfo {
    pub id: Uuid,
    pub name: String,
    pub kind: ProviderKind,
    pub base_url: String,
    pub has_key: bool,
}

#[derive(Debug, Clone)]
pub struct ServiceSettings {
    /// Users see it when they decide whether this service may read a roleplay.
    pub name: String,
    pub kind: ProviderKind,
    /// See [`Service::base_url`]. A private address is fine: only an admin can
    /// enter one.
    pub base_url: String,
}

#[derive(Debug, Clone)]
pub enum KeyChange {
    /// Refused when the address or kind changes, or the key would go to
    /// somebody it was not entered for.
    Keep,
    Set(Private<String>),
    Remove,
}

#[derive(Debug, Clone, PartialEq, FromRow)]
pub struct ModelRow {
    pub id: Uuid,
    pub service_id: Uuid,
    #[sqlx(flatten)]
    pub settings: ModelSettings,
}

#[derive(Debug, Clone, PartialEq, FromRow)]
pub struct ModelSettings {
    /// The service's own name for it.
    pub model: String,
    /// The name users see.
    pub name: String,
    #[sqlx(try_from = "String")]
    pub purpose: Purpose,
    pub context_tokens: Option<u32>,
    pub explicit_allowed: bool,
    /// It can call tools, which the assistant needs.
    pub tools: bool,
    /// Users see and use only models that are switched on.
    pub enabled: bool,
    #[sqlx(json(nullable))]
    pub picture_setup: Option<PictureSetup>,
}

/// As stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Purpose(pub ModelPurpose);

impl Purpose {
    fn name(self) -> &'static str {
        match self.0 {
            ModelPurpose::Chat => "chat",
            ModelPurpose::Decisions => "decisions",
            ModelPurpose::Pictures => "pictures",
            ModelPurpose::Speech => "speech",
        }
    }
}

impl TryFrom<String> for Purpose {
    type Error = ApiError;

    fn try_from(name: String) -> Result<Self, ApiError> {
        match name.as_str() {
            "chat" => Ok(Self(ModelPurpose::Chat)),
            "decisions" => Ok(Self(ModelPurpose::Decisions)),
            "pictures" => Ok(Self(ModelPurpose::Pictures)),
            "speech" => Ok(Self(ModelPurpose::Speech)),
            _ => Err(ApiError(ErrorCode::Internal)),
        }
    }
}

#[derive(FromRow)]
struct ServiceRow {
    id: Uuid,
    name: String,
    kind: String,
    base_url: String,
    sealed_key: Option<Vec<u8>>,
}

pub async fn list(db: &SqlitePool) -> Result<Vec<ServiceInfo>, ApiError> {
    let rows: Vec<ServiceRow> =
        sqlx::query_as("SELECT id, name, kind, base_url, sealed_key FROM services ORDER BY name")
            .fetch_all(db)
            .await?;
    rows.into_iter()
        .map(|row| {
            Ok(ServiceInfo {
                id: row.id,
                kind: kind_from(&row.kind)?,
                name: row.name,
                base_url: row.base_url,
                has_key: row.sealed_key.is_some(),
            })
        })
        .collect()
}

pub async fn add(
    db: &mut SqliteConnection,
    secret: &ServerSecret,
    settings: ServiceSettings,
    key: Option<Private<String>>,
) -> Result<Uuid, ApiError> {
    let id = Uuid::new_v4();
    let base_url = usable_address(&settings)?;
    let sealed = key
        .map(|key| seal::seal(secret, &owner(id, settings.kind, &base_url), &key))
        .transpose()?;
    sqlx::query(
        "INSERT INTO services (id, name, kind, base_url, sealed_key) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(settings.name)
    .bind(kind_name(settings.kind))
    .bind(base_url)
    .bind(sealed)
    .execute(db)
    .await?;
    Ok(id)
}

pub async fn update(
    db: &mut SqliteConnection,
    secret: &ServerSecret,
    id: Uuid,
    settings: ServiceSettings,
    key: KeyChange,
) -> Result<(), ApiError> {
    let base_url = usable_address(&settings)?;
    let kind = kind_name(settings.kind);
    let sealed = match key {
        KeyChange::Set(key) => Some(seal::seal(
            secret,
            &owner(id, settings.kind, &base_url),
            &key,
        )?),
        KeyChange::Remove => None,
        KeyChange::Keep => {
            // One statement, so nothing can change between check and write.
            let changed = sqlx::query(
                "UPDATE services SET name = ?1, kind = ?2, base_url = ?3 \
                 WHERE id = ?4 AND (sealed_key IS NULL OR (kind = ?2 AND base_url = ?3))",
            )
            .bind(settings.name)
            .bind(kind)
            .bind(base_url)
            .bind(id)
            .execute(&mut *db)
            .await?;
            if changed.rows_affected() == 1 {
                return Ok(());
            }
            let exists: bool =
                sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM services WHERE id = ?)")
                    .bind(id)
                    .fetch_one(db)
                    .await?;
            return Err(ApiError(if exists {
                ErrorCode::BadRequest
            } else {
                ErrorCode::NotFound
            }));
        }
    };
    let changed = sqlx::query(
        "UPDATE services SET name = ?, kind = ?, base_url = ?, sealed_key = ? WHERE id = ?",
    )
    .bind(settings.name)
    .bind(kind)
    .bind(base_url)
    .bind(sealed)
    .bind(id)
    .execute(db)
    .await?;
    found(changed.rows_affected())
}

/// Its models go with it.
pub async fn remove(db: &mut SqliteConnection, id: Uuid) -> Result<(), ApiError> {
    let changed = sqlx::query("DELETE FROM services WHERE id = ?")
        .bind(id)
        .execute(db)
        .await?;
    found(changed.rows_affected())
}

pub async fn list_models(db: &SqlitePool) -> Result<Vec<ModelRow>, ApiError> {
    Ok(sqlx::query_as(
        "SELECT id, service_id, model, name, purpose, context_tokens, explicit_allowed, tools, \
         enabled, picture_setup FROM service_models ORDER BY name",
    )
    .fetch_all(db)
    .await?)
}

/// The address as it is stored, if the service can be used in this language. See
/// [`Service::listens`].
fn usable_address(settings: &ServiceSettings) -> Result<String, ApiError> {
    let base_url = address(&settings.base_url)?;
    if !global(settings.kind, base_url.clone(), String::new()).listens() {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    Ok(base_url)
}

/// As it is asked for everyone, without its key.
fn global(kind: ProviderKind, base_url: String, model: String) -> Service {
    Service {
        kind,
        base_url: base_url.into(),
        key: None,
        model: model.into(),
        no_retention: true,
    }
}

/// Refuses a model that nobody could use. See [`Service::takes`].
async fn check_model(
    db: &mut SqliteConnection,
    service_id: Uuid,
    model: &ModelSettings,
) -> Result<(), ApiError> {
    let found: Option<(String, String)> =
        sqlx::query_as("SELECT kind, base_url FROM services WHERE id = ?")
            .bind(service_id)
            .fetch_optional(db)
            .await?;
    let (kind, base_url) = found.ok_or(ApiError(ErrorCode::NotFound))?;
    let service = global(kind_from(&kind)?, base_url, model.model.clone());
    if service.takes(model.purpose.0) {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::BadRequest))
    }
}

/// Answers `Conflict` if the service already has this model.
pub async fn add_model(
    db: &mut SqliteConnection,
    service_id: Uuid,
    model: ModelSettings,
) -> Result<Uuid, ApiError> {
    check_model(db, service_id, &model).await?;
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO service_models \
         (id, service_id, model, name, purpose, context_tokens, explicit_allowed, tools, enabled, \
         picture_setup) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(service_id)
    .bind(model.model)
    .bind(model.name)
    .bind(model.purpose.name())
    .bind(model.context_tokens)
    .bind(model.explicit_allowed)
    .bind(model.tools)
    .bind(model.enabled)
    .bind(model.picture_setup.map(Json))
    .execute(db)
    .await
    .map_err(refused)?;
    Ok(id)
}

pub async fn update_model(
    db: &mut SqliteConnection,
    id: Uuid,
    model: ModelSettings,
) -> Result<(), ApiError> {
    let service_id: Option<Uuid> =
        sqlx::query_scalar("SELECT service_id FROM service_models WHERE id = ?")
            .bind(id)
            .fetch_optional(&mut *db)
            .await?;
    let service_id = service_id.ok_or(ApiError(ErrorCode::NotFound))?;
    check_model(db, service_id, &model).await?;
    let changed = sqlx::query(
        "UPDATE service_models SET model = ?, name = ?, purpose = ?, context_tokens = ?, \
         explicit_allowed = ?, tools = ?, enabled = ?, picture_setup = ? WHERE id = ?",
    )
    .bind(model.model)
    .bind(model.name)
    .bind(model.purpose.name())
    .bind(model.context_tokens)
    .bind(model.explicit_allowed)
    .bind(model.tools)
    .bind(model.enabled)
    .bind(model.picture_setup.map(Json))
    .bind(id)
    .execute(db)
    .await
    .map_err(refused)?;
    found(changed.rows_affected())
}

pub async fn remove_model(db: &mut SqliteConnection, id: Uuid) -> Result<(), ApiError> {
    let changed = sqlx::query("DELETE FROM service_models WHERE id = ?")
        .bind(id)
        .execute(db)
        .await?;
    found(changed.rows_affected())
}

/// What the admin has models do for everyone who has not picked one.
pub struct Starting(Vec<(String, Uuid)>);

impl Starting {
    /// Without a job that the model can no longer do.
    pub fn of(&self, model: Uuid, purpose: ModelPurpose) -> Vec<AiJob> {
        let is_set = |job: AiJob| {
            let known = |(name, id): &(String, Uuid)| name == job_name(job) && *id == model;
            self.0.iter().any(known)
        };
        let jobs = AiJob::ALL.into_iter();
        jobs.filter(|job| job.suits(purpose) && is_set(*job))
            .collect()
    }
}

pub async fn starting(db: &SqlitePool) -> Result<Starting, ApiError> {
    let rows = sqlx::query_as("SELECT job, model_id FROM starting_models")
        .fetch_all(db)
        .await?;
    Ok(Starting(rows))
}

pub async fn set_starting(
    db: &mut SqliteConnection,
    job: AiJob,
    model: Option<Uuid>,
) -> Result<(), ApiError> {
    let Some(model) = model else {
        sqlx::query("DELETE FROM starting_models WHERE job = ?")
            .bind(job_name(job))
            .execute(db)
            .await?;
        return Ok(());
    };
    let purpose: Option<String> =
        sqlx::query_scalar("SELECT purpose FROM service_models WHERE id = ?")
            .bind(model)
            .fetch_optional(&mut *db)
            .await?;
    let purpose = Purpose::try_from(purpose.ok_or(ApiError(ErrorCode::NotFound))?)?;
    if !job.suits(purpose.0) {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    sqlx::query("INSERT OR REPLACE INTO starting_models (job, model_id) VALUES (?, ?)")
        .bind(job_name(job))
        .bind(model)
        .execute(db)
        .await?;
    Ok(())
}

/// As it is stored.
fn job_name(job: AiJob) -> &'static str {
    match job {
        AiJob::Story => "story",
        AiJob::Director => "director",
        AiJob::Background => "background",
        AiJob::Keeper => "keeper",
        AiJob::Pictures => "pictures",
    }
}

/// The models users can pick.
pub async fn offered(
    db: &SqlitePool,
    secret: &ServerSecret,
) -> Result<Vec<OfferedModel>, ApiError> {
    #[derive(FromRow)]
    struct Row {
        service_id: Uuid,
        service_name: String,
        kind: String,
        base_url: String,
        id: Uuid,
        model: String,
        name: String,
        #[sqlx(try_from = "String")]
        purpose: Purpose,
        context_tokens: Option<u32>,
        explicit_allowed: bool,
        tools: bool,
    }
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT service_id, s.name AS service_name, kind, base_url, \
         m.id, model, m.name, purpose, context_tokens, explicit_allowed, tools \
         FROM service_models m JOIN services s ON s.id = service_id \
         WHERE enabled = 1 ORDER BY m.name",
    )
    .fetch_all(db)
    .await?;
    let starting = starting(db).await?;
    rows.into_iter()
        .filter_map(|row| {
            let kind = match kind_from(&row.kind) {
                Ok(kind) => kind,
                Err(error) => return Some(Err(error)),
            };
            let service = global(kind, row.base_url.clone(), row.model.clone());
            // One that was added before this was checked.
            service.takes(row.purpose.0).then_some(Ok((row, service)))
        })
        .map(|found| {
            let (row, service) = found?;
            let url = stored(&row.base_url)?;
            let mut accepts = service.accepts();
            if !row.tools && accepts.tools {
                accepts.tools = false;
                accepts.tools_note = Some("The admin says this model has no tools.".into());
            }
            Ok(OfferedModel {
                id: row.id,
                reader: reader(secret, row.service_id, service.kind, &url),
                service_name: row.service_name,
                local: stays_nearby(&url),
                name: row.name,
                purpose: row.purpose.0,
                context_tokens: row.context_tokens,
                explicit_allowed: row.explicit_allowed,
                accepts,
                starts_as: starting.of(row.id, row.purpose.0),
            })
        })
        .collect()
}

/// See [`OfferedModel::reader`]. The path is part of it, because some gateways
/// pick the company by it. A new key asks nobody again, so it is not. Derived
/// from the secret, so nobody can test a guess at the address against it.
fn reader(secret: &ServerSecret, id: Uuid, kind: ProviderKind, url: &Url) -> Uuid {
    let (kind, origin) = (kind_name(kind), url.origin().ascii_serialization());
    let path = url.path();
    let key = secret.derive(&format!("innkeeper/v1/reader/{id}/{kind}/{origin}{path}"));
    let (bytes, _) = key.split_first_chunk().expect("32 bytes hold 16");
    uuid::Builder::from_random_bytes(*bytes).into_uuid()
}

/// Where the voice helper of `compose.yaml` answers. It costs nobody anything, so
/// what it reads aloud counts towards no limit.
pub(super) const VOICES_ADDRESS: &str = "http://voice-helper:8080/v1";

/// Where the scene director's container answers. See `compose.director.yaml`.
pub const DIRECTOR_ADDRESS: &str = "http://scene-director:8080/v1";
/// The container has this one model and looks at no name.
pub const DIRECTOR_MODEL: &str = "d1-2B";

/// Whether a service has this address, written the way [`add`] stores it.
pub async fn is_offered(db: &mut SqliteConnection, address: &str) -> Result<bool, ApiError> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM services WHERE base_url = ?)")
            .bind(address)
            .fetch_one(db)
            .await?,
    )
}

/// What an admin times: a model that directs scenes, switched on or not, or the
/// container.
pub(super) async fn director(
    db: &SqlitePool,
    secret: &ServerSecret,
    model: Option<Uuid>,
) -> Result<Service, ApiError> {
    let Some(id) = model else {
        return Ok(Service {
            kind: ProviderKind::OpenaiCompatible,
            base_url: DIRECTOR_ADDRESS.to_owned().into(),
            key: None,
            model: DIRECTOR_MODEL.to_owned().into(),
            no_retention: true,
        });
    };
    let found: Option<(Uuid, String)> = sqlx::query_as(
        "SELECT service_id, model FROM service_models WHERE id = ? AND purpose = 'decisions'",
    )
    .bind(id)
    .fetch_optional(db)
    .await?;
    let (service, model) = found.ok_or(ApiError(ErrorCode::NotFound))?;
    load(db, secret, service, model).await
}

pub(super) struct Chosen {
    pub service_id: Uuid,
    pub service: Service,
    pub picture_setup: Option<PictureSetup>,
}

/// Everything needed to call the service behind an offered model, if it is
/// still the one the user agreed to and takes this kind of request.
pub(super) async fn for_model(
    db: &SqlitePool,
    secret: &ServerSecret,
    model: Uuid,
    agreed: Uuid,
    purpose: ModelPurpose,
) -> Result<Chosen, ApiError> {
    let found: Option<(Uuid, String, Option<Json<PictureSetup>>)> = sqlx::query_as(
        "SELECT service_id, model, picture_setup FROM service_models \
         WHERE id = ? AND purpose = ? AND enabled = 1",
    )
    .bind(model)
    .bind(Purpose(purpose).name())
    .fetch_optional(db)
    .await?;
    let (service_id, model, setup) = found.ok_or(ApiError(ErrorCode::NotFound))?;
    let service = load(db, secret, service_id, model).await?;
    let url = stored(service.base_url.expose())?;
    if reader(secret, service_id, service.kind, &url) != agreed {
        return Err(ApiError(ErrorCode::Conflict));
    }
    if !service.takes(purpose) {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    Ok(Chosen {
        service_id,
        service,
        picture_setup: setup.map(|setup| setup.0),
    })
}

pub(super) async fn load(
    db: &SqlitePool,
    secret: &ServerSecret,
    id: Uuid,
    model: String,
) -> Result<Service, ApiError> {
    let row: Option<ServiceRow> =
        sqlx::query_as("SELECT id, name, kind, base_url, sealed_key FROM services WHERE id = ?")
            .bind(id)
            .fetch_optional(db)
            .await?;
    let row = row.ok_or(ApiError(ErrorCode::NotFound))?;
    let kind = kind_from(&row.kind)?;
    let key = match row.sealed_key {
        None => None,
        Some(sealed) => {
            let key = seal::open(secret, &owner(id, kind, &row.base_url), &sealed);
            if key.is_none() {
                tracing::error!(service = %id, "the key of an AI service does not open: enter it again");
                return Err(ApiError(ErrorCode::Internal));
            }
            key
        }
    };
    Ok(Service {
        kind,
        base_url: row.base_url.into(),
        key,
        model: model.into(),
        no_retention: true,
    })
}

/// What a sealed key is bound to.
fn owner(id: Uuid, kind: ProviderKind, base_url: &str) -> Vec<u8> {
    [
        id.as_bytes().as_slice(),
        kind_name(kind).as_bytes(),
        b"\0",
        base_url.as_bytes(),
    ]
    .concat()
}

fn found(rows: u64) -> Result<(), ApiError> {
    if rows == 1 {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::NotFound))
    }
}

fn refused(error: sqlx::Error) -> ApiError {
    match &error {
        sqlx::Error::Database(e) if e.is_unique_violation() => ApiError(ErrorCode::Conflict),
        sqlx::Error::Database(e) if e.is_foreign_key_violation() => ApiError(ErrorCode::NotFound),
        _ => error.into(),
    }
}

fn kind_name(kind: ProviderKind) -> &'static str {
    match kind {
        ProviderKind::OpenaiCompatible => "openai_compatible",
        ProviderKind::Anthropic => "anthropic",
        ProviderKind::Gemini => "gemini",
        ProviderKind::Automatic1111 => "automatic1111",
        ProviderKind::Comfyui => "comfyui",
    }
}

fn kind_from(name: &str) -> Result<ProviderKind, ApiError> {
    match name {
        "openai_compatible" => Ok(ProviderKind::OpenaiCompatible),
        "anthropic" => Ok(ProviderKind::Anthropic),
        "gemini" => Ok(ProviderKind::Gemini),
        "automatic1111" => Ok(ProviderKind::Automatic1111),
        "comfyui" => Ok(ProviderKind::Comfyui),
        _ => Err(ApiError(ErrorCode::Internal)),
    }
}

/// Checks an address and writes it one way. Plain http would show the text to
/// everyone on the path, so it is accepted only inside the admin's own network.
fn address(value: &str) -> Result<String, ApiError> {
    let problem = ApiError(ErrorCode::BadRequest);
    // The parser that `reqwest` uses, so both read the same host and port.
    let mut url = Url::parse(value.trim()).map_err(|_| problem)?;
    if let Some(host) = url.domain().and_then(|host| host.strip_suffix('.')) {
        let host = host.to_owned();
        url.set_host(Some(&host)).map_err(|_| problem)?;
    }
    let secure = url.scheme() == "https" || (url.scheme() == "http" && is_nearby(&url));
    let plain = url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none();
    if !secure || !plain {
        return Err(problem);
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

/// An address written by [`address`].
fn stored(base_url: &str) -> Result<Url, ApiError> {
    Url::parse(base_url).map_err(|_| ApiError(ErrorCode::Internal))
}

/// The helper of `compose.yaml` that hands the text on to Maple.
const MAPLE_HELPER: &str = "maple-proxy";

/// Whether the text is read there, and does not only pass through.
fn stays_nearby(url: &Url) -> bool {
    is_nearby(url) && url.domain() != Some(MAPLE_HELPER)
}

fn is_nearby(url: &Url) -> bool {
    match url.host() {
        Some(Host::Ipv4(ip)) => ip.is_loopback() || ip.is_private(),
        Some(Host::Ipv6(ip)) => ip.is_loopback() || ip.is_unique_local(),
        // A name without a dot is a container or a computer on the network.
        Some(Host::Domain(name)) => {
            !name.contains('.')
                || [".internal", ".local", ".lan", ".home.arpa"]
                    .iter()
                    .any(|end| name.ends_with(end))
        }
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use inn_protocol::{ChatMessage, ChatParams, ChatRole};
    use inn_providers::{Caller, Chat, chat_call};

    use super::*;

    #[tokio::test]
    async fn global_services_are_always_told_to_keep_nothing() {
        let db = SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::migrate!().run(&db).await.unwrap();
        let dir = tempfile::tempdir().unwrap();
        let secret = ServerSecret::load_or_create(&dir.path().join("a")).unwrap();
        for base_url in [
            "https://openrouter.ai/api/v1",
            "https://openrouter.ai./api/v1",
            "https://api.redpill.ai/v1",
            "https://api.nano-gpt.com/api/v1",
        ] {
            let settings = ServiceSettings {
                name: "Router".into(),
                kind: ProviderKind::OpenaiCompatible,
                base_url: base_url.into(),
            };
            let id = add(&mut db.acquire().await.unwrap(), &secret, settings, None)
                .await
                .unwrap();
            let service = load(&db, &secret, id, "small".into()).await.unwrap();
            let messages = [ChatMessage::new(ChatRole::User, "Any rooms?")];
            let chat = Chat {
                messages: &messages,
                params: &ChatParams::default(),
                tools: &[],
                repeats: 0,
                choices: &[],
            };
            let call = chat_call(&service, &chat, Caller::Server).unwrap();
            let body: serde_json::Value =
                serde_json::from_str(call.body.unwrap().expose()).unwrap();
            assert_eq!(body["provider"]["zdr"], true, "{base_url}");
            let (deny, verified) = (
                base_url.contains("openrouter"),
                base_url.contains("redpill"),
            );
            assert_eq!(body["provider"]["data_collection"] == "deny", deny);
            assert_eq!(body["provider"]["aci_verified"] == true, verified);
        }
    }

    #[test]
    fn nearby_is_worked_out_from_where_an_address_leads() {
        for (given, nearby) in [
            ("https://openrouter.ai/api/v1", false),
            ("http://ollama:11434/v1", true),
            ("http://[::1]:8080/v1", true),
            ("https://8.8.8.8", false),
            // The same computer, written as one number.
            ("https://134744072", false),
            ("https://[::ffff:8.8.8.8]", false),
        ] {
            let url = stored(&address(given).unwrap()).unwrap();
            assert_eq!(is_nearby(&url), nearby, "{given}");
        }
    }

    #[test]
    fn the_helper_of_maple_may_be_asked_without_https_but_is_not_the_reader() {
        for given in ["http://maple-proxy:8080/v1", "http://Maple-Proxy.:8080/v1"] {
            let url = stored(&address(given).unwrap()).unwrap();
            assert!(!stays_nearby(&url), "{given}");
        }
        assert!(stays_nearby(&stored("http://ollama:11434/v1").unwrap()));
    }

    #[test]
    fn addresses_are_checked_and_written_one_way() {
        for (given, kept) in [
            (
                "https://OpenRouter.ai/api/v1/",
                "https://openrouter.ai/api/v1",
            ),
            ("https://api.anthropic.com", "https://api.anthropic.com"),
            ("http://ollama:11434/v1", "http://ollama:11434/v1"),
            ("http://192.168.1.20:8080", "http://192.168.1.20:8080"),
            ("http://[::1]:8080/v1", "http://[::1]:8080/v1"),
            ("http://2130706433:8080/v1", "http://127.0.0.1:8080/v1"),
            (
                "https://openrouter.ai./api/v1",
                "https://openrouter.ai/api/v1",
            ),
            (
                "http://host.docker.internal:1234/v1",
                "http://host.docker.internal:1234/v1",
            ),
        ] {
            assert_eq!(address(given), Ok(kept.to_owned()), "{given}");
        }
        for bad in [
            "",
            "openrouter.ai/api/v1",
            "http://openrouter.ai/api/v1",
            "http://8.8.8.8/v1",
            "http://134744072/v1",
            "http://0x08080808/v1",
            "https://h.example:99999/v1",
            "https://h.example/v1#part",
            "http://169.254.169.254/latest",
            "https://key@openrouter.ai",
            "https://openrouter.ai/?key=1",
            "ftp://ollama/v1",
        ] {
            assert!(address(bad).is_err(), "{bad}");
        }
    }
}
