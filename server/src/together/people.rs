//! Who is in a shared story: opening one, links, letting in, leaving and ending.

use std::collections::BTreeSet;

use inn_protocol::{
    AskToJoin, BOX_ASK, BOX_KEY, ErrorCode, HandedKey, JoinAsk, JoinLinkContent, JoinLinkInfo,
    LeaveTogether, LeftStory, LetIn, MAX_PLAYERS, NewJoinLink, NewTogetherKey, OpenJoinLink,
    PlayerList, SEALED_OVERHEAD, StartTogether, StopJoinLink, TogetherInfo, TogetherList,
    TogetherPlayer, TogetherState,
};
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use super::{
    DAY, MAX_ASK, MAX_KEY, Visitor, boxed, invite, number, sealed_for, sha256,
    store::{Member, member, next_numbers},
    today,
};
use crate::{
    auth::vaults,
    error::ApiError,
    input::{fixed_bytes, to_base64},
    shares::moderation,
    storage,
};

const OPENS_FOR: i64 = 7 * DAY;
/// How long a story stays after its end, and how long somebody who left can still
/// delete what they wrote.
const STAYS_FOR: i64 = 30 * DAY;
/// Limits for one user.
const MOST_HOSTED: i64 = 20;
const MOST_PLAYED: i64 = 50;
const MOST_ASKS: i64 = 10;
/// Open links for one story.
const MOST_LINKS: i64 = 10;
/// More keys than any story needs, so that nobody can fill the disk with them.
const MOST_VAULTS: i64 = 500;
const MAX_LIST: usize = SEALED_OVERHEAD + (256 << 10);

impl Visitor {
    pub async fn list(&self) -> Result<TogetherList, ApiError> {
        let mut db = self.db.begin().await?;
        let user = self.session.user;
        let ids: Vec<Uuid> = sqlx::query_scalar(
            "SELECT story FROM together_players JOIN together_stories AS s ON s.id = story \
             WHERE together_players.user_id = ?1 AND left_day IS NULL \
             AND (s.last_day IS NULL OR s.last_day >= ?2) ORDER BY s.rowid",
        )
        .bind(user)
        .bind(today())
        .fetch_all(&mut *db)
        .await?;
        let mut stories = Vec::new();
        for id in ids {
            let me = member(&mut db, id, user).await?;
            stories.push(info(&mut db, &me).await?);
        }
        let asked = sqlx::query_scalar(
            "SELECT player FROM together_asks JOIN together_links ON id = link \
             WHERE user_id = ? AND last_day >= ?",
        )
        .bind(user)
        .bind(today())
        .fetch_all(&mut *db)
        .await?;
        let left: Vec<(Uuid, Uuid, i64)> = sqlx::query_as(
            "SELECT story, id, left_day FROM together_players \
             WHERE user_id = ? AND left_day >= ? ORDER BY left_day, story",
        )
        .bind(user)
        .bind(today() - STAYS_FOR)
        .fetch_all(&mut *db)
        .await?;
        let left = left.into_iter().map(|(story, player, day)| LeftStory {
            story,
            player,
            last_day: day + STAYS_FOR,
        });
        Ok(TogetherList {
            stories,
            asked,
            left: left.collect(),
        })
    }

    pub async fn start(&self, ask: &StartTogether) -> Result<TogetherInfo, ApiError> {
        let user = self.session.user;
        let list = sealed_for(ask.vault, &ask.players.blob, MAX_LIST)?;
        let list_number = number(ask.players.number)?;
        let mut db = self.session.write(&self.db).await?;
        let own_vault = vaults::shown_in_use(&mut db, user, self.session.id).await?;
        let hosted: i64 =
            sqlx::query_scalar("SELECT count(*) FROM together_stories WHERE user_id = ?")
                .bind(user)
                .fetch_one(&mut *db)
                .await?;
        if hosted >= MOST_HOSTED {
            return Err(ApiError(ErrorCode::RateLimited));
        }
        let used = storage::used(&mut db, user).await?;
        let made = sqlx::query(
            "INSERT INTO together_stories (id, user_id, host, vault, list_number, list) \
             VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
        )
        .bind(ask.story)
        .bind(user)
        .bind(ask.player)
        .bind(ask.vault)
        .bind(list_number)
        .bind(list)
        .execute(&mut *db)
        .await?;
        if made.rows_affected() == 0 {
            return Err(ApiError(ErrorCode::Conflict));
        }
        add_vault(&mut db, ask.story, ask.vault).await?;
        add_player(&mut db, ask.story, ask.player, user, own_vault).await?;
        storage::check_room(&mut db, user, used, self.storage).await?;
        let me = member(&mut db, ask.story, user).await?;
        let info = info(&mut db, &me).await?;
        db.commit().await?;
        Ok(info)
    }

