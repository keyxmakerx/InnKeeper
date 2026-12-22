//! Turns a stored roleplay and its pieces into what one voice may be told.

use std::collections::{HashMap, HashSet};

use inn_protocol::{
    Book, EventState, EventStep, Importance, LedgerRuns, NarratorStyle, Piece, Private,
    PromptPlace, Reader, SavedMessage, SavedRoleplay, Section, Usage, VoiceSettings,
};
use serde::Deserialize;
use ts_rs::TS;
use uuid::Uuid;

use super::about::{Open, about};
use super::{
    Audience, book_owner, event_states, may_read, owner_of, readable_sections, readable_summary,
};
use crate::memory::recall::NEWEST;
use crate::text::find_word;
use crate::{
    Card, DepthNote, Line, LorePiece, Macros, Member, ModelRef, ModelSettings, NoteRole, Persona,
    PlacedText, Presence, Roleplay, Speaker, private_debug,
};

/// A stored roleplay with everything it names. Pieces and books that are gone are
/// left out.
#[derive(Clone, PartialEq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Story {
    pub roleplay: SavedRoleplay,
    /// The messages of the current branch, the oldest first, hidden ones too.
    pub branch: Vec<SavedMessage>,
    /// The cast, and whom the user plays, whichever kind of record they are.
    pub characters: Vec<Piece>,
    /// The lorebooks of the roleplay and those of the characters.
    #[serde(default)]
    pub books: Vec<StoryBook>,
    /// What the "when it fits" request chose for this turn.
    #[serde(default)]
    pub fits: Vec<Uuid>,
    /// New for every turn and every regeneration.
    pub turn_seed: u32,
}

#[derive(Clone, PartialEq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct StoryBook {
    pub book: Book,
    pub pieces: Vec<Piece>,
}

private_debug!(Story, StoryBook);

/// What the engine needs for a turn in which a model writes as `voice`. Of pieces
/// and the scene it holds only what this voice may read, and no prompt can be
/// built from it for another. The branch still holds messages that they did not
/// hear: [`crate::build_prompt`] leaves those out, and any other request must
/// choose with [`Roleplay::messages_for`]. For
/// [`crate::next_turn`], make the narrator's, which has all of the cast.
///
/// Set `memories`, `ledger`, `passages`, `chosen`, `more_to_come` and `left` on
/// the result. A spoiler off stage is not in it for a character who has not heard
/// of them.
/// None if whom the user plays is missing.
pub fn scene_for(story: &Story, voice: Audience) -> Option<Roleplay> {
    let saved = &story.roleplay;
    let find = |id: Uuid| story.characters.iter().find(|piece| piece.id == id);
    let branch: Vec<Line> = story.branch.iter().map(line).collect();
    let telling = Telling::new(story, voice, &branch);

    let persona = telling.persona()?;
    let cast: Vec<Member> = saved
        .cast
        .iter()
        // Whom the user plays, no AI does.
        .filter(|member| member.piece != saved.playing)
        .filter_map(|member| {
            let piece = find(member.piece)?;
            let group = saved
                .groups
                .iter()
                .find(|group| Some(group.id) == member.group);
            let own = member.voice.length;
            let (brief, more) = telling.brief(piece, member.place);
            Some(Member {
                id: piece.id,
                card: telling.card(piece),
                brief,
                more,
                place: member.place,
                muted: member.muted,
                persona: saved.personas.iter().any(|p| p.id == member.piece),
                length: own.or(group.and_then(|group| group.voice.length)),
                wordiness: piece
                    .voice
                    .as_ref()
                    .map(|voice| voice.wordiness)
                    .unwrap_or_default(),
                importance: telling.importance(piece),
            })
        })
        .collect();

    let states = event_states(
        story
            .branch
            .iter()
            .filter(|message| message.out_of_character.is_none())
            .map(|message| message.events.as_slice()),
    );
    let mut lore = telling.lore(&states);
    lore.extend(telling.notes());
    let scenario = telling.scene_sections(&mut lore);
    let on_stage = |id: Uuid| {
        cast.iter()
            .any(|member| member.id == id && member.place == Presence::Stage)
    };
    let links = story.characters.iter().filter(|piece| on_stage(piece.id));
    let links = links.flat_map(|piece| &piece.links).copied().collect();

    let mut narrator = saved.narrator.clone();
    if !telling.knows_all() {
        narrator.instructions = Private::default();
    }
    let some = |text: &Private<String>| {
        let text = text.expose();
        (!text.trim().is_empty()).then(|| text.clone())
    };
    let mut scene = Roleplay {
        made_for: Some(voice),
        narrator,
        cast,
        persona,
        scenario,
        lorebooks: Vec::new(),
        lore,
        links,
        branch: branch.clone(),
        greeting: None,
        memories: Vec::new(),
        ledger: (saved.ledger.runs != LedgerRuns::Off).then(Vec::new),
        passages: Vec::new(),
        instructions: some(&saved.instructions),
        closing: some(&saved.closing),
        note: saved.note.as_ref().map(|note| DepthNote {
            text: note.text.expose().clone(),
            depth: note.below as usize,
            role: NoteRole::System,
        }),
        stamps: saved.stamps,
        chat_seed: saved.seed,
        turn_seed: story.turn_seed,
        length: saved.voice.length.unwrap_or_default(),
        narrator_length: saved.narrator_voice.length,
        event_waits: event_waits(story, &states),
        chosen: None,
        more_to_come: false,
        again: false,
        rewrite: None,
        left: None,
    };
    let mut cast = std::mem::take(&mut scene.cast);
    cast.retain(|member| {
        find(member.id).is_none_or(|piece| telling.may_name(piece)) || {
            let name = member.name().trim().to_lowercase();
            scene.messages_for(voice).any(|(_, line)| {
                line.is_by(member.id) || find_word(&line.text.to_lowercase(), &name).is_some()
            })
        }
    });
    scene.cast = cast;
    Some(scene)
}

