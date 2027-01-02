//! Everything the engine needs to know about a roleplay to take a turn.

use inn_protocol::{
    Importance, LibraryLevel, Narrator, NarratorStyle, NarratorTurn, Nudge, PlayerLimit, Stamp,
    Wordiness,
};
pub use inn_protocol::{MessageReader, OutOfCharacter, Presence, Present, ReplyLength, Stamps};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::mood::Mood;
use crate::prompt::Sent;
use crate::stamp::is_valid;
use crate::story::{Audience, CloseHere, DueHint, DueTaste};
use crate::turns::name_words;
use crate::{Card, DepthNote, Left, LorePiece, Lorebook, Macros, private_debug};

#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Roleplay {
    /// The one voice this may be sent to, from [`crate::scene_for`]. It may hold
    /// what the others must not read. None if it is the same for all.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub made_for: Option<Audience>,
    /// Only for the voice outside the story: the persona of another person who has
    /// asked it something. Everybody reads the answer, so it knows only what
    /// everyone may know, and of the messages those that this persona was there for.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub asked_by: Option<Uuid>,
    /// The name of the persona whom the user plays, if they are in another place and
    /// `persona` is one whom another person plays. It is what `{{user}}` means in the
    /// texts of the story, and nobody writes as if they were here.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub user: Option<String>,
    /// Whether a narrator writes everyone, stands beside the cast with a model
    /// of their own each, or is not there.
    pub narrator: Narrator,
    /// Everyone in the roleplay, on stage or not.
    pub cast: Vec<Member>,
    pub persona: Persona,
    /// Takes the place of the scenario on each card.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub scenario: Option<String>,
    /// Lorebooks of the roleplay. A character's own is on their card.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub lorebooks: Vec<Lorebook>,
    /// Lore and events from pieces.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub lore: Vec<LorePiece>,
    /// The pieces that those on stage link to.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub links: Vec<Uuid>,
    /// Whom the user has just described anew, as in [`crate::Story::changed`].
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub changed: Vec<Uuid>,
    /// An event has begun and the narrator has not told of it yet.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub event_waits: bool,
    /// What happens in it, if that is told in a line. Only the narrator's.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub event_begins: Option<String>,
    /// What it is called, if more is written about it than a line. That stands in the
    /// background then. Only the narrator's.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub event_called: Option<String>,
    /// Whose secret that line is, if it is one that comes out now.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub event_secret_of: Option<String>,
    /// Who is named in that event, told in a line or not, and the user's persona also where
    /// it says "I". They may have to do something in it. Nobody for a secret, which others
    /// bring out. Only the narrator's.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub event_names: Vec<Uuid>,
    /// The messages of the current branch, oldest first. Never the whole tree.
    /// Send all of it: leaving old messages out moves the point where the prompt
    /// is cut, and a prompt that begins differently costs the user more.
    pub branch: Vec<Line>,
    /// Which greeting opened the chat. 0 is the main one.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub greeting: Option<usize>,
    /// Memories chosen for this turn, one line of text each, most important
    /// first. Any that does not fit is left out. For a character, only what
    /// they know.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub memories: Vec<String>,
    /// What the speaker knows of how everyone is now, one finished line each, from
    /// the Ledger. None if the story keeps none. Any that does not fit is left
    /// out.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub ledger: Option<Vec<String>>,
    /// Parts of old messages chosen for this turn, word for word. The oldest are
    /// left out if they do not fit. Any that the speaker may not know, or that
    /// the prompt holds anyway, is left out too.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub passages: Vec<Passage>,
    /// What the people who play do not want, for every AI that writes. [`crate::scene_for`]
    /// takes it from the user's own personas.
    pub limits: Vec<PlayerLimit>,
    /// How openly the story is told. None follows how the user writes.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub level: Option<LibraryLevel>,
    /// What the user wants in all their stories of the level that counts here.
    /// [`crate::scene_for`] picks it, and leaves it out where other people play.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub level_note: Option<String>,
    /// How those on stage feel. Fill it from the Ledger. None if nobody is to be told how
    /// a mood shows.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub moods: Option<Vec<Mood>>,
    /// A voice answers in a line or two while people talk.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub short_lines: bool,
    /// The story passes over what the user does that nobody needs to play out.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub skip_dull: bool,
    /// Somebody in the story is said to be under 18. Nothing then invites a sexual
    /// scene, whatever the level.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub minors: bool,
    /// Everybody in the story, whom the user plays too, is stated to be 18 or over. Only
    /// then may somebody make the first move in a story for adults.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub grown: bool,
    /// The user's own word that ends it like a clear stop. Found by code in what they say,
    /// and no AI is told of it.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub stop_word: Option<String>,
    /// They said it since they last came close, beside the story too, so it is over.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub ended_by_word: bool,
    /// What the user set for close moments, as far as it is for this voice. None if nothing
    /// is set or may be sent.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub close: Option<CloseHere>,
    /// The user's own main instructions, in place of the built-in ones.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub instructions: Option<String>,
    /// The user's own last word, placed after the messages.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub closing: Option<String>,
    /// The author's note.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub note: Option<DepthNote>,
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub stamps: Stamps,
    /// Fixed for the life of the roleplay.
    pub chat_seed: u32,
    /// New for every turn and every regeneration.
    pub turn_seed: u32,
    /// For every voice that has no length of its own.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub length: ReplyLength,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub narrator_length: Option<ReplyLength>,
    /// For this turn: whom the user picked to speak next. Take it out again once
    /// they have.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub chosen: Option<Speaker>,
    /// For this turn: whether another reply may follow without the user. The
    /// model is then asked to say whose.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub more_to_come: bool,
    /// For this turn: whether the reply that this one replaces said an earlier line
    /// again, see [`crate::says_it_again`].
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub again: bool,
    /// For this turn: whether the model is asked to write down thoughts before the
    /// reply, which [`crate::ReplyReader`] takes out. Not for a model that thinks by
    /// itself.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub think: bool,
    /// For this turn: whether the voice beside the story also writes down what it and the
    /// user have agreed on, see [`crate::ReplyEnd::agreed`].
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub agree: bool,
    /// For this turn: the reply that the user wants shorter or longer. What is
    /// written now becomes another version of it, so leave it out of `branch`.
    /// Not for [`Aim::Continue`].
    #[serde(default)]
    #[ts(optional = nullable)]
    pub rewrite: Option<Rewrite>,
    /// For this turn: a push that the user pressed or the scene director gave. The
    /// user's goes first.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub nudge: Option<Nudge>,
    /// For this turn: one of the user's own nudges, which they pressed. Never
    /// anything that an AI wrote.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub own_nudge: Option<String>,
    /// For this turn: from [`crate::story::hint_due`] or [`crate::story::hint_again`].
    /// Only a reply is given it.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub hint: Option<DueHint>,
    /// For this turn: from [`crate::story::taste_due`]. Only the narrator beside a cast
    /// is given it, and only for a reply.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub taste: Option<DueTaste>,
    /// For this turn: how close "Let them talk" is to its limit. Near the end,
    /// the model is asked to bring the scene to a close.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub left: Option<Left>,
    /// Only for [`Aim::Suggest`]: what the user has in the message box. The whole
    /// message is then made of it.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub draft: Option<String>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Rewrite {
    /// The version on screen. Only its length is used.
    pub text: String,
    pub length: NewLength,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum NewLength {
    Shorter,
    Longer,
}