    pub async fn links(&self, story: Uuid) -> Result<Vec<JoinLinkInfo>, ApiError> {
        let mut db = self.db.begin().await?;
        member(&mut db, story, self.session.user)
            .await?
            .require_host()?;
        let rows: Vec<(Uuid, i64, bool)> = sqlx::query_as(
            "SELECT id, last_day, EXISTS (SELECT 1 FROM together_asks WHERE link = id) \
             FROM together_links WHERE story = ? AND last_day >= ? ORDER BY rowid",
        )
        .bind(story)
        .bind(today())
        .fetch_all(&mut *db)
        .await?;
        let links =
            rows.into_iter()
                .map(|(id, last_day, used)| JoinLinkInfo { id, last_day, used });
        Ok(links.collect())
    }

    pub async fn new_link(&self, ask: &NewJoinLink) -> Result<JoinLinkInfo, ApiError> {
        let find_hash = fixed_bytes::<32>(ask.find_hash.expose())?;
        let blob = invite(&ask.blob)?;
        let (mut db, me) = self.enter(ask.story).await?;
        me.require_host()?;
        me.require_open()?;
        if moderation::is_stopped(&mut db, self.session.user).await? {
            return Err(ApiError(ErrorCode::Forbidden));
        }
        let open: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM together_links WHERE story = ? AND last_day >= ?",
        )
        .bind(me.story)
        .bind(today())
        .fetch_one(&mut *db)
        .await?;
        if open >= MOST_LINKS {
            return Err(ApiError(ErrorCode::RateLimited));
        }
        let link = JoinLinkInfo {
            id: Uuid::new_v4(),
            last_day: today() + OPENS_FOR,
            used: false,
        };
        let made = sqlx::query(
            "INSERT INTO together_links (id, story, find_hash, last_day, blob) \
             VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
        )
        .bind(link.id)
        .bind(me.story)
        .bind(&find_hash[..])
        .bind(link.last_day)
        .bind(blob)
        .execute(&mut *db)
        .await?;
        if made.rows_affected() == 0 {
            return Err(ApiError(ErrorCode::Conflict));
        }
        db.commit().await?;
        Ok(link)
    }

    pub async fn stop_link(&self, ask: &StopJoinLink) -> Result<(), ApiError> {
        let (mut db, me) = self.enter(ask.story).await?;
        me.require_host()?;
        let done = sqlx::query("DELETE FROM together_links WHERE story = ? AND id = ?")
            .bind(me.story)
            .bind(ask.id)
            .execute(&mut *db)
            .await?;
        if done.rows_affected() == 0 {
            return Err(ApiError(ErrorCode::NotFound));
        }
        db.commit().await?;
        self.rooms.changed(me.story);
        Ok(())
    }

    /// Looking uses nothing up.
    pub async fn open_link(&self, ask: &OpenJoinLink) -> Result<JoinLinkContent, ApiError> {
        let find = fixed_bytes::<32>(ask.find.expose())?;
        let mut db = self.db.begin().await?;
        let link = find_link(&mut db, sha256(&find), self.session.user).await?;
        Ok(JoinLinkContent {
            blob: to_base64(&link.blob),
        })
    }

    /// Asking again with the same link is fine for the same person, because an
    /// answer can get lost. The first ask stays.
    pub async fn ask(&self, ask: &AskToJoin) -> Result<(), ApiError> {
        let user = self.session.user;
        let find = fixed_bytes::<32>(ask.find.expose())?;
        let blob = boxed(BOX_ASK, &ask.blob, MAX_ASK)?;
        let mut db = self.session.write(&self.db).await?;
        let own_vault = vaults::shown_in_use(&mut db, user, self.session.id).await?;
        let link = find_link(&mut db, sha256(&find), user).await?;
        match link.asked {
            Some(player) if player == ask.player => return Ok(()),
            Some(_) => return Err(ApiError(ErrorCode::Conflict)),
            None => {}
        }
        if is_in(&mut db, link.story, user).await? {
            return Err(ApiError(ErrorCode::Conflict));
        }
        let (asks, played): (i64, i64) = sqlx::query_as(
            "SELECT (SELECT count(*) FROM together_asks WHERE user_id = ?1), \
             (SELECT count(*) FROM together_players WHERE user_id = ?1 AND left_day IS NULL)",
        )
        .bind(user)
        .fetch_one(&mut *db)
        .await?;
        if asks >= MOST_ASKS || played >= MOST_PLAYED {
            return Err(ApiError(ErrorCode::RateLimited));
        }
        let made = sqlx::query(
            "INSERT INTO together_asks (link, user_id, player, own_vault, blob) \
             VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
        )
        .bind(link.id)
        .bind(user)
        .bind(ask.player)
        .bind(own_vault)
        .bind(blob)
        .execute(&mut *db)
        .await?;
        if made.rows_affected() == 0 {
            return Err(ApiError(ErrorCode::Conflict));
        }
        // The host has the full time to answer, also on the link's last day.
        sqlx::query("UPDATE together_links SET last_day = ? WHERE id = ?")
            .bind(today() + OPENS_FOR)
            .bind(link.id)
            .execute(&mut *db)
            .await?;
        db.commit().await?;
        self.rooms.changed(link.story);
        Ok(())
    }

    pub async fn asks(&self, story: Uuid) -> Result<Vec<JoinAsk>, ApiError> {
        let mut db = self.db.begin().await?;
        member(&mut db, story, self.session.user)
            .await?
            .require_host()?;
        let rows: Vec<(Uuid, Uuid, Vec<u8>)> = sqlx::query_as(
            "SELECT link, player, a.blob FROM together_asks AS a \
             JOIN together_links AS l ON l.id = link \
             WHERE story = ? AND last_day >= ? ORDER BY a.rowid",
        )
        .bind(story)
        .bind(today())
        .fetch_all(&mut *db)
        .await?;
        let asks = rows.into_iter().map(|(link, player, blob)| JoinAsk {
            link,
            player,
            blob: to_base64(&blob),
        });
        Ok(asks.collect())
    }

    /// The host says no, or whoever asked takes it back. The link is used up all
    /// the same.
    pub async fn refuse(&self, ask: &TogetherPlayer) -> Result<(), ApiError> {
        let mut db = self.session.write(&self.db).await?;
        let own: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM together_asks JOIN together_links ON id = link \
             WHERE story = ? AND player = ? AND user_id = ?)",
        )
        .bind(ask.story)
        .bind(ask.player)
        .bind(self.session.user)
        .fetch_one(&mut *db)
        .await?;
        if !own {
            drop(db);
            let (inside, me) = self.enter(ask.story).await?;
            me.require_host()?;
            db = inside;
        }
        take_ask(&mut db, ask.story, ask.player).await?;
        db.commit().await?;
        self.rooms.changed(ask.story);
        Ok(())
    }

    pub async fn let_in(&self, ask: &LetIn) -> Result<TogetherInfo, ApiError> {
        let (mut db, me) = self.enter(ask.story).await?;
        me.require_host()?;
        me.require_open()?;
        let theirs = ask.handed.iter().all(|key| key.player == ask.player);
        if !theirs || !ask.handed.iter().any(|key| key.vault == me.vault) {
            return Err(ApiError(ErrorCode::BadRequest));
        }
        self.replace_list(&mut db, &me, me.vault, ask.replaces, &ask.players)
            .await?;
        admit(&mut db, me.story, ask.player).await?;
        hand_over(&mut db, me.story, &ask.handed).await?;
        count_from(&mut db, me.story, ask.player).await?;
        self.finish(db, &me).await
    }

    pub async fn new_key(&self, ask: &NewTogetherKey) -> Result<TogetherInfo, ApiError> {
        let seen = number(ask.seen)?;
        let (mut db, me) = self.enter(ask.story).await?;
        me.require_host()?;
        if me.state() == TogetherState::Ended {
            return Err(ApiError(ErrorCode::StoryClosed));
        }
        if seen != me.messages {
            return Err(ApiError(ErrorCode::Conflict));
        }
        self.close_vault(&mut db, &me, &ask.closing).await?;
        add_vault(&mut db, me.story, ask.vault).await?;
        self.replace_list(&mut db, &me, ask.vault, ask.replaces, &ask.players)
            .await?;
        if let Some(player) = ask.lets_in {
            admit(&mut db, me.story, player).await?;
        }
        // Otherwise somebody would sit in the story without its key.
        let still_in = still_in(&mut db, me.story).await?;
        let expected: BTreeSet<Uuid> = still_in.into_iter().filter(|id| *id != me.id).collect();
        let given: BTreeSet<Uuid> = ask.handed.iter().map(|key| key.player).collect();
        if expected != given || given.len() != ask.handed.len() {
            return Err(ApiError(ErrorCode::Conflict));
        }
        if ask.handed.iter().any(|key| key.vault != ask.vault) {
            return Err(ApiError(ErrorCode::BadRequest));
        }
        hand_over(&mut db, me.story, &ask.handed).await?;
        if let Some(player) = ask.lets_in {
            count_from(&mut db, me.story, player).await?;
        }
        sqlx::query(
            "UPDATE together_stories SET vault = ?, waiting = 0, messages = 0 WHERE id = ?",
        )
        .bind(ask.vault)
        .bind(me.story)
        .execute(&mut *db)
        .await?;
        self.finish(db, &me).await
    }

    async fn finish(
        &self,
        mut db: sqlx::Transaction<'static, sqlx::Sqlite>,
        me: &Member,
    ) -> Result<TogetherInfo, ApiError> {
        let now = member(&mut db, me.story, self.session.user).await?;
        let info = info(&mut db, &now).await?;
        db.commit().await?;
        self.rooms.changed(me.story);
        Ok(info)
    }

    /// Takes a list only in place of the one that the browser knew. Two devices of
    /// the host could otherwise make two different ones.
    async fn replace_list(
        &self,
        db: &mut SqliteConnection,
        me: &Member,
        vault: Uuid,
        replaces: u64,
        list: &PlayerList,
    ) -> Result<(), ApiError> {
        let blob = sealed_for(vault, &list.blob, MAX_LIST)?;
        let new = number(list.number)?;
        if number(replaces)? != me.list_number || new <= me.list_number {
            return Err(ApiError(ErrorCode::Conflict));
        }
        sqlx::query("UPDATE together_stories SET list_number = ?, list = ? WHERE id = ?")
            .bind(new)
            .bind(blob)
            .bind(me.story)
            .execute(db)
            .await?;
        Ok(())
    }

    /// Cuts somebody off at once. A trigger does the rest, as when they leave.
    pub async fn take_out(&self, ask: &TogetherPlayer) -> Result<(), ApiError> {
        let (mut db, me) = self.enter(ask.story).await?;
        me.require_host()?;
        if ask.player == me.id {
            return Err(ApiError(ErrorCode::Forbidden));
        }
        go(&mut db, me.story, ask.player).await?;
        db.commit().await?;
        self.rooms.changed(me.story);
        Ok(())
    }

    /// The host cannot leave a story that goes on, only end it.
    pub async fn leave(&self, ask: &LeaveTogether) -> Result<(), ApiError> {
        let mut db = self.session.write(&self.db).await?;
        let me = member(&mut db, ask.story, self.session.user).await?;
        self.require_shown(&mut db, me.own_vault, true).await?;
        if me.is_host() && me.state() != TogetherState::Ended {
            return Err(ApiError(ErrorCode::Forbidden));
        }
        if ask.erase {
            empty_all_by(&mut db, me.story, me.id).await?;
        }
        go(&mut db, me.story, me.id).await?;
        db.commit().await?;
        self.rooms.changed(me.story);
        Ok(())
    }

    pub async fn erase(&self, ask: &TogetherPlayer) -> Result<(), ApiError> {
        let mut db = self.session.write(&self.db).await?;
        let own_vault: Uuid = sqlx::query_scalar(
            "SELECT own_vault FROM together_players WHERE story = ? AND id = ? AND user_id = ? \
             AND (left_day IS NULL OR left_day >= ?)",
        )
        .bind(ask.story)
        .bind(ask.player)
        .bind(self.session.user)
        .bind(today() - STAYS_FOR)
        .fetch_optional(&mut *db)
        .await?
        .ok_or(ApiError(ErrorCode::NotFound))?;
        self.require_shown(&mut db, own_vault, true).await?;
        empty_all_by(&mut db, ask.story, ask.player).await?;
        db.commit().await?;
        self.rooms.changed(ask.story);
        Ok(())
    }

    /// Ending it twice changes nothing.
    pub async fn end(&self, story: Uuid) -> Result<(), ApiError> {
        let mut db = self.session.write(&self.db).await?;
        let me = member(&mut db, story, self.session.user).await?;
        self.require_shown(&mut db, me.own_vault, true).await?;
        me.require_host()?;
        sqlx::query("UPDATE together_stories SET last_day = ? WHERE id = ? AND last_day IS NULL")
            .bind(today() + STAYS_FOR)
            .bind(me.story)
            .execute(&mut *db)
            .await?;
        db.commit().await?;
        self.rooms.changed(me.story);
        Ok(())
    }
}