/// Everywhere a model is set for a turn of this voice's, for
/// [`crate::choose_model`].
pub fn models_for(
    roleplay: &SavedRoleplay,
    voice: Audience,
    user: Option<ModelRef>,
) -> ModelSettings {
    let model = |settings: &VoiceSettings| settings.model.clone();
    let mut models = ModelSettings {
        roleplay: model(&roleplay.voice),
        user,
        ..ModelSettings::default()
    };
    match voice {
        Audience::Character(id) => {
            let member = roleplay.cast.iter().find(|member| member.piece == id);
            let group = member.and_then(|member| member.group);
            let group = roleplay.groups.iter().find(|other| Some(other.id) == group);
            models.member = member.and_then(|member| model(&member.voice));
            models.group = group.and_then(|group| model(&group.voice));
        }
        Audience::Narrator => models.narrator = model(&roleplay.narrator_voice),
        Audience::Outside => {
            models.outside = model(&roleplay.outside_voice);
            models.narrator = model(&roleplay.narrator_voice)
                .filter(|_| roleplay.narrator.style != NarratorStyle::None);
        }
    }
    models
}

/// Whether an event has begun that the narrator has not told yet.
fn event_waits(story: &Story, states: &HashMap<Uuid, EventState>) -> bool {
    let running = |event| matches!(states.get(&event), Some(EventState::Running { .. }));
    for message in story.branch.iter().rev() {
        if message.out_of_character.is_some() {
            continue;
        }
        // It comes with the message that set it off, which may be the narrator's.
        let began = message
            .events
            .iter()
            .any(|change| change.change == EventStep::Started && running(change.event));
        if began {
            return true;
        }
        if message.from == inn_protocol::Speaker::Narrator && !message.hidden {
            return false;
        }
    }
    false
}

