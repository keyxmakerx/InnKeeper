//! Which model writes a turn, and which services get to read it.

pub use inn_protocol::ModelRef;
use inn_protocol::ServiceRef;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Everywhere a model can be set for one turn. Leave out what does not apply: a
/// narrator has only its own, the roleplay's and the user's, and the voice
/// outside the story has those too, after its own.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(export, export_to = "../engine/types/")]
pub struct ModelSettings {
    /// This character in this roleplay.
    #[ts(optional = nullable)]
    pub member: Option<ModelRef>,
    /// The character's group in this roleplay.
    #[ts(optional = nullable)]
    pub group: Option<ModelRef>,
    /// The voice outside the story, in this roleplay.
    #[ts(optional = nullable)]
    pub outside: Option<ModelRef>,
    /// The narrator in this roleplay.
    #[ts(optional = nullable)]
    pub narrator: Option<ModelRef>,
    #[ts(optional = nullable)]
    pub roleplay: Option<ModelRef>,
    /// The character's own default, in any roleplay.
    #[ts(optional = nullable)]
    pub character: Option<ModelRef>,
    /// The user's default.
    #[ts(optional = nullable)]
    pub user: Option<ModelRef>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum ModelSource {
    Member,
    Group,
    Outside,
    Narrator,
    Roleplay,
    Character,
    User,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ModelChoice {
    pub model: ModelRef,
    pub source: ModelSource,
    /// Settings that came first but whose model is not available. If any, the
    /// screen says that another model is being used.
    pub passed_over: Vec<ModelSource>,
}

/// The first model set that is available, from the most to the least specific.
/// None if no set model is available.
pub fn choose_model(settings: ModelSettings, available: &[ModelRef]) -> Option<ModelChoice> {
    let mut passed_over = Vec::new();
    for (model, source) in [
        (settings.member, ModelSource::Member),
        (settings.group, ModelSource::Group),
        (settings.outside, ModelSource::Outside),
        (settings.narrator, ModelSource::Narrator),
        (settings.roleplay, ModelSource::Roleplay),
        (settings.character, ModelSource::Character),
        (settings.user, ModelSource::User),
    ] {
        match model {
            Some(model) if available.contains(&model) => {
                return Some(ModelChoice {
                    model,
                    source,
                    passed_over,
                });
            }
            Some(_) => passed_over.push(source),
            None => {}
        }
    }
    None
}

/// The services about to read a roleplay's text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Readers {
    /// In the order they were given.
    pub services: Vec<ServiceRef>,
    /// Those the user has not yet allowed for this roleplay. If any, ask
    /// before sending anything.
    pub to_ask: Vec<ServiceRef>,
}

/// Works out who would read the text if these models were used, before anything
/// is sent. `allowed` holds the services the roleplay may already go to.
pub fn readers(models: &[ModelRef], allowed: &[ServiceRef]) -> Readers {
    let mut services: Vec<ServiceRef> = Vec::new();
    for model in models {
        if !services.contains(&model.service) {
            services.push(model.service);
        }
    }
    let to_ask = services
        .iter()
        .filter(|service| !allowed.contains(service))
        .copied()
        .collect();
    Readers { services, to_ask }
}

#[cfg(test)]
mod tests {
    use uuid::Uuid;

    use super::*;

    fn service(n: u128) -> ServiceRef {
        ServiceRef::Own(Uuid::from_u128(n))
    }

    fn model(n: u128) -> ModelRef {
        ModelRef {
            service: service(n),
            model: "m".to_owned().into(),
        }
    }

    #[test]
    fn the_most_specific_available_model_wins() {
        let all = ModelSettings {
            member: Some(model(0)),
            group: Some(model(1)),
            outside: Some(model(2)),
            narrator: Some(model(3)),
            roleplay: Some(model(4)),
            character: Some(model(5)),
            user: Some(model(6)),
        };
        let order = [
            ModelSource::Member,
            ModelSource::Group,
            ModelSource::Outside,
            ModelSource::Narrator,
            ModelSource::Roleplay,
            ModelSource::Character,
            ModelSource::User,
        ];
        let models: Vec<ModelRef> = (0..7).map(model).collect();
        for gone in 0..7 {
            let choice = choose_model(all.clone(), &models[gone..]).unwrap();
            assert_eq!(choice.model, models[gone]);
            assert_eq!(choice.source, order[gone]);
            assert_eq!(choice.passed_over, order[..gone]);
        }
        assert_eq!(choose_model(all, &[]), None);
    }

    #[test]
    fn unset_levels_are_not_reported() {
        let settings = ModelSettings {
            user: Some(model(1)),
            ..ModelSettings::default()
        };
        assert!(
            choose_model(settings, &[model(1)])
                .unwrap()
                .passed_over
                .is_empty()
        );
    }

    #[test]
    fn a_new_service_needs_asking_once() {
        let models = [model(2), model(1), model(2)];
        let readers = readers(&models, &[service(1)]);
        assert_eq!(readers.services, [service(2), service(1)]);
        assert_eq!(readers.to_ask, [service(2)]);
        // The server cannot name its own service like one of the user's.
        let mut posing = model(1);
        posing.service = ServiceRef::Global(Uuid::from_u128(1));
        let to_ask = super::readers(&[posing.clone()], &[service(1)]).to_ask;
        assert_eq!(to_ask, [posing.service]);
    }
}