async fn info(db: &mut SqliteConnection, me: &Member) -> Result<TogetherInfo, ApiError> {
    let rows: Vec<(Uuid, Vec<u8>)> = sqlx::query_as(
        "SELECT vault, blob FROM together_keys WHERE story = ? AND player = ? ORDER BY rowid",
    )
    .bind(me.story)
    .bind(me.id)
    .fetch_all(&mut *db)
    .await?;
    let handed = rows.into_iter().map(|(vault, blob)| HandedKey {
        player: me.id,
        vault,
        blob: to_base64(&blob),
    });
    Ok(TogetherInfo {
        story: me.story,
        player: me.id,
        host: me.host,
        state: me.state(),
        vault: me.vault,
        players: PlayerList {
            number: me.list_number as u64,
            blob: to_base64(&me.list),
        },
        still_in: still_in(db, me.story).await?,
        handed: handed.collect(),
        last_day: me.last_day,
    })
}

pub(super) async fn still_in(
    db: &mut SqliteConnection,
    story: Uuid,
) -> Result<Vec<Uuid>, ApiError> {
    Ok(sqlx::query_scalar(
        "SELECT id FROM together_players \
         WHERE story = ? AND left_day IS NULL AND user_id IS NOT NULL ORDER BY rowid",
    )
    .bind(story)
    .fetch_all(db)
    .await?)
}