fn line(message: &SavedMessage) -> Line {
    Line {
        id: message.id,
        from: match message.from {
            inn_protocol::Speaker::Persona(_) => Speaker::User,
            inn_protocol::Speaker::Character(id) => Speaker::Character(id),
            inn_protocol::Speaker::Narrator => Speaker::Narrator,
            inn_protocol::Speaker::Outside => Speaker::Outside,
        },
        played: match message.from {
            inn_protocol::Speaker::Persona(id) => Some(id),
            _ => None,
        },
        name: message.name.expose().clone(),
        text: message.text.expose().clone(),
        hidden: message.hidden,
        present: message.present.clone(),
        revision: message.revision,
        stamp: message.stamp.as_ref().map(|stamp| stamp.stamp.clone()),
        out_of_character: message.out_of_character,
    }
}

/// On what a spoiler is called, for a voice that is told.
const SECRET_SO_FAR: &str = " (a secret so far)";

/// Whoever is in the cast or played owns their sections, also a persona without a
/// voice.
struct Telling<'a> {
    story: &'a Story,
    voice: Audience,
    /// The last messages that this voice has read, the newest first.
    newest: Vec<&'a str>,
}

impl<'a> Telling<'a> {
    fn new(story: &'a Story, voice: Audience, branch: &'a [Line]) -> Self {
        let read = branch.iter().rev().filter(|line| line.is_story_for(voice));
        Self {
            story,
            voice,
            newest: read.take(NEWEST).map(|line| line.text.as_str()).collect(),
        }
    }

    fn adjusted(&self, piece: &Piece) -> Option<&inn_protocol::AdjustedPiece> {
        let mut adjusted = self.story.roleplay.adjusted.iter();
        adjusted.find(|adjusted| adjusted.piece == piece.id)
    }

    fn importance(&self, piece: &Piece) -> Importance {
        let adjusted = self.adjusted(piece).and_then(|a| a.importance);
        adjusted.unwrap_or(piece.importance)
    }

    /// Whether the model writes as this one character, and so gets what is meant
    /// for their voice.
    fn is_own(&self, piece: &Piece) -> bool {
        self.voice == Audience::Character(piece.id)
    }

    fn knows_all(&self) -> bool {
        !matches!(self.voice, Audience::Character(_))
    }

    fn persona(&self) -> Option<Persona> {
        let id = self.story.roleplay.playing;
        let piece = self.story.characters.iter().find(|piece| piece.id == id)?;
        let summary = readable_summary(piece, self.voice).map(str::to_owned);
        let (description, more) = if self.knows_all() {
            let told = self.told(piece, Some(piece.id), |_| true);
            let about: Vec<String> = summary.into_iter().chain(told).collect();
            (about.join("\n"), None)
        } else {
            let about = about(summary, open_sections(piece), &self.newest);
            (about.core, about.rest)
        };
        Some(Persona {
            id,
            name: called(piece).to_owned(),
            description,
            more,
        })
    }

    fn owner<'b>(&'b self, piece: &'b Piece, book_of: Option<Uuid>) -> Option<&'b Piece> {
        let id = owner_of(piece, book_of)?;
        if id == piece.id {
            return Some(piece);
        }
        self.story.characters.iter().find(|other| other.id == id)
    }

    /// Whether this voice may be given the piece's name. That of a spoiler is kept
    /// from the characters until it is there to be seen.
    fn may_name(&self, piece: &Piece) -> bool {
        let saved = &self.story.roleplay;
        let mut cast = saved.cast.iter();
        !piece.spoiler
            || self.knows_all()
            || self.is_own(piece)
            || piece.id == saved.playing
            || cast.any(|m| m.piece == piece.id && m.place == Presence::Stage)
    }

