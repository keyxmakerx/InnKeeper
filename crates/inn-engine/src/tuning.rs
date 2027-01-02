//! Which settings a turn uses. Each is looked for by itself, from the most to the
//! least specific place.

use inn_protocol::{
    ChatParams, NarratorStyle, ReasoningEffort, SavedRoleplay, SettingKey, Tuning, VoiceSettings,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::story::Audience;
use crate::{ModelSource, Room};

/// What goes along on top when somebody is asked about something of long ago. In two stories
/// of 600 messages the answer to a question in other words was then sent for 73 of 79, as
/// with 24,000 tokens in every reply (72), and for 56 without it. 12,000 found no more.
const LOOKS_BACK: usize = 8_000;
/// Only a model that reads at least this much. One at home would take long to read it.
const READS_MUCH: usize = 64_000;

/// Taken for a model that does not say how much it reads. Most read more, and a
/// request that is too long is refused or cut without a word.
const UNKNOWN_CONTEXT: usize = 8_192;

#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct TurnSettings {
    /// For the request. `stop` holds only the user's own words: add the prompt's
    /// behind them, because a service may take only the first few.
    pub params: ChatParams,
    /// For [`crate::build_prompt`].
    pub room: Room,
    /// Where each setting that is set comes from. [`ModelSource::User`] is the
    /// user's own for this model.
    pub from: Vec<SettingFrom>,
}

crate::private_debug!(TurnSettings);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct SettingFrom {
    pub key: SettingKey,
    pub source: ModelSource,
}

/// How the model of a turn thinks before it answers.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Thinks {
    #[default]
    No,
    /// By itself, and for as long as it likes.
    ByItself,
    /// Because the prompt asks for it, see [`crate::Roleplay::think`].
    WhenAsked,
}

impl Thinks {
    /// Tokens for the thoughts beside those of the reply. A service counts both
    /// together, and without room a reply ends in the middle or never begins. What is
    /// not used costs nothing.
    fn room(self, effort: Option<ReasoningEffort>) -> usize {
        match (self, effort) {
            (Self::No, _) => 0,
            (Self::WhenAsked, _) => 300,
            (Self::ByItself, Some(ReasoningEffort::High)) => 8_000,
            (Self::ByItself, _) => 4_000,
        }
    }
}