async fn is_in(db: &mut SqliteConnection, story: Uuid, user: Uuid) -> Result<bool, ApiError> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM together_players \
         WHERE story = ? AND user_id = ? AND left_day IS NULL)",
    )
    .bind(story)
    .bind(user)
    .fetch_one(db)
    .await?)
}

#[derive(sqlx::FromRow)]
struct Link {
    id: Uuid,
    story: Uuid,
    blob: Vec<u8>,
    /// The id under which the person asking has used it.
    asked: Option<Uuid>,
}

/// A link that still opens for this user. A used one opens only for whoever used
/// it, and none does while the host's account is switched off.
async fn find_link(
    db: &mut SqliteConnection,
    find_hash: super::Hash,
    user: Uuid,
) -> Result<Link, ApiError> {
    sqlx::query_as(
        "SELECT l.id, l.story, l.blob, a.player AS asked FROM together_links AS l \
         JOIN together_stories AS s ON s.id = l.story \
         JOIN users ON users.id = s.user_id AND users.disabled = 0 \
         LEFT JOIN together_asks AS a ON a.link = l.id \
         WHERE l.find_hash = ?1 AND l.last_day >= ?2 AND s.last_day IS NULL \
         AND (a.user_id IS NULL OR a.user_id = ?3)",
    )
    .bind(&find_hash[..])
    .bind(today())
    .bind(user)
    .fetch_optional(db)
    .await?
    .ok_or(ApiError(ErrorCode::NotFound))
}