    /// The sections that pass, as one text. None if there is nothing to say.
    ///
    /// Titles are left out of a piece with one section, because they are often
    /// just "Description". A voice that knows more than the characters do is told
    /// what is secret, except where a character's sections are all for that
    /// character alone, because an imported card marks it all so.
    fn told(
        &self,
        piece: &Piece,
        book_of: Option<Uuid>,
        wanted: impl Fn(&Section) -> bool,
    ) -> Option<String> {
        let sections: Vec<&Section> = readable_sections(piece, book_of, self.voice)
            .filter(|section| wanted(section) && !section.text.expose().trim().is_empty())
            .collect();
        let several = sections.len() > 1;
        let mut readers = piece.sections.iter().map(|section| section.reader);
        let unsorted = piece.voice.is_some() && readers.all(|reader| reader == Reader::Character);
        let owner = self.owner(piece, book_of).map(called);
        let parts: Vec<String> = sections
            .into_iter()
            .map(|section| {
                let secret = match (section.reader, &owner) {
                    _ if !self.knows_all() => String::new(),
                    (Reader::Everyone | Reader::Nobody, _) => String::new(),
                    (Reader::Character, Some(_)) if unsorted => String::new(),
                    (Reader::Character, Some(owner)) => {
                        format!(" (among the characters, only {owner} knows this)")
                    }
                    (Reader::Character | Reader::Narrator, _) => {
                        " (no character knows this)".to_owned()
                    }
                };
                let title = one_line(section.title.expose());
                let title = if several { title } else { String::new() };
                let text = section.text.expose().trim();
                match format!("{title}{secret}").trim() {
                    "" => text.to_owned(),
                    heading => format!("## {heading}\n{text}"),
                }
            })
            .collect();
        (!parts.is_empty()).then(|| parts.join("\n"))
    }

    /// Only names, unless the voice may know more.
    fn card(&self, piece: &Piece) -> Card {
        let mut card = Card {
            name: piece.name.expose().clone(),
            ..Card::default()
        };
        if let Some(voice) = &piece.voice {
            card.nickname = Some(voice.called.expose().clone());
            card.extensions.insert(
                "talkativeness".to_owned(),
                (f64::from(voice.talkativeness) / 100.0).into(),
            );
        }
        let place = |section: &Section| section.place.unwrap_or(piece.place);
        let told = |wanted: &dyn Fn(&Section) -> bool| {
            self.told(piece, Some(piece.id), wanted).unwrap_or_default()
        };
        if self.is_own(piece) {
            let at = |wanted: PromptPlace| told(&|section| place(section) == wanted);
            card.system_prompt = beside_the_usual(at(PromptPlace::Instructions));
            card.post_history_instructions = beside_the_usual(at(PromptPlace::End));
            card.description = told(&|section| {
                matches!(
                    place(section),
                    PromptPlace::Auto
                        | PromptPlace::BeforeCharacters
                        | PromptPlace::AfterCharacters
                )
            });
            if let Some(voice) = &piece.voice {
                card.mes_example = voice.examples.expose().clone();
            }
        } else if self.knows_all() {
            // How to play them is for a model that plays only them.
            card.description = told(&|section| {
                section.reader != Reader::Character
                    || !matches!(place(section), PromptPlace::Instructions | PromptPlace::End)
            });
        }
        card
    }

    /// What another character's model is told about this one, and what comes and
    /// goes with the moment. The first line is for when they are not in the scene.
    fn brief(&self, piece: &Piece, place: Presence) -> (Option<String>, Option<String>) {
        let mut summary = readable_summary(piece, self.voice).map(one_line);
        if let Some(summary) = summary.as_mut().filter(|_| piece.spoiler) {
            summary.push_str(SECRET_SO_FAR);
        }
        // Whoever is not on stage gets the first line only, and without a summary
        // that would be a piece of a section.
        if place != Presence::Stage || self.importance(piece) == Importance::Minor {
            return (summary, None);
        }
        let about = about(summary, open_sections(piece), &self.newest);
        ((!about.core.is_empty()).then_some(about.core), about.rest)
    }

    /// The speaker's own sections that stand with the scenario or among the
    /// messages.
    fn notes(&self) -> Option<LorePiece> {
        let mut characters = self.story.characters.iter();
        let piece = characters.find(|piece| self.is_own(piece))?;
        let among = |section: &Section| {
            let place = section.place.unwrap_or(piece.place);
            matches!(
                place,
                PromptPlace::Scenario | PromptPlace::AmongMessages { .. }
            )
        };
        self.steady(piece, self.placed(piece, Some(piece.id), among))
    }