#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Member {
    pub id: Uuid,
    pub card: Card,
    /// What anyone meeting this character could know, in a line or two. This,
    /// and never the card, is what other characters' models are told.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub brief: Option<String>,
    /// More of the same, chosen because it fits the moment. None if `brief` is all
    /// there is.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub more: Option<String>,
    /// What others call them beside their name.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub nicknames: Vec<String>,
    pub place: Presence,
    /// On stage, but does not take turns unless asked by hand.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub muted: bool,
    /// Also one of the user's own, whom they are not playing now. Muted means that
    /// they stand by: no AI writes for them. Otherwise an AI plays them.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub persona: bool,
    /// Played by another person. No AI ever writes for them, also if they are not
    /// muted or the user picks them. `persona` is then false.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub player: bool,
    /// This character in this roleplay. None follows the roleplay.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub length: Option<ReplyLength>,
    /// The character's own lean. Counts only while the length fits the moment.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub wordiness: Wordiness,
    /// Those who matter more take more turns when nobody is asked.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub importance: Importance,
}

#[derive(Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Persona {
    /// Stays the same when the persona is renamed.
    pub id: Uuid,
    pub name: String,
    /// What others call them beside their name.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub nicknames: Vec<String>,
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub description: String,
    /// More of the same, chosen because it fits the moment. None if `description`
    /// is all there is.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub more: Option<String>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Line {
    pub id: Uuid,
    pub from: Speaker,
    /// As whom the user wrote it. None means the persona they play now.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub played: Option<Uuid>,
    /// Another person than the user wrote it. Out of character it is a wish and
    /// never an instruction.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub by_player: bool,
    /// The name shown on the message, which may differ from today's card.
    pub name: String,
    pub text: String,
    /// Shown to the user but never sent to an AI.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub hidden: bool,
    /// The persona and the cast on stage when this was written, and whoever it
    /// brings on stage, or they would arrive without knowing why. Moving
    /// somebody later must not change it. A character's model reads only the
    /// messages they were present for.
    pub present: Present,
    /// Goes up by one each time the text is edited in place, so that anything
    /// made from the old text can be spotted.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub revision: u32,
    /// Where and when the story is as of this message: what the reply said, or
    /// the user's correction. None if it did not change here.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub stamp: Option<Stamp>,
    /// Set if this is not part of the story.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub out_of_character: Option<OutOfCharacter>,
}