/// Deletes an ask with its link, and says who it was.
async fn take_ask(
    db: &mut SqliteConnection,
    story: Uuid,
    player: Uuid,
) -> Result<(Uuid, Uuid), ApiError> {
    let (link, user, own_vault): (Uuid, Uuid, Uuid) = sqlx::query_as(
        "SELECT link, user_id, own_vault FROM together_asks \
         JOIN together_links AS l ON l.id = link \
         WHERE story = ? AND player = ? AND last_day >= ?",
    )
    .bind(story)
    .bind(player)
    .bind(today())
    .fetch_optional(&mut *db)
    .await?
    .ok_or(ApiError(ErrorCode::NotFound))?;
    sqlx::query("DELETE FROM together_links WHERE id = ?")
        .bind(link)
        .execute(db)
        .await?;
    Ok((user, own_vault))
}

/// Makes a player of somebody who has asked.
async fn admit(db: &mut SqliteConnection, story: Uuid, player: Uuid) -> Result<(), ApiError> {
    let (user, own_vault) = take_ask(db, story, player).await?;
    let off: bool = sqlx::query_scalar("SELECT disabled FROM users WHERE id = ?")
        .bind(user)
        .fetch_one(&mut *db)
        .await?;
    if off {
        return Err(ApiError(ErrorCode::NotFound));
    }
    if still_in(db, story).await?.len() >= MAX_PLAYERS {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    // They may have come in with another link meanwhile.
    if is_in(db, story, user).await? {
        return Err(ApiError(ErrorCode::Conflict));
    }
    add_player(db, story, player, user, own_vault).await
}

async fn add_player(
    db: &mut SqliteConnection,
    story: Uuid,
    player: Uuid,
    user: Uuid,
    own_vault: Uuid,
) -> Result<(), ApiError> {
    let made = sqlx::query(
        "INSERT INTO together_players (story, id, user_id, own_vault) \
         VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
    )
    .bind(story)
    .bind(player)
    .bind(user)
    .bind(own_vault)
    .execute(db)
    .await?;
    if made.rows_affected() == 1 {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::Conflict))
    }
}