    fn steady(&self, piece: &Piece, texts: Vec<PlacedText>) -> Option<LorePiece> {
        (!texts.is_empty()).then(|| LorePiece {
            id: piece.id,
            title: piece.name.expose().clone(),
            texts,
            usage: Usage {
                always: true,
                ..Usage::default()
            },
            importance: Importance::Critical,
            links: Vec::new(),
            char: None,
            now: false,
        })
    }

    /// One text for each place that the piece's sections name.
    fn placed(
        &self,
        piece: &Piece,
        book_of: Option<Uuid>,
        wanted: impl Fn(&Section) -> bool,
    ) -> Vec<PlacedText> {
        let place = |section: &Section| section.place.unwrap_or(piece.place);
        let mut places: Vec<PromptPlace> = Vec::new();
        for section in piece.sections.iter().filter(|section| wanted(section)) {
            if !places.contains(&place(section)) {
                places.push(place(section));
            }
        }
        places
            .into_iter()
            .filter_map(|here| {
                let wanted = |section: &Section| wanted(section) && place(section) == here;
                let text = self.told(piece, book_of, wanted)?;
                Some(PlacedText { place: here, text })
            })
            .collect()
    }

    /// The scene's own sections. Returns those that stand where the scenario does
    /// and adds the others to the lore. Nobody's, so what is meant for "this
    /// character" is the narrator's.
    fn scene_sections(&self, lore: &mut Vec<LorePiece>) -> Option<String> {
        let saved = &self.story.roleplay;
        let mut scenario = Vec::new();
        for section in &saved.sections {
            let text = section.text.expose().trim();
            if text.is_empty() || !may_read(section.reader, None, self.voice) {
                continue;
            }
            let title = one_line(section.title.expose());
            let place = section.place.unwrap_or_default();
            let with_scenario = matches!(place, PromptPlace::Auto | PromptPlace::Scenario);
            let secret = self.knows_all() && section.reader != Reader::Everyone;
            let heading = match (with_scenario && saved.sections.len() > 1, secret) {
                (_, true) => format!("{title} (no character knows this)"),
                (true, false) => title.clone(),
                (false, false) => String::new(),
            };
            let text = match heading.trim() {
                "" => text.to_owned(),
                heading => format!("## {heading}\n{text}"),
            };
            if with_scenario {
                scenario.push(text);
                continue;
            }
            lore.push(LorePiece {
                id: section.id,
                title,
                texts: vec![PlacedText { place, text }],
                usage: Usage {
                    always: true,
                    ..Usage::default()
                },
                importance: Importance::Critical,
                links: Vec::new(),
                char: None,
                now: false,
            });
        }
        (!scenario.is_empty()).then(|| scenario.join("\n"))
    }

    /// Lore from the roleplay's books and those of whoever is there.
    fn lore(&self, states: &HashMap<Uuid, EventState>) -> Vec<LorePiece> {
        let saved = &self.story.roleplay;
        let cast = || {
            let characters = self.story.characters.iter();
            characters.filter(|piece| {
                piece.id == saved.playing || saved.cast.iter().any(|m| m.piece == piece.id)
            })
        };
        let here = |piece: &&Piece| {
            let mut stage = saved.cast.iter();
            self.is_own(piece)
                || piece.id == saved.playing
                || stage.any(|m| m.piece == piece.id && m.place == Presence::Stage)
        };
        let theirs = cast().filter(here).filter_map(|piece| piece.voice.as_ref());
        let wanted: HashSet<Uuid> = theirs
            .flat_map(|voice| &voice.books)
            .chain(&saved.books)
            .copied()
            .collect();

        let mut lore = Vec::new();
        let mut seen = HashSet::new();
        for from in &self.story.books {
            if !wanted.contains(&from.book.id) || !seen.insert(from.book.id) {
                continue;
            }
            let owner = book_owner(from.book.id, cast());
            for piece in &from.pieces {
                lore.extend(self.lore_piece(piece, &from.book, owner, states));
            }
        }
        lore
    }