/// The settings for a turn of this voice's. `own` are the user's for the model
/// that was chosen, and `context` is how much it reads, if known.
pub fn settings_for(
    roleplay: &SavedRoleplay,
    voice: Audience,
    own: Option<&Tuning>,
    context: Option<u32>,
    thinks: Thinks,
) -> TurnSettings {
    let mut places: Vec<(ModelSource, &Tuning)> = voices(roleplay, voice)
        .into_iter()
        .map(|(source, voice)| (source, &voice.settings))
        .collect();
    places.extend(own.map(|own| (ModelSource::User, own)));
    let mut look = Look {
        places,
        from: Vec::new(),
    };

    let set = look.number(SettingKey::ContextTokens, |s| s.context_tokens);
    let set = set.map(|set| set as usize);
    // A story says how much its characters keep in mind, which is no limit of a model's.
    let is_choice = matches!(look.from.last(), Some(from) if from.source != ModelSource::User);
    // Then what comes on top of the usual comes on top of it too.
    let grows = set.is_none() || is_choice;
    // With less than usual in mind, the user's own number for the model holds everything.
    let is_less = is_choice && set.is_some_and(|set| set < Room::USUAL);
    let by_hand = own.and_then(|own| own.context_tokens).filter(|_| is_less);
    let holds = by_hand.map_or(usize::MAX, |by_hand| by_hand as usize);
    let reads = context.map(|context| context as usize);
    let taken = reads.unwrap_or(UNKNOWN_CONTEXT);
    let fits = |context: usize| context.min(taken).min(holds);
    let mut room = match set {
        Some(set) => Room::of(reads.map_or(set, |reads| set.min(reads)).min(holds)),
        None => Room::for_model(taken),
    };
    let most = look.number(SettingKey::MaxTokens, |s| s.max_tokens);
    if let Some(most) = most {
        let most = most as usize;
        if grows {
            // The user's number holds, so a long reply gets more than the usual.
            room.context = room.context.max(fits(most.saturating_mul(2)));
        }
        // Something must be left to read.
        room.reply = most.min(room.context / 2);
    }
    let effort = look.number(SettingKey::ReasoningEffort, |s| s.reasoning_effort);
    // The user's own number is for a model that thinks by itself with its thoughts.
    if most.is_none() || thinks == Thinks::WhenAsked {
        let more = thinks.room(effort).min(taken / 4);
        if grows {
            room.context = fits(room.context + more);
        }
        room.reply = (room.reply + more).min(room.context / 2);
    }
    // Not past a number that the user has typed in for the model.
    if grows && by_hand.is_none() && taken >= READS_MUCH {
        let most = if is_less { LOOKS_BACK / 2 } else { LOOKS_BACK };
        room.looks_back = most.min(taken.saturating_sub(room.context));
    }
    let params = ChatParams {
        max_tokens: Some(u32::try_from(room.reply).unwrap_or(u32::MAX)),
        temperature: look.number(SettingKey::Temperature, |s| s.temperature),
        top_p: look.number(SettingKey::TopP, |s| s.top_p),
        top_k: look.number(SettingKey::TopK, |s| s.top_k),
        min_p: look.number(SettingKey::MinP, |s| s.min_p),
        repetition_penalty: look.number(SettingKey::RepetitionPenalty, |s| s.repetition_penalty),
        frequency_penalty: look.number(SettingKey::FrequencyPenalty, |s| s.frequency_penalty),
        presence_penalty: look.number(SettingKey::PresencePenalty, |s| s.presence_penalty),
        reasoning_effort: effort,
        // The app knows what the model can do.
        no_thoughts: false,
        stop: look
            .find(SettingKey::Stop, |s| s.stop.as_ref())
            .cloned()
            .unwrap_or_default(),
    };
    TurnSettings {
        params,
        room,
        from: look.from,
    }
}

struct Look<'a> {
    places: Vec<(ModelSource, &'a Tuning)>,
    from: Vec<SettingFrom>,
}