/// Notes a vault that the story never had before.
async fn add_vault(db: &mut SqliteConnection, story: Uuid, vault: Uuid) -> Result<(), ApiError> {
    let had: i64 = sqlx::query_scalar("SELECT count(*) FROM together_vaults WHERE story = ?")
        .bind(story)
        .fetch_one(&mut *db)
        .await?;
    if had >= MOST_VAULTS {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    let made = sqlx::query(
        "INSERT INTO together_vaults (story, vault, begins) \
         SELECT id, ?2, latest FROM together_stories WHERE id = ?1 ON CONFLICT DO NOTHING",
    )
    .bind(story)
    .bind(vault)
    .execute(db)
    .await?;
    if made.rows_affected() == 1 {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::Conflict))
    }
}

async fn hand_over(
    db: &mut SqliteConnection,
    story: Uuid,
    keys: &[HandedKey],
) -> Result<(), ApiError> {
    for key in keys {
        let blob = boxed(BOX_KEY, &key.blob, MAX_KEY)?;
        let made = sqlx::query(
            "INSERT INTO together_keys (story, player, vault, blob) \
             SELECT story, ?2, vault, ?4 FROM together_vaults WHERE story = ?1 AND vault = ?3 \
             ON CONFLICT DO NOTHING",
        )
        .bind(story)
        .bind(key.player)
        .bind(key.vault)
        .bind(blob)
        .execute(&mut *db)
        .await?;
        if made.rows_affected() == 0 {
            return Err(ApiError(ErrorCode::BadRequest));
        }
    }
    Ok(())
}