    fn lore_piece(
        &self,
        piece: &Piece,
        book: &Book,
        owner: Option<Uuid>,
        states: &HashMap<Uuid, EventState>,
    ) -> Option<LorePiece> {
        let adjusted = self.adjusted(piece).and_then(|a| a.usage.as_ref());
        let mut usage = adjusted.unwrap_or(&piece.usage).clone();
        let now = if piece.plan.is_some() {
            // An event is there while it runs, however it was started. It is the
            // narrator's to tell.
            let told =
                self.knows_all() || self.story.roleplay.narrator.style == NarratorStyle::None;
            let running = matches!(states.get(&piece.id), Some(EventState::Running { .. }));
            if !told || !running {
                return None;
            }
            true
        } else if usage.enabled {
            usage.when_it_fits && self.story.fits.contains(&piece.id)
        } else {
            return None;
        };
        let words = &mut usage.words;
        words.look_back = words.look_back.or(book.look_back);

        let mut texts = self.placed(piece, owner, |_| true);
        // A piece without text can still bring in what it links to.
        let known = self.may_name(piece);
        let name = one_line(called(piece));
        for text in &mut texts {
            let begin = text.text.lines().next().unwrap_or_default().to_lowercase();
            let says_so = find_word(&begin, &name.to_lowercase()).is_some();
            let about = match (known, piece.spoiler) {
                (false, _) => String::new(),
                (true, true) if self.knows_all() => format!("{name}{SECRET_SO_FAR}"),
                _ if says_so => String::new(),
                _ => name.clone(),
            };
            let heading = match (piece.plan.is_some(), about.as_str()) {
                (true, "") => "Happening now".to_owned(),
                (true, name) => format!("Happening now, {name}"),
                (false, "") => continue,
                (false, name) => name.to_owned(),
            };
            let space = if text.text.starts_with('#') {
                '\n'
            } else {
                ' '
            };
            text.text = format!("{heading}:{space}{}", text.text);
        }
        let mut char = self
            .owner(piece, owner)
            .map(|owner| called(owner).to_owned());
        if self
            .owner(piece, owner)
            .is_some_and(|owner| !self.may_name(owner))
        {
            // The words that bring it in still need the name.
            let macros = Macros {
                char: char.unwrap_or_default(),
                user: self.persona()?.name,
                turn_seed: self.story.turn_seed,
                chat_seed: self.story.roleplay.seed,
            };
            let words = &mut usage.words;
            for word in words.any.iter_mut().chain(&mut words.also) {
                *word = macros.expand(word.expose()).into();
            }
            // None would mean the speaker.
            char = Some("someone".to_owned());
        }
        let title = if known {
            piece.name.expose().as_str()
        } else {
            ""
        };
        Some(LorePiece {
            id: piece.id,
            title: title.to_owned(),
            texts,
            usage,
            importance: self.importance(piece),
            links: piece.links.clone(),
            char,
            now,
        })
    }
}

/// What anyone may know of them. Without titles if there is only one section,
/// because they are often just "Description".
fn open_sections(piece: &Piece) -> Vec<Open> {
    let mut open: Vec<Open> = piece
        .sections
        .iter()
        .filter(|section| section.reader == Reader::Everyone)
        .filter(|section| !section.text.expose().trim().is_empty())
        .map(|section| Open {
            id: section.id,
            heading: one_line(section.title.expose()),
            text: section.text.expose().trim().to_owned(),
        })
        .collect();
    if let [only] = open.as_mut_slice() {
        only.heading.clear();
    }
    open
}

/// The name that prompts use.
fn called(piece: &Piece) -> &str {
    let called = piece.voice.as_ref().map(|voice| voice.called.expose());
    called
        .filter(|called| !called.trim().is_empty())
        .unwrap_or(piece.name.expose())
}

/// Added to the app's own words, unless the text says where those belong.
fn beside_the_usual(text: String) -> String {
    if text.is_empty() || text.to_lowercase().contains("{{original}}") {
        return text;
    }
    format!("{{{{original}}}}\n\n{text}")
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests;