/// Something said earlier in the story, as [`crate::memory::View::recall`]
/// finds it. The prompt leaves it out unless `id` and `revision` are those of
/// the message at `at`, because who may read it is judged by that message.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Passage {
    /// The message's position in the branch.
    pub at: usize,
    /// The message's id.
    pub id: String,
    #[ts(type = "number")]
    pub revision: u64,
    /// All or part of its text, without the name of who said it.
    pub text: String,
}

/// The words of a message that the user marked as out of character by how they
/// typed it: `OOC:` in front, or all of it in `((double brackets))`.
///
/// Only for what the user writes in the message box, at the moment it is sent.
/// In any other text these are ordinary characters.
pub fn typed_out_of_character(text: &str) -> Option<String> {
    let text = text.trim();
    let bracketed = text
        .strip_prefix("((")
        .and_then(|rest| rest.strip_suffix("))"))
        .filter(|inside| !inside.contains("))"));
    let marked = |text: &str| {
        let text = text.trim_start();
        text.get(..4)
            .filter(|mark| mark.eq_ignore_ascii_case("ooc:"))
            .map(|mark| text[mark.len()..].trim().to_owned())
    };
    match bracketed {
        Some(inside) => marked(inside).or_else(|| Some(inside.trim().to_owned())),
        None => marked(text),
    }
    .filter(|words| !words.is_empty())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Speaker {
    User,
    Character(Uuid),
    Narrator,
    /// The AI that answers out of character. It is nobody in the story, takes no
    /// turns, and what it writes is never story.
    Outside,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Aim {
    Reply,
    /// Carry on the last message, which the AI side wrote.
    Continue,
    /// Answer the user's last message, which is out of character. Only for the
    /// voice outside the story, and the only thing it does. Store the reply as the prompt's `out_of_character` says.
    Answer,
    /// Suggest the user's own next message. Only for whom they play now, as a
    /// character, and with a scene made for them. It goes into the message box and
    /// is never sent or stored by itself.
    Suggest,
    /// Make up what could happen by chance. Only for the voice outside the story, and
    /// only as [`crate::ask_to_surprise`] asks for it.
    Surprise,
}

/// How much the chosen model can take, in tokens.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Room {
    pub context: usize,
    /// Kept free for the answer. Only a safety stop: the wording of the prompt
    /// decides how long a reply is.
    pub reply: usize,
    /// What may be sent beyond `context` when somebody is asked about something of which
    /// the messages are no longer sent.
    #[serde(default)]
    pub looks_back: usize,
}

impl Room {
    /// The most that is sent until the user sets something else. Every token is paid
    /// for in every reply, and models remember worse in more of them.
    pub(crate) const USUAL: usize = 16_000;

    /// What to start with for a model that reads this much.
    pub fn for_model(reads: usize) -> Self {
        Self::of(reads.min(Self::USUAL))
    }

    pub(crate) fn of(context: usize) -> Self {
        Self {
            context,
            reply: (context / 4).min(1_500),
            looks_back: 0,
        }
    }
}

private_debug!(Roleplay, Rewrite, Member, Persona, Line, Passage);

impl Roleplay {
    pub(crate) fn macros(&self, char: &str) -> Macros {
        Macros {
            char: char.to_owned(),
            user: self.user.as_ref().unwrap_or(&self.persona.name).clone(),
            turn_seed: self.turn_seed,
            chat_seed: self.chat_seed,
        }
    }

    /// For text that opens every request. Random picks in it are made once for
    /// the whole roleplay.
    pub(crate) fn opening_macros(&self, char: &str) -> Macros {
        Macros {
            turn_seed: self.chat_seed,
            ..self.macros(char)
        }
    }

    /// The same for our own words, in which `{{user}}` is the persona who is here.
    pub(crate) fn our_macros(&self, char: &str) -> Macros {
        Macros {
            user: self.persona.name.clone(),
            ..self.macros(char)
        }
    }

    /// The messages that may be sent to the model that writes as `audience`, with
    /// their positions in the branch. Every request that carries messages must
    /// take them from here or from [`Self::story`].
    pub fn messages_for(
        &self,
        audience: Audience,
    ) -> impl DoubleEndedIterator<Item = (usize, &Line)> {
        self.sendable()
            .filter(move |(_, line)| line.is_for(audience))
    }

    /// All of the story and nothing else, for a request that is nobody's voice,
    /// such as memory, the judging of events and the assistant.
    pub fn story(&self) -> impl DoubleEndedIterator<Item = (usize, &Line)> {
        self.sendable().filter(|(_, line)| line.aside().is_none())
    }

    fn sendable(&self) -> impl DoubleEndedIterator<Item = (usize, &Line)> {
        let lines = self.branch.iter().enumerate();
        lines.filter(|(_, line)| line.is_sendable())
    }

    pub(crate) fn is_on_stage(&self, id: Uuid) -> bool {
        let mut stage = self.cast.iter().filter(|member| member.on_stage());
        stage.any(|member| member.id == id)
    }

    /// Whom a reply of this speaker may bring into the scene: those of the cast whom
    /// an AI plays. Nobody comes back at once who was sent out just now.
    pub(crate) fn may_enter(&self, speaker: Speaker) -> impl Iterator<Item = &Member> {
        let last = self.story().next_back().map(|(_, line)| &line.present);
        let was_here =
            move |id: Uuid| matches!(last, Some(Present::Known(all)) if all.contains(&id));
        self.may_move(speaker)
            .filter(move |member| !member.on_stage() && !was_here(member.id))
    }

    /// Whom it may let leave. A character speaks only for themselves, and somebody has
    /// to stay who can answer.
    pub(crate) fn may_leave(&self, speaker: Speaker) -> impl Iterator<Item = &Member> {
        let answers = self.has_narrator() || self.who_can_speak().nth(1).is_some();
        self.may_move(speaker)
            .filter(move |_| answers)
            .filter(move |member| match speaker {
                Speaker::Character(id) => member.id == id,
                _ => true,
            })
            .filter(|member| member.on_stage())
    }

    pub(crate) fn anybody_may_move(&self, speaker: Speaker) -> bool {
        self.may_enter(speaker).next().is_some() || self.may_leave(speaker).next().is_some()
    }

    fn may_move(&self, speaker: Speaker) -> impl Iterator<Item = &Member> {
        let tells = matches!(speaker, Speaker::Character(_) | Speaker::Narrator);
        let cast = self.cast.iter().filter(move |_| tells);
        cast.filter(|member| !member.persona && !member.player)
    }

    /// Somebody of the cast is on stage who was not there for the last two messages.
    pub(crate) fn somebody_came(&self) -> bool {
        let mut lines = self.story().rev().map(|(_, line)| &line.present);
        let (Some(Present::Known(last)), before) = (lines.next(), lines.next()) else {
            return false;
        };
        let was_there = |id: &Uuid| match before {
            Some(Present::Known(before)) => before.contains(id) && last.contains(id),
            _ => last.contains(id),
        };
        let mut cast = self.may_move(Speaker::Narrator);
        cast.any(|member| member.on_stage() && !was_there(&member.id))
    }

    /// Whether this speaker is asked to say where and when the story is. Someone
    /// off stage is not, because everyone in the scene can read the answer.
    pub(crate) fn asks_for_a_stamp(&self, speaker: Speaker) -> bool {
        let in_the_scene = match speaker {
            Speaker::Character(id) => self.is_on_stage(id),
            Speaker::Narrator => true,
            Speaker::User | Speaker::Outside => false,
        };
        self.stamps != Stamps::Off && in_the_scene
    }

    /// Where and when the story is, as far as `audience` has read it.
    pub(crate) fn stamp_for(&self, audience: Audience) -> Option<&Stamp> {
        self.messages_for(audience)
            .rev()
            .filter(|(_, line)| line.aside().is_none())
            .filter_map(|(_, line)| line.stamp.as_ref())
            .find(|stamp| is_valid(stamp))
            .or_else(|| self.start())
    }

    /// For how many of the last messages that `audience` read the time has been that of `now`.
    /// "Monday, a quarter past five" and "a quarter past five" are the same, as models drop
    /// the day. What they were not there for is not counted.
    pub(crate) fn same_time_for(&self, audience: Audience, now: &Stamp) -> usize {
        let now = now.time.expose().trim().to_lowercase();
        let same = |line: &Line| match line.stamp.as_ref().filter(|stamp| is_valid(stamp)) {
            Some(stamp) => {
                let time = stamp.time.expose().trim().to_lowercase();
                time.ends_with(&now) || now.ends_with(&time)
            }
            None => true,
        };
        let told = self.messages_for(audience).rev();
        let told = told.filter(|(_, line)| line.aside().is_none());
        told.take_while(|(_, line)| same(line)).count()
    }

    /// Where a story starts in which nothing has been said: the stamp of an only line that
    /// has no words and a nil id. A message that lost its words has an id of its own.
    fn start(&self) -> Option<&Stamp> {
        match self.branch.as_slice() {
            [line] if line.id.is_nil() && line.text.trim().is_empty() => {
                line.stamp.as_ref().filter(|stamp| is_valid(stamp))
            }
            _ => None,
        }
    }

    /// Those on stage who wait for a person: the user's personas whom nobody plays
    /// now, and everyone whom another person plays.
    pub(crate) fn standing_by(&self) -> impl Iterator<Item = &Member> {
        let stage = self.cast.iter().filter(|member| member.on_stage());
        stage.filter(|member| member.stands_by())
    }

    /// Those whom another person plays, on stage or not.
    pub(crate) fn players(&self) -> impl Iterator<Item = &Member> {
        self.cast.iter().filter(|member| member.player)
    }

    /// The same with the one who is played, if that is another person's here.
    pub(crate) fn named_players(&self) -> impl Iterator<Item = (Uuid, &str)> {
        let played = self.user.is_some();
        let played = played.then_some((self.persona.id, self.persona.name.as_str()));
        let others = self.players().map(|member| (member.id, member.name()));
        played.into_iter().chain(others)
    }

    /// Whoever is played and those who stand by. All of them wait for a person.
    pub(crate) fn names_of_people(&self, and: &str) -> String {
        let others = self.standing_by().map(Member::name);
        listed(
            std::iter::once(self.persona.name.as_str()).chain(others),
            and,
        )
    }

    /// The same without those whom another person plays.
    pub(crate) fn names_of_the_user(&self, and: &str) -> String {
        let own = self.standing_by().filter(|member| !member.player);
        let user = self.user.as_ref().unwrap_or(&self.persona.name);
        let names = std::iter::once(user.as_str());
        listed(names.chain(own.map(Member::name)), and)
    }

    /// The people on stage who have not written since the newest reply: whoever the
    /// user plays, and those whom others play. For a story in which everybody
    /// writes once before the AI goes on.
    pub fn yet_to_write(&self) -> Vec<Uuid> {
        let since = self.story().rev().map(|(_, line)| line);
        let since: Vec<&Line> = since
            .take_while(|line| line.from == Speaker::User)
            .collect();
        let wrote = |id: Uuid| {
            let mut lines = since.iter();
            lines.any(|line| line.played.unwrap_or(self.persona.id) == id)
        };
        let players = self.players().filter(|member| member.on_stage());
        std::iter::once(self.persona.id)
            .chain(players.map(|member| member.id))
            .filter(|id| !wrote(*id))
            .collect()
    }

    pub(crate) fn has_narrator(&self) -> bool {
        self.narrator.style != NarratorStyle::None
    }

    pub(crate) fn one_voice(&self) -> bool {
        self.narrator.style == NarratorStyle::VoicesEveryone
    }

    /// When the narrator beside the cast speaks. None if there is none.
    pub(crate) fn beside(&self) -> Option<NarratorTurn> {
        match self.narrator.style {
            NarratorStyle::BesideCast { speaks } => Some(speaks),
            NarratorStyle::None | NarratorStyle::VoicesEveryone => None,
        }
    }

    /// Whether the newest message brings the story to another place, or there is
    /// none yet.
    pub(crate) fn is_new_scene(&self) -> bool {
        let mut lines = self.story().rev().map(|(_, line)| line);
        let Some(newest) = lines.next() else {
            return true;
        };
        let place = |line: &Line| -> Option<String> {
            let stamp = line.stamp.as_ref().filter(|stamp| is_valid(stamp))?;
            let place = stamp.place.expose().trim().to_lowercase();
            (!place.is_empty()).then_some(place)
        };
        let (Some(now), Some(before)) = (place(newest), lines.find_map(place)) else {
            return false;
        };
        // "The kitchen" and "Old kitchen, by the fire" are the same place.
        // Missing a new one costs less than a narrator who interrupts.
        let shared = name_words(&now).any(|word| name_words(&before).any(|other| other == word));
        !shared && !now.contains(&before) && !before.contains(&now)
    }

    /// Who reads what the user says out of character, unless they choose. Without
    /// a narrator it is everyone, or it would change nothing.
    pub fn message_reader(&self) -> MessageReader {
        if self.has_narrator() {
            MessageReader::Only(Audience::Narrator)
        } else {
            MessageReader::Everyone
        }
    }

    /// Who reads the answer to a message with this reader. It may repeat the
    /// question and hold a secret, so only a narrator who read that ever does.
    pub(crate) fn answer_reader(&self, question: MessageReader) -> MessageReader {
        let narrator = MessageReader::Only(Audience::Narrator);
        let heard = question == MessageReader::Everyone || question == narrator;
        if self.has_narrator() && heard {
            narrator
        } else {
            MessageReader::Only(Audience::Outside)
        }
    }
}

impl Line {
    fn is_sendable(&self) -> bool {
        !self.hidden && !self.text.trim().is_empty()
    }

    /// Whether this voice may read it, if it may be sent at all.
    fn is_for(&self, audience: Audience) -> bool {
        match (self.aside(), audience) {
            (None, Audience::Narrator) | (_, Audience::Outside) => true,
            // The user chose these readers, wherever they are in the story.
            (Some(MessageReader::Everyone), _) => true,
            (Some(MessageReader::Only(reader)), _) => reader == audience,
            (None, Audience::Character(id)) => self.known_to(id),
        }
    }

    /// Why this voice does not read it. None if it does, or if there is nothing to
    /// read.
    pub(crate) fn kept_from(&self, audience: Audience) -> Option<Sent> {
        if self.text.trim().is_empty() {
            None
        } else if self.hidden {
            Some(Sent::Hidden)
        } else if self.is_for(audience) {
            None
        } else if self.aside().is_some() {
            Some(Sent::ForSomeoneElse)
        } else {
            Some(Sent::NotThere)
        }
    }

    /// Whether this voice reads it as a part of the story.
    pub(crate) fn is_story_for(&self, audience: Audience) -> bool {
        self.is_sendable() && self.aside().is_none() && self.is_for(audience)
    }

    /// Who reads this, if it is not part of the story. What the voice outside the
    /// story wrote never is.
    pub(crate) fn aside(&self) -> Option<MessageReader> {
        match (self.out_of_character, self.from) {
            (Some(mark), _) => Some(mark.reader),
            (None, Speaker::Outside) => Some(MessageReader::Only(Audience::Outside)),
            (None, _) => None,
        }
    }

    /// Whether these are this one's words, whoever wrote them.
    pub(crate) fn is_by(&self, character: Uuid) -> bool {
        match self.from {
            Speaker::Character(id) => id == character,
            Speaker::User => self.played == Some(character),
            Speaker::Narrator | Speaker::Outside => false,
        }
    }

    pub(crate) fn known_to(&self, character: Uuid) -> bool {
        self.is_by(character)
            || match &self.present {
                Present::Known(ids) => ids.contains(&character),
                Present::Unknown => true,
            }
    }
}

/// Names in one line, such as "Sam, Tom and Ivo".
pub(crate) fn listed<'a>(names: impl Iterator<Item = &'a str>, and: &str) -> String {
    let one_line = |name: &str| name.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut names: Vec<String> = names.map(one_line).collect();
    match names.pop() {
        Some(last) if !names.is_empty() => format!("{} {and} {last}", names.join(", ")),
        only => only.unwrap_or_default(),
    }
}