/// Has somebody new count from the first vault whose key they got.
async fn count_from(db: &mut SqliteConnection, story: Uuid, player: Uuid) -> Result<(), ApiError> {
    sqlx::query(
        "UPDATE together_players SET begins = (SELECT min(v.begins) FROM together_vaults AS v \
             JOIN together_keys AS k ON k.story = v.story AND k.vault = v.vault \
             WHERE k.story = ?1 AND k.player = ?2) \
         WHERE story = ?1 AND id = ?2",
    )
    .bind(story)
    .bind(player)
    .execute(db)
    .await?;
    Ok(())
}

/// Marks a player as gone. The trigger `together_player_gone` takes their keys and
/// closes the story.
async fn go(db: &mut SqliteConnection, story: Uuid, player: Uuid) -> Result<(), ApiError> {
    let gone = sqlx::query(
        "UPDATE together_players SET left_day = ? \
         WHERE story = ? AND id = ? AND left_day IS NULL AND user_id IS NOT NULL",
    )
    .bind(today())
    .bind(story)
    .bind(player)
    .execute(db)
    .await?;
    if gone.rows_affected() == 1 {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::NotFound))
    }
}

/// Deletes the content of all that a player wrote, with its pictures. Their
/// places stay, and the host's browser signs the removal when it is next open.
/// Closings stay too: they hold nothing that anybody wrote, and without them
/// nobody can read what the others did.
async fn empty_all_by(
    db: &mut SqliteConnection,
    story: Uuid,
    player: Uuid,
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM together_pictures WHERE story = ? AND author = ?")
        .bind(story)
        .bind(player)
        .execute(&mut *db)
        .await?;
    let written: Vec<(Uuid, Option<Uuid>)> = sqlx::query_as(
        "SELECT id, only_for FROM together_records \
         WHERE story = ? AND author = ? AND kind <> 'closing' AND removed = 0 \
         AND (blob IS NOT NULL OR host_blob IS NOT NULL) ORDER BY rowid",
    )
    .bind(story)
    .bind(player)
    .fetch_all(&mut *db)
    .await?;
    for (id, only) in written {
        let (seq, host_seq) = next_numbers(db, story, only).await?;
        sqlx::query(
            "UPDATE together_records SET blob = NULL, host_blob = NULL, \
             version = version + 1, seq = ?, host_seq = ? WHERE story = ? AND id = ?",
        )
        .bind(seq)
        .bind(host_seq)
        .bind(story)
        .bind(id)
        .execute(&mut *db)
        .await?;
    }
    Ok(())
}

/// Deletes what has run out. Runs on a timer.
pub async fn purge(db: &SqlitePool) -> Result<(), ApiError> {
    for query in [
        "DELETE FROM together_links WHERE last_day < ?",
        "DELETE FROM together_receipts WHERE last_day < ?",
        // An ended story that nobody is in any more goes at once.
        "DELETE FROM together_stories WHERE last_day < ? OR (last_day IS NOT NULL \
         AND NOT EXISTS (SELECT 1 FROM together_players AS p \
                         WHERE p.story = together_stories.id \
                         AND p.left_day IS NULL AND p.user_id IS NOT NULL))",
    ] {
        sqlx::query(query).bind(today()).execute(db).await?;
    }
    sqlx::query("UPDATE together_players SET user_id = NULL WHERE left_day < ?")
        .bind(today() - STAYS_FOR)
        .execute(db)
        .await?;
    Ok(())
}