impl<'a> Look<'a> {
    fn find<T>(&mut self, key: SettingKey, get: impl Fn(&'a Tuning) -> Option<T>) -> Option<T> {
        let mut places = self.places.iter();
        let (source, value) = places.find_map(|(source, tuning)| Some((*source, get(tuning)?)))?;
        self.from.push(SettingFrom { key, source });
        Some(value)
    }

    fn number<T: Copy>(
        &mut self,
        key: SettingKey,
        get: impl Fn(&'a Tuning) -> Option<T>,
    ) -> Option<T> {
        self.find(key, get)
    }
}

/// Everywhere a voice's settings can stand in a roleplay, the closest first.
pub(crate) fn voices(
    roleplay: &SavedRoleplay,
    voice: Audience,
) -> Vec<(ModelSource, &VoiceSettings)> {
    let narrator = (ModelSource::Narrator, &roleplay.narrator_voice);
    let mut places = Vec::new();
    match voice {
        Audience::Character(id) => {
            let member = roleplay.cast.iter().find(|member| member.piece == id);
            let group = member.and_then(|member| member.group);
            let group = roleplay.groups.iter().find(|other| Some(other.id) == group);
            places.extend(member.map(|member| (ModelSource::Member, &member.voice)));
            places.extend(group.map(|group| (ModelSource::Group, &group.voice)));
        }
        Audience::Narrator => places.push(narrator),
        Audience::Outside => {
            places.push((ModelSource::Outside, &roleplay.outside_voice));
            if roleplay.narrator.style != NarratorStyle::None {
                places.push(narrator);
            }
        }
    }
    places.push((ModelSource::Roleplay, &roleplay.voice));
    places
}

#[cfg(test)]
mod tests {
    use inn_protocol::{ReasoningEffort, RoleplayGroup, RoleplayMember};
    use uuid::Uuid;

    use super::*;

    fn roleplay() -> SavedRoleplay {
        let id = Uuid::from_u128;
        let warm = |temperature| VoiceSettings {
            settings: Tuning {
                temperature: Some(temperature),
                ..Tuning::default()
            },
            ..VoiceSettings::default()
        };
        let saved = serde_json::json!({
            "id": id(50), "name": "The ferry", "playing": id(9), "seed": 7, "personas": [],
        });
        let mut roleplay: SavedRoleplay = serde_json::from_value(saved).unwrap();
        roleplay.cast = [1, 2]
            .map(|n| RoleplayMember {
                piece: id(n),
                place: Default::default(),
                muted: false,
                group: Some(id(30)),
                voice: VoiceSettings::default(),
            })
            .into();
        roleplay.cast[0].voice = warm(0.1);
        roleplay.groups = vec![RoleplayGroup {
            id: id(30),
            name: Default::default(),
            voice: warm(0.2),
        }];
        roleplay.narrator_voice = warm(0.3);
        roleplay.voice = warm(0.4);
        roleplay.voice.settings.top_p = Some(0.9);
        roleplay
    }

    #[test]
    fn each_setting_comes_from_the_closest_place() {
        let roleplay = roleplay();
        let own = Tuning {
            temperature: Some(1.5),
            top_p: Some(0.5),
            top_k: Some(40),
            reasoning_effort: Some(ReasoningEffort::Low),
            stop: Some(vec!["END".to_owned().into()]),
            ..Tuning::default()
        };
        let first = Audience::Character(Uuid::from_u128(1));
        let second = Audience::Character(Uuid::from_u128(2));
        for (voice, temperature, source) in [
            (first, 0.1, ModelSource::Member),
            (second, 0.2, ModelSource::Group),
            (Audience::Narrator, 0.3, ModelSource::Narrator),
            (Audience::Outside, 0.3, ModelSource::Narrator),
        ] {
            let settings = settings_for(&roleplay, voice, Some(&own), None, Thinks::No);
            assert_eq!(settings.params.temperature, Some(temperature));
            assert_eq!(settings.params.top_p, Some(0.9));
            assert_eq!(settings.params.top_k, Some(40));
            assert_eq!(settings.params.stop.len(), 1);
            let from = |key| {
                let from = settings.from.iter().find(|from| from.key == key);
                from.map(|from| from.source)
            };
            assert_eq!(from(SettingKey::Temperature), Some(source));
            assert_eq!(from(SettingKey::TopP), Some(ModelSource::Roleplay));
            assert_eq!(from(SettingKey::ReasoningEffort), Some(ModelSource::User));
            assert_eq!(from(SettingKey::MinP), None);
        }
    }

    #[test]
    fn a_prompt_never_asks_for_more_than_the_model_reads() {
        let mut roleplay = roleplay();
        roleplay.voice.settings = Tuning::default();
        let thinking = |set, most, context, thinks| {
            let own = Tuning {
                context_tokens: set,
                max_tokens: most,
                ..Tuning::default()
            };
            let settings = settings_for(&roleplay, Audience::Narrator, Some(&own), context, thinks);
            assert_eq!(settings.params.max_tokens, Some(settings.room.reply as u32));
            (settings.room.context, settings.room.reply)
        };
        let (own, asked) = (Thinks::ByItself, Thinks::WhenAsked);
        assert_eq!(
            thinking(None, None, Some(100_000), own),
            (20_000, 5_500),
            "as much is sent as without"
        );
        assert_eq!(thinking(None, None, Some(100_000), asked), (16_300, 1_800));
        assert_eq!(thinking(None, None, None, own), (8_192, 3_548));
        assert_eq!(thinking(None, Some(400), None, own), (8_192, 400));
        assert_eq!(thinking(None, Some(400), None, asked), (8_192, 700));
        assert_eq!(thinking(Some(4_000), None, None, own), (4_000, 2_000));
        let by_hand = thinking(Some(10_000), None, Some(100_000), own);
        assert_eq!(by_hand, (10_000, 5_000));
        let room = |set, most, context| thinking(set, most, context, Thinks::No);
        assert_eq!(room(None, None, None), (8_192, 1_500));
        assert_eq!(room(None, None, Some(100_000)), (16_000, 1_500));
        assert_eq!(room(None, None, Some(12_000)), (12_000, 1_500));
        assert_eq!(room(Some(60_000), None, Some(100_000)), (60_000, 1_500));
        assert_eq!(room(None, Some(3_000), Some(100_000)), (16_000, 3_000));
        assert_eq!(room(None, Some(20_000), Some(100_000)), (40_000, 20_000));
        assert_eq!(room(Some(20_000), None, Some(100_000)), (20_000, 1_500));
        assert_eq!(room(Some(200_000), None, Some(4_000)), (4_000, 1_000));
        assert_eq!(room(Some(20_000), Some(3_000), None), (20_000, 3_000));
        assert_eq!(room(None, Some(9_000), Some(4_000)), (4_000, 2_000));
    }

    #[test]
    fn only_a_model_that_reads_much_looks_back() {
        let mut roleplay = roleplay();
        let voice = Audience::Narrator;
        let mut looks_back = |choice, own, context| {
            roleplay.voice.settings.context_tokens = choice;
            let own = Tuning {
                context_tokens: own,
                ..Tuning::default()
            };
            settings_for(&roleplay, voice, Some(&own), context, Thinks::No)
                .room
                .looks_back
        };
        assert_eq!(looks_back(None, None, Some(128_000)), 8_000);
        assert_eq!(looks_back(Some(24_000), None, Some(128_000)), 8_000);
        assert_eq!(looks_back(Some(10_000), None, Some(128_000)), 4_000);
        assert_eq!(looks_back(Some(60_000), None, Some(64_000)), 4_000);
        // The user's own number for a model is the most that is ever sent.
        assert_eq!(looks_back(None, Some(20_000), Some(128_000)), 0);
        assert_eq!(looks_back(Some(10_000), Some(20_000), Some(128_000)), 0);
        for small in [None, Some(8_192), Some(32_768)] {
            assert_eq!(looks_back(None, None, small), 0);
        }
    }

    #[test]
    fn a_story_that_keeps_more_or_less_in_mind_has_room_for_thoughts_on_top() {
        let mut roleplay = roleplay();
        let mut room = |choice, own: Option<u32>, context, thinks| {
            roleplay.voice.settings.context_tokens = Some(choice);
            let own = Tuning {
                context_tokens: own,
                ..Tuning::default()
            };
            let voice = Audience::Narrator;
            let room = settings_for(&roleplay, voice, Some(&own), Some(context), thinks).room;
            (room.context, room.reply)
        };
        let (no, own, asked) = (Thinks::No, Thinks::ByItself, Thinks::WhenAsked);
        for (choice, context) in [(10_000, 10_000), (24_000, 24_000)] {
            assert_eq!(room(choice, None, 100_000, no), (context, 1_500));
            assert_eq!(room(choice, None, 100_000, own), (context + 4_000, 5_500));
            assert_eq!(room(choice, None, 100_000, asked), (context + 300, 1_800));
        }
        // Never more than the model reads, or with less in mind than the user set for it.
        assert_eq!(room(24_000, None, 25_000, own), (25_000, 5_500));
        assert_eq!(room(10_000, None, 8_192, no), (8_192, 1_500));
        assert_eq!(room(10_000, Some(6_000), 100_000, no), (6_000, 1_500));
        assert_eq!(room(10_000, Some(6_000), 100_000, own), (6_000, 3_000));
        assert_eq!(room(10_000, Some(11_000), 100_000, own), (11_000, 5_500));
        assert_eq!(room(10_000, Some(60_000), 100_000, no), (10_000, 1_500));
        assert_eq!(room(24_000, Some(60_000), 100_000, no), (24_000, 1_500));
    }
}