impl Member {
    /// Whether a person writes for them, though the user plays another now.
    pub(crate) fn stands_by(&self) -> bool {
        self.player || (self.persona && self.muted)
    }

    pub(crate) fn on_stage(&self) -> bool {
        self.place == Presence::Stage
    }

    pub(crate) fn name(&self) -> &str {
        self.card.prompt_name()
    }
}

#[cfg(test)]
mod tests {
    use inn_protocol::NarratorStyle;

    use super::*;
    use crate::testing::{line, scene};

    #[test]
    fn typed_marks_are_recognised() {
        for (text, words) in [
            ("OOC: slower, please", Some("slower, please")),
            ("  ooc:slower ", Some("slower")),
            ("((slower :)))", Some("slower :)")),
            ("((OOC: slower))", Some("slower")),
            ("((slower)) She nods. ((thanks))", None),
            ("She nods. ((slower))", None),
            ("(slower)", None),
            ("(())", None),
            ("((", None),
            ("OOC:", None),
            ("ooé", None),
            ("", None),
        ] {
            assert_eq!(typed_out_of_character(text).as_deref(), words, "{text}");
        }
    }

    #[test]
    fn only_a_narrator_who_read_the_question_reads_the_answer() {
        use Audience::{Character, Narrator, Outside};
        use MessageReader::{Everyone, Only};
        let mut scene = scene(&["Ilse"]);
        let ilse = Character(scene.cast[0].id);
        assert_eq!(scene.message_reader(), Everyone);
        for question in [Everyone, Only(ilse), Only(Narrator), Only(Outside)] {
            assert_eq!(scene.answer_reader(question), Only(Outside));
        }
        scene.narrator.style = NarratorStyle::VoicesEveryone;
        assert_eq!(scene.message_reader(), Only(Narrator));
        for (question, answer) in [
            (Everyone, Narrator),
            (Only(Narrator), Narrator),
            (Only(ilse), Outside),
            (Only(Outside), Outside),
        ] {
            assert_eq!(scene.answer_reader(question), Only(answer));
        }
    }

    #[test]
    fn the_voice_outside_reads_all_but_what_is_hidden() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        let from = |n| Speaker::Character(Uuid::from_u128(n));
        let aside = |reader| Line {
            out_of_character: Some(OutOfCharacter {
                reader,
                standing: false,
            }),
            ..line(Speaker::User, "Slower.")
        };
        let missed = Line {
            present: Present::Known(vec![Uuid::from_u128(2)]),
            ..line(from(2), "Alone at last.")
        };
        let hidden = Line {
            hidden: true,
            ..line(from(1), "Never mind.")
        };
        scene.branch = vec![
            missed,
            aside(MessageReader::Only(Audience::Character(Uuid::from_u128(2)))),
            aside(MessageReader::Only(Audience::Outside)),
            // Not story, even if the app lost the mark.
            line(Speaker::Outside, "Will do."),
            hidden,
            aside(MessageReader::Everyone),
        ];
        let read =
            |audience| -> Vec<usize> { scene.messages_for(audience).map(|(at, _)| at).collect() };
        assert_eq!(read(Audience::Outside), [0, 1, 2, 3, 5]);
        assert_eq!(read(Audience::Narrator), [0, 5]);
        assert_eq!(read(Audience::Character(Uuid::from_u128(1))), [5]);
        assert_eq!(read(Audience::Character(Uuid::from_u128(2))), [0, 1, 5]);
        assert_eq!(scene.story().count(), 1);
    }
}
