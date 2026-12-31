//! The memory of one open roleplay, as the app uses it: it holds the records and
//! the messages, so that neither has to be handed over again for every step.

use std::collections::{BTreeSet, HashSet};
use std::ops::Range;

use inn_protocol::{Outcome as EventOutcome, Stamp};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::answer::{AnswerError, Outcome};
use super::book::{Book, Fact, Kind, Knowers, MessageRef, Record, Touched, Wording};
use super::choose::{Chosen, Moment, Viewer};
use super::question::Question;
use super::recall::{Comparable, Likeness, newest};
use super::request::{Limits, Message, Pending, PieceRef, Request, told_apart};
use super::view::{Branch, Settings, Version, View};
use crate::map::MapMemory;
use crate::{Passage, estimate_tokens, private_debug};

/// Who a prompt is for.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum MemoryReader {
    /// By id. Told only what they know.
    Character(String),
    /// The same for a character who turned out to be the same as others in this
    /// story, by all ids: their own first.
    Joined(Vec<String>),
    /// Told everything.
    Narrator,
}

impl MemoryReader {
    fn viewer(&self) -> Viewer<'_> {
        match self {
            Self::Character(id) => Viewer::Character(id),
            Self::Joined(ids) => Viewer::Joined(ids),
            Self::Narrator => Viewer::Narrator,
        }
    }
}

/// What the next speaker needs memories for.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Remembering {
    pub reader: MemoryReader,
    /// The cast, the persona and the lore of this roleplay.
    pub pieces: Vec<PieceRef>,
    /// Ids of the characters present, and of the place if it is a piece.
    pub stage: Vec<String>,
    /// Place on the branch of the oldest message that is still in the prompt
    /// word for word.
    pub history_from: usize,
    /// Ids of the messages that the reader's group is not given, from `leftOut`. What
    /// came from them is not told. Empty for a story that is not split.
    pub left_out: Vec<String>,
}

/// A request to send. Give the answer to [`Keeper::answer`] with the same run.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, rename = "MemoryAsked", export_to = "../engine/types/")]
pub struct Asked {
    pub request: Request,
    /// How many messages it covers. It can be fewer than were due.
    pub covers: usize,
}

/// Something the user does to a memory.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export, rename = "MemoryAction", export_to = "../engine/types/")]
pub enum Action {
    /// A new memory in the user's own words, on every branch.
    Write {
        kind: Kind,
        wording: Wording,
    },
    /// `run` is the one of the version on screen, or null for a memory that the
    /// user wrote. This locks the memory.
    Edit {
        memory: String,
        run: Option<String>,
        wording: Wording,
    },
    /// Goes back to the automatic wording.
    DropEdit {
        memory: String,
        run: String,
    },
    Pin {
        memory: String,
        pinned: bool,
    },
    Lock {
        memory: String,
        locked: bool,
    },
    /// On all branches. The messages it came from stay, and can still be shown
    /// to a character word for word. The screen must say so, and offer to hide
    /// them.
    Delete {
        memory: String,
    },
    Undo {
        memory: String,
        run: String,
        undone: bool,
    },
    /// Everything one round did.
    UndoRun {
        run: String,
        undone: bool,
    },
    /// Has the messages of a round read afresh. This costs a request.
    ReadAgain {
        run: String,
    },
    /// Applies a change that was held back from a locked memory.
    AcceptHeld {
        memory: String,
        run: String,
    },
    DismissHeld {
        memory: String,
        run: String,
    },
    /// Answers whether someone in `claimed` knows a memory.
    Tell {
        memory: String,
        run: String,
        who: String,
        knows: bool,
    },
    /// Says who knows a memory. No holds for every wording that there is or will be,
    /// and yes for the one from `run`. This does not lock the memory.
    SetKnows {
        memory: String,
        /// Null for one the user wrote.
        run: Option<String>,
        who: String,
        knows: bool,
    },
    /// Somebody does not count as having been there for these messages any more, as when
    /// a player says "Stay here" after the others have gone on. Nobody tells them what
    /// comes from there, in any wording. What they wrote themselves they still know.
    /// Take them out of `present` of these messages as well.
    Unheard {
        who: String,
        messages: Vec<String>,
    },
    /// What an event led to, at the place on the branch of the message where it
    /// ended. `memory` is the one it changes if it happened before.
    Event {
        at: usize,
        #[ts(as = "String")]
        event: Uuid,
        #[ts(as = "EventOutcome<String>")]
        outcome: EventOutcome<Uuid>,
        #[serde(default)]
        #[ts(optional = nullable)]
        memory: Option<String>,
        /// Whoever knows it is told it as long as there is any room.
        #[serde(default)]
        #[ts(as = "Option<bool>", optional)]
        lasting: bool,
        /// Of those who heard the message, only these know it. It never adds anybody.
        #[serde(default)]
        #[ts(optional = nullable)]
        among: Option<Vec<String>>,
    },
}

/// A memory for the screen.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ShownMemory {
    pub id: String,
    pub pinned: bool,
    pub locked: bool,
    /// What the user did to it cannot be read. So no character is told it, it is in no
    /// lore, and it can only be deleted.
    pub unreadable: bool,
    /// A condensed summary stands in for it.
    pub condensed: bool,
    /// A short version for characters who missed part of the story. The narrator
    /// is told the whole story instead.
    pub side: bool,
    /// What an event brought out, and not how one ended.
    pub lasting: bool,
    /// Ids of those who know this summary and are told another one in its place.
    pub untold: Vec<String>,
    /// Oldest first, undone ones included. The last that is not undone counts.
    pub versions: Vec<ShownVersion>,
    /// Changes that wait for the user, because the memory is locked.
    pub held: Vec<HeldChange>,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ShownVersion {
    /// Null for one the user wrote.
    pub run: Option<String>,
    /// When the AI wrote it, in milliseconds since 1970. Null if that was not noted.
    #[ts(type = "number | null")]
    pub written: Option<u64>,
    pub kind: Kind,
    pub wording: Wording,
    /// Ids of the messages it came from.
    pub messages: Vec<String>,
    /// When and where it begins, and where it ends if that differs.
    pub stamps: Vec<Stamp>,
    /// Ids of those the AI says know this, although they were not there. They
    /// are not told until the user agrees. One can be a place or a thing: offer
    /// only characters.
    pub claimed: Vec<String>,
    pub edited: bool,
    pub undone: bool,
    /// It adds to the version before it instead of replacing it.
    pub adds: bool,
    /// It may be out of date, because a message behind an older version was
    /// changed. Offer [`Action::ReadAgain`] beside it.
    pub doubtful: bool,
    /// Nobody is told it, because a message behind an older version is hidden or
    /// deleted now. Offer [`Action::ReadAgain`] beside it.
    pub withheld: bool,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct HeldChange {
    pub run: String,
    pub kind: Kind,
    pub wording: Wording,
}

/// Messages that no model would read, so nothing is remembered from them.
/// [`Action::ReadAgain`] has them read after all, for example by another model.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct SkippedRound {
    pub run: String,
    /// Ids of the messages.
    pub messages: Vec<String>,
}

/// A round that is worth reading once more, and its places on the branch.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct AnotherLook {
    pub run: String,
    pub from: usize,
    pub to: usize,
}

/// See the module.
#[derive(Default)]
pub struct Keeper {
    book: Book,
    chat: Vec<Message>,
    refs: Vec<MessageRef>,
    personas: Vec<String>,
    /// Requests that wait for an answer. They stay in here, because they name
    /// times and places from the story.
    waiting: Vec<Pending>,
    /// For the next round.
    questions: Vec<Question>,
}

private_debug!(
    MemoryReader,
    Remembering,
    Asked,
    Action,
    ShownMemory,
    ShownVersion,
    HeldChange,
    SkippedRound,
    AnotherLook,
    Keeper,
);

fn room(tokens: usize) -> Limits<'static> {
    Limits {
        tokens,
        count: &estimate_tokens,
    }
}

impl Keeper {
    pub fn new(records: impl IntoIterator<Item = Record>) -> Self {
        Self {
            book: Book::from_records(records),
            ..Self::default()
        }
    }

    /// Takes in a record that another device or tab stored.
    pub fn put(&mut self, record: Record) {
        self.book.untell_everybody();
        self.book.put(record);
        self.book.tell_everybody(&self.chat);
    }

    /// See [`Book::set_unreadable`].
    pub fn set_unreadable(&mut self, id: String, is_note: bool) {
        self.book.set_unreadable(id, is_note);
        self.book.tell_everybody(&self.chat);
    }

    /// Takes out a record that another device or tab deleted.
    pub fn take_out(&mut self, id: &str) {
        self.book.take_out(id);
    }

    /// The record to store after a change.
    pub fn record(&self, id: &str) -> Option<Record> {
        self.book.record(id)
    }

    /// Sets the messages of the current branch from place `from` on. Those
    /// before it stay as they are. False, and nothing changes, if there are
    /// fewer than that.
    ///
    /// `personas` are the ids of all personas of the roleplay, those of other players
    /// included. While these are at several places, each place is read by itself.
    pub fn set_chat(&mut self, from: usize, messages: Vec<Message>, personas: Vec<String>) -> bool {
        if from > self.chat.len() {
            return false;
        }
        self.chat.truncate(from);
        self.refs.truncate(from);
        self.refs.extend(messages.iter().map(|m| m.at.clone()));
        self.chat.extend(messages);
        self.personas = personas;
        self.fill_in();
        self.book.tell_everybody(&self.chat);
        true
    }

    /// Whoever speaks in the part of the story that says nothing of who was there knows
    /// all of that part. Somebody who joins later speaks only after it.
    fn fill_in(&mut self) {
        let mut there: Vec<String> = Vec::new();
        for message in self.chat.iter().filter(|message| message.everybody) {
            if let Some(speaker) = &message.speaker
                && !there.contains(speaker)
            {
                there.push(speaker.clone());
            }
        }
        for message in self.chat.iter_mut().filter(|message| message.everybody) {
            message.present.clone_from(&there);
        }
    }

    fn look<T>(&self, look: impl FnOnce(&View) -> T) -> T {
        let branch = Branch::new(&self.refs);
        look(&self.book.view_of_all(&branch, &self.personas, &[]))
    }

    /// See [`View::due`].
    pub fn due(&self, settings: &Settings, left_out: usize) -> Option<Range<usize>> {
        self.look(|view| view.due(settings, left_out, |at| self.chat[at].cue()))
    }

    /// What to ask along with the next round, the most important first, in place of what
    /// waited before. Each is asked once, and never causes a request.
    pub fn set_questions(&mut self, questions: Vec<Question>) {
        self.questions = questions;
    }

    /// See [`View::ask_along`]. `due` is what [`Keeper::due`] gave. One request about
    /// messages waits at a time, and one that condenses.
    pub fn ask(
        &mut self,
        run: String,
        due: Range<usize>,
        pieces: &[PieceRef],
        tokens: usize,
        tries: usize,
    ) -> Option<Asked> {
        let messages = self.chat.get(due)?;
        let asked = self.look(|view| {
            let room = room(tokens);
            view.ask_along(run, messages, pieces, room, tries, &self.questions)
        });
        let asked = asked?;
        self.questions.retain(|one| !asked.1.has_asked(&one.id));
        self.wait_for(asked)
    }

    /// Asks for one summary in place of the oldest ones, if there are enough:
    /// first of the whole story, and then of what someone on `stage` knows, if
    /// that no longer fits in the `memories` tokens a prompt has for it.
    ///
    /// `apart` holds, for each group of a story that is split, the ids of the messages
    /// that it is not given. What only some groups know is never joined with the rest.
    pub fn ask_to_condense(
        &mut self,
        run: String,
        stage: &[String],
        apart: &[Vec<String>],
        memories: usize,
        tokens: usize,
    ) -> Option<Asked> {
        let apart = apart.iter();
        let apart: Vec<HashSet<&str>> = apart
            .map(|ids| ids.iter().map(String::as_str).collect())
            .collect();
        let branch = Branch::new(&self.refs);
        let view = self.book.view_of_all(&branch, &self.personas, &apart);
        let ask = |view: &View| {
            if let Some(due) = view.condense_due() {
                return view.ask_to_condense(run, &due, false, room(tokens));
            }
            let mut stage = stage.iter();
            let due = stage.find_map(|who| view.condense_due_for(who, room(memories)))?;
            view.ask_to_condense(run, &due, true, room(tokens))
        };
        let asked = ask(&view);
        self.wait_for(asked?)
    }

    fn wait_for(&mut self, (request, pending): (Request, Pending)) -> Option<Asked> {
        let covers = pending.len();
        self.waiting
            .retain(|other| other.condense.is_some() != pending.condense.is_some());
        self.waiting.push(pending);
        Some(Asked { request, covers })
    }

    /// See [`Book::set_time`].
    pub fn set_time(&mut self, now: u64) {
        self.book.set_time(now);
    }

    /// See [`Book::read_answer`]. After an error, ask again with one more try.
    /// An answer to a request that does not wait is [`AnswerError::AlreadyRead`].
    pub fn answer(
        &mut self,
        run: &str,
        answer: &str,
        pieces: &[PieceRef],
        new_id: impl FnMut() -> String,
    ) -> Result<Outcome, AnswerError> {
        let at = self.waiting.iter().position(|pending| pending.run == run);
        let at = at.ok_or(AnswerError::AlreadyRead)?;
        let read = self
            .book
            .read_answer(&self.waiting[at], answer, pieces, new_id);
        if read.is_ok() {
            self.waiting.remove(at);
        }
        read
    }

    /// Goes past messages that no model would read, after the last try failed.
    /// See [`Book::skip`].
    pub fn skip(&mut self, run: &str, by: &str) -> Touched {
        let at = self.waiting.iter().position(|pending| pending.run == run);
        let Some(at) = at.filter(|at| self.waiting[*at].is_last_try()) else {
            return Touched::default();
        };
        let pending = self.waiting.remove(at);
        self.book.skip(&pending, by)
    }

    /// What was skipped on this branch, for the screen.
    pub fn skipped(&self) -> Vec<SkippedRound> {
        self.look(|view| {
            let whole = view.runs.iter().filter(|(_, whole)| *whole);
            let runs = whole.filter_map(|(id, _)| self.book.run(id));
            runs.filter(|run| run.skipped)
                .map(|run| SkippedRound {
                    run: run.id.clone(),
                    messages: run.own().map(|m| m.id.clone()).collect(),
                })
                .collect()
        })
    }

    /// Rounds on this branch that are worth reading once more, the oldest first. With
    /// `by`, those that were skipped and that it has not tried yet: they can be read
    /// without asking the user. Without it, all that were skipped, and those behind a
    /// memory that is withheld or doubtful. These are for the user to ask for, because
    /// what they deleted or undid there can come back.
    ///
    /// Ask about each with [`Keeper::ask_again`]. After a good answer do
    /// [`Action::ReadAgain`] to it, so that the new round takes its place. Until then
    /// everything it brought counts. Say with [`Keeper::looked`] who it was: of the new
    /// round if there is one, or else of this one. So each is tried once by itself.
    pub fn worth_another_look(&self, by: Option<&str>) -> Vec<AnotherLook> {
        self.look(|view| {
            let versions = view.memories.iter().flat_map(|memory| &memory.versions);
            let unsure = versions.filter(|one| !one.undone && (one.doubtful || one.withheld));
            let unsure: HashSet<&str> = match by {
                Some(_) => HashSet::new(),
                None => unsure.filter_map(|one| one.run).collect(),
            };
            let whole = view.runs.iter().filter(|(_, whole)| *whole);
            let runs = whole.filter_map(|(id, _)| self.book.run(id));
            let runs = runs.filter(|run| {
                (run.skipped || unsure.contains(run.id.as_str()))
                    && run.level == 0
                    && !run.outcome
                    && (by.is_none() || run.looked_by.as_deref() != by)
            });
            let mut all: Vec<AnotherLook> = runs
                .filter_map(|run| {
                    let place = |at: &MessageRef| self.refs.iter().position(|one| one.id == at.id);
                    let from = place(run.messages.first()?)?;
                    let to = place(run.messages.last()?)? + 1;
                    Some(AnotherLook {
                        run: run.id.clone(),
                        from,
                        to,
                    })
                })
                .collect();
            all.sort_by_key(|one| one.from);
            all
        })
    }

    /// Asks about a round of [`Keeper::worth_another_look`], as if nobody had read it.
    /// `run` is the id of the new one.
    pub fn ask_again(
        &mut self,
        run: String,
        old: &str,
        pieces: &[PieceRef],
        tokens: usize,
    ) -> Option<Asked> {
        let mut looks = self.worth_another_look(None).into_iter();
        let AnotherLook { from, to, .. } = looks.find(|one| one.run == old)?;
        // Else its own memories would stand in the request as known, and the answer
        // would leave them out.
        self.book.set_retired(old, true);
        let asked = self.ask(run, from..to, pieces, tokens, 0);
        self.book.set_retired(old, false);
        asked
    }

    /// See [`Keeper::worth_another_look`].
    pub fn looked(&mut self, run: &str, by: &str) -> Touched {
        self.book.looked(run, by)
    }

    /// The memories for the next prompt, most important first.
    pub fn choose(&self, wanted: &Remembering, tokens: usize) -> Vec<Chosen> {
        let viewer = wanted.reader.viewer();
        let left_out: Vec<&str> = wanted.left_out.iter().map(String::as_str).collect();
        let moment = Moment {
            pieces: &told_apart(&wanted.pieces),
            stage: &wanted.stage,
            recent: &newest(&self.chat, viewer, &left_out),
            history_from: Some(wanted.history_from),
        };
        let branch = Branch::new(&self.refs);
        let view = self.book.view_of_group(&branch, &left_out);
        view.choose(viewer, &moment, room(tokens))
    }

    /// See [`View::recall`].
    pub fn recall(&self, wanted: &Remembering, alike: &[Likeness], tokens: usize) -> Vec<Passage> {
        let left_out: Vec<&str> = wanted.left_out.iter().map(String::as_str).collect();
        let branch = Branch::new(&self.refs);
        let view = self.book.view_of_group(&branch, &left_out);
        let viewer = wanted.reader.viewer();
        let limits = room(tokens);
        view.recall(&self.chat, viewer, wanted.history_from, alike, limits)
    }

    /// What [`Self::recall`] looks for, for a search by meaning. `left_out` as in
    /// [`Remembering`].
    pub fn asks(&self, reader: &MemoryReader, left_out: &[String]) -> Vec<String> {
        let left_out: Vec<&str> = left_out.iter().map(String::as_str).collect();
        let branch = Branch::new(&self.refs);
        let view = self.book.view_of_group(&branch, &left_out);
        view.asks(&self.chat, reader.viewer())
    }

    /// Every message and summary that can be compared by meaning, of every group.
    /// Not for a prompt: it says nothing about who may read them.
    pub fn comparable(&self) -> Vec<Comparable> {
        self.look(|view| view.comparable(&self.chat))
    }

    /// Everything remembered on this branch, for the screen.
    pub fn shown(&self) -> Vec<ShownMemory> {
        self.look(|view| {
            let condensed = view.hidden(Viewer::Narrator, true);
            let is_summary = |version: &&Version| version.kind == Kind::Summary;
            let versions = view.memories.iter().flat_map(|memory| &memory.versions);
            let readers: BTreeSet<&String> = versions
                .filter(is_summary)
                .filter_map(|version| match &version.wording.known_by {
                    Knowers::Only(ids) => Some(ids),
                    Knowers::Everyone => None,
                })
                .flatten()
                .collect();
            let replaced: Vec<_> = readers
                .into_iter()
                .map(|who| (who, view.hidden(Viewer::Character(who), false)))
                .collect();
            let untold = |memory: &str| {
                let untold = replaced
                    .iter()
                    .filter(|(_, hidden)| hidden.contains(memory));
                untold.map(|(who, _)| (*who).clone()).collect()
            };
            let held = |memory: &str| {
                let whole = view.runs.iter().filter(|(_, whole)| *whole);
                let runs = whole.filter_map(|(id, _)| self.book.run(id));
                runs.flat_map(|run| run.held.iter().map(move |change| (run, change)))
                    .filter(|(_, change)| change.memory == memory)
                    .map(|(run, change)| HeldChange {
                        run: run.id.clone(),
                        kind: change.kind,
                        wording: change.wording.clone(),
                    })
                    .collect()
            };
            let memories = view.memories.iter();
            memories
                .map(|memory| ShownMemory {
                    id: memory.id.to_owned(),
                    pinned: memory.pinned,
                    locked: memory.locked,
                    unreadable: memory.unreadable,
                    condensed: condensed.contains(memory.id) && !view.is_side(memory.id),
                    side: view.is_side(memory.id),
                    lasting: memory.lasting,
                    untold: untold(memory.id),
                    versions: memory.versions.iter().map(show).collect(),
                    held: held(memory.id),
                })
                .collect()
        })
    }

    /// What somebody knows by heart, in the wording that they know, for the map
    /// of the story. Summaries tell of too much at once, so they are not among it.
    pub fn known_to(&self, who: &str) -> Vec<MapMemory> {
        self.look(|view| {
            let known = view.memories.iter().filter_map(|memory| {
                let version = memory.known_to(who)?;
                (version.kind != Kind::Summary).then(|| MapMemory {
                    id: memory.id.to_owned(),
                    text: version.wording.text.clone(),
                    messages: version.sources().map(str::to_owned).collect(),
                })
            });
            known.collect()
        })
    }

    pub fn act(&mut self, action: Action, mut new_id: impl FnMut() -> String) -> Touched {
        let book = &mut self.book;
        match action {
            Action::Write { kind, wording } => book.write(new_id(), kind, wording),
            Action::Edit {
                memory,
                run,
                wording,
            } => book.edit(&memory, run.as_deref(), wording),
            Action::DropEdit { memory, run } => book.drop_edit(&memory, &run),
            Action::Pin { memory, pinned } => book.pin(&memory, pinned),
            Action::Lock { memory, locked } => book.lock(&memory, locked),
            Action::Delete { memory } => book.delete(&memory),
            Action::Undo {
                memory,
                run,
                undone,
            } => book.undo(&memory, &run, undone),
            Action::UndoRun { run, undone } => book.undo_run(&run, undone),
            Action::ReadAgain { run } => book.read_again(&run),
            Action::AcceptHeld { memory, run } => book.accept_held(&run, &memory),
            Action::DismissHeld { memory, run } => book.dismiss_held(&run, &memory),
            Action::Tell {
                memory,
                run,
                who,
                knows,
            } => book.tell(&memory, &run, &who, knows),
            Action::SetKnows {
                memory,
                run,
                who,
                knows,
            } => book.set_knows(&memory, run.as_deref(), &who, knows),
            Action::Unheard { who, messages } => {
                let own = self.chat.iter();
                let own = own.filter(|one| one.speaker.as_deref() == Some(who.as_str()));
                let mut unheard: HashSet<&str> = messages.iter().map(String::as_str).collect();
                for message in own {
                    unheard.remove(message.at.id.as_str());
                }
                for pending in &mut self.waiting {
                    pending.unheard(&who, &unheard);
                }
                book.unheard(&who, &unheard)
            }
            Action::Event {
                at,
                event,
                outcome,
                memory,
                lasting,
                among,
            } => {
                let Some(message) = self.chat.get(at) else {
                    return Touched::default();
                };
                let mut present: Vec<String> = message.witnesses().collect();
                if let Some(among) = among {
                    present.retain(|who| among.contains(who));
                }
                let fact = Fact::of_event(event, &outcome, &present, memory, lasting);
                // All of it was the author's own note.
                if fact.wording.text.is_empty() {
                    return Touched::default();
                }
                book.add_outcome(new_id(), message.at.clone(), vec![fact], new_id)
            }
        }
    }
}

fn show(version: &Version) -> ShownVersion {
    ShownVersion {
        run: version.run.map(str::to_owned),
        written: version.written,
        kind: version.kind,
        wording: version.wording.clone().into_owned(),
        messages: version.sources().map(str::to_owned).collect(),
        stamps: version.stamps.to_vec(),
        claimed: version.claimed().map(str::to_owned).collect(),
        edited: version.edited,
        undone: version.undone,
        adds: version.apart,
        doubtful: version.doubtful,
        withheld: version.withheld,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn message(id: &str, speaker: &str, text: &str, present: &[&str]) -> Message {
        let message = json!({"id": id, "speaker": speaker, "text": text, "present": present});
        serde_json::from_value(message).unwrap()
    }

    fn pieces() -> Vec<PieceRef> {
        let piece = |id, name| json!({"id": id, "name": name});
        let pieces = json!([piece("mara", "Mara"), piece("ilse", "Ilse")]);
        serde_json::from_value(pieces).unwrap()
    }

    /// Ten messages with Mara alone, with one round read.
    fn keeper() -> Keeper {
        let mut keeper = Keeper::default();
        let chat =
            (0..10).map(|n| message(&format!("a{n}"), "mara", "The key is lost.", &["mara"]));
        assert!(keeper.set_chat(0, chat.collect(), Vec::new()));
        let answer = json!({"scenes": [{"text": "Mara looked for the key."}], "memories": [
            {"kind": "item", "title": "Key", "text": "It is lost.", "known_by": ["Mara", "Ilse"],
             "messages": [2]},
        ]});
        let asked = keeper.ask("r1".into(), 0..10, &pieces(), 8_000, 0).unwrap();
        assert!(asked.request.send && asked.covers == 10);
        let outcome = keeper.answer("r1", &answer.to_string(), &pieces(), ids("r1"));
        assert_eq!(outcome.unwrap().claimed, 1);
        keeper
    }

    fn ids(prefix: &str) -> impl FnMut() -> String {
        let mut n = 0;
        move || {
            n += 1;
            format!("{prefix}-{n}")
        }
    }

    fn act(keeper: &mut Keeper, action: Value) -> Touched {
        keeper.act(serde_json::from_value(action).unwrap(), ids("new"))
    }

    fn told(keeper: &Keeper, reader: MemoryReader) -> Vec<String> {
        let wanted = Remembering {
            reader,
            pieces: pieces(),
            stage: vec!["mara".into(), "ilse".into()],
            history_from: 10,
            left_out: Vec::new(),
        };
        let chosen = keeper.choose(&wanted, 2_000);
        chosen.into_iter().map(|chosen| chosen.text).collect()
    }

    fn key(keeper: &Keeper) -> ShownMemory {
        let mut shown = keeper.shown().into_iter();
        shown.find(|memory| memory.id == "r1-2").unwrap()
    }

    #[test]
    fn a_round_from_the_messages_to_the_screen() {
        let mut keeper = keeper();
        // A request is answered once.
        keeper.set_chat(
            10,
            vec![message("b", "ilse", "Where is the key?", &["ilse"])],
            Vec::new(),
        );
        let again = keeper.answer("r1", "{}", &pieces(), ids("x"));
        assert_eq!(again, Err(AnswerError::AlreadyRead));

        let shown = key(&keeper);
        let version = &shown.versions[0];
        assert_eq!(version.messages, ["a1"]);
        assert_eq!(version.claimed, ["ilse"]);
        let ilse = || MemoryReader::Character("ilse".into());
        assert!(told(&keeper, ilse()).is_empty());
        let tell =
            json!({"type": "tell", "memory": "r1-2", "run": "r1", "who": "ilse", "knows": true});
        assert_eq!(act(&mut keeper, tell).saved, ["r1"]);
        assert_eq!(told(&keeper, ilse()), ["Key: It is lost."]);

        // Another device sees the same once it has the record.
        let record = serde_json::to_string(&keeper.record("r1").unwrap()).unwrap();
        let mut other = Keeper::default();
        other.set_chat(0, keeper.chat.clone(), Vec::new());
        other.put(serde_json::from_str(&record).unwrap());
        other.put(serde_json::from_str(&record).unwrap());
        assert!(other.shown() == keeper.shown());
        other.take_out("r1");
        assert!(other.shown().is_empty());
    }

    #[test]
    fn a_change_to_a_locked_memory_waits_on_the_screen() {
        let mut keeper = keeper();
        act(
            &mut keeper,
            json!({"type": "lock", "memory": "r1-2", "locked": true}),
        );
        assert!(!keeper.set_chat(11, Vec::new(), Vec::new()));
        let more = (10..14).map(|n| {
            message(
                &format!("a{n}"),
                "mara",
                &"Found it. ".repeat(30),
                &["mara"],
            )
        });
        assert!(keeper.set_chat(10, more.collect(), Vec::new()));
        let settings = Settings {
            every: 4,
            leave: 0,
            ..Settings::default()
        };
        let due = keeper.due(&settings, 0).unwrap();
        assert_eq!(due, 10..14);
        assert!(keeper.ask("r2".into(), due, &pieces(), 8_000, 0).is_some());
        let answer = json!({"scenes": [{"text": "She found it."}], "memories": [
            {"title": "Key", "text": "It is found."}]});
        keeper
            .answer("r2", &answer.to_string(), &pieces(), ids("r2"))
            .unwrap();
        let shown = key(&keeper);
        assert_eq!((shown.versions.len(), shown.held.len()), (1, 1));
        assert_eq!(shown.held[0].wording.text, "It is found.");
        act(
            &mut keeper,
            json!({"type": "accept_held", "memory": "r1-2", "run": "r2"}),
        );
        let shown = key(&keeper);
        assert_eq!((shown.versions.len(), shown.held.len()), (2, 0));
        // Rewound, it is lost again.
        keeper.set_chat(12, Vec::new(), Vec::new());
        assert_eq!(key(&keeper).versions.len(), 1);
    }

    #[test]
    fn the_app_can_go_past_messages_that_are_refused() {
        let mut keeper = Keeper::default();
        let chat = (0..8).map(|n| message(&format!("a{n}"), "mara", "Hello.", &["mara"]));
        keeper.set_chat(0, chat.collect(), Vec::new());
        for tries in 0..3 {
            assert!(keeper.skip("r1", "small").saved.is_empty());
            keeper.ask("r1".into(), 0..8, &pieces(), 8_000, tries);
            let refused = keeper.answer("r1", "I can't.", &pieces(), ids("x"));
            assert_eq!(refused, Err(AnswerError::NotUsable));
        }
        assert!(keeper.ask("r1".into(), 0..8, &pieces(), 8_000, 3).is_none());
        assert_eq!(keeper.skip("r1", "small").saved, ["r1"]);
        assert_eq!(keeper.skipped()[0].messages, ["a0", "a1"]);
        // Another model gets a try, and each only one.
        let looks = |keeper: &Keeper, by| keeper.worth_another_look(by).len();
        assert_eq!(looks(&keeper, Some("small")), 0);
        assert_eq!(looks(&keeper, Some("large")), 1);
        assert_eq!(keeper.looked("r1", "large").saved, ["r1"]);
        assert_eq!(looks(&keeper, Some("large")), 0);
        // Whoever asks for it themselves gets it all the same.
        let again = keeper.worth_another_look(None).remove(0);
        assert_eq!((again.from, again.to), (0, 2));
        let asked = keeper.ask_again("r2".into(), &again.run, &pieces(), 8_000);
        assert_eq!(asked.unwrap().covers, 2);
        act(&mut keeper, json!({"type": "read_again", "run": "r1"}));
        assert!(keeper.skipped().is_empty());
    }

    #[test]
    fn a_round_in_doubt_is_read_once_more_only_for_the_user() {
        let mut keeper = Keeper::default();
        let chat = |revision| {
            let chat = (0..12).map(|n| message(&format!("a{n}"), "mara", "The key.", &["mara"]));
            let mut chat: Vec<Message> = chat.collect();
            chat[1].at.revision = revision;
            chat
        };
        keeper.set_chat(0, chat(0), Vec::new());
        let says = |text: &str| {
            json!({"scenes": [{"text": "They talked."}],
                "memories": [{"title": "Key", "text": text, "about": ["Key"], "kind": "item"}]})
            .to_string()
        };
        let read = |keeper: &mut Keeper, run: &str, from: usize, text: &str| {
            keeper
                .ask(run.into(), from..from + 6, &pieces(), 8_000, 0)
                .unwrap();
            keeper
                .answer(run, &says(text), &pieces(), ids(run))
                .unwrap();
        };
        read(&mut keeper, "r1", 0, "It is in the well.");
        read(&mut keeper, "r2", 6, "Mara has it.");
        assert!(keeper.worth_another_look(None).is_empty());
        keeper.set_chat(0, chat(1), Vec::new());
        read(&mut keeper, "r3", 0, "It is in the mill.");
        assert!(keeper.worth_another_look(Some("large")).is_empty());
        let looks = keeper.worth_another_look(None);
        assert_eq!(looks.len(), 1);
        assert_eq!((looks[0].run.as_str(), looks[0].from), ("r2", 6));
        // What it said itself is not in the request, or the answer would leave it out.
        let asked = keeper
            .ask_again("r4".into(), "r2", &pieces(), 8_000)
            .unwrap();
        assert!(asked.request.user.contains("in the mill"));
        assert!(!asked.request.user.contains("Mara has it"));
        keeper
            .answer("r4", &says("Mara has it."), &pieces(), ids("r4"))
            .unwrap();
        act(&mut keeper, json!({"type": "read_again", "run": "r2"}));
        assert!(keeper.worth_another_look(None).is_empty());
    }

    #[test]
    fn an_event_is_remembered_by_those_at_its_message() {
        let mut keeper = keeper();
        let id = Uuid::nil();
        let event = |at: usize| {
            json!({"type": "event", "at": at, "event": id,
                "outcome": {"id": id, "point": "The dam breaks."}})
        };
        assert_eq!(act(&mut keeper, event(10)), Touched::default());
        assert_eq!(act(&mut keeper, event(9)).saved, ["new-1"]);
        let line = "The dam breaks.".to_owned();
        assert!(told(&keeper, MemoryReader::Character("mara".into())).contains(&line));
        assert!(!told(&keeper, MemoryReader::Character("ilse".into())).contains(&line));
    }

    #[test]
    fn only_messages_a_character_may_read_decide_what_they_are_told() {
        let mut keeper = keeper();
        let tell =
            json!({"type": "tell", "memory": "r1-2", "run": "r1", "who": "ilse", "knows": true});
        act(&mut keeper, tell);
        let texts = |keeper: &Keeper| newest(&keeper.chat, Viewer::Character("ilse"), &[]);
        assert_eq!(texts(&keeper), "");
        let mut aside = message("b0", "ilse", "Aside.", &["ilse"]);
        aside.out_of_character = true;
        keeper.set_chat(
            10,
            vec![message("b1", "ilse", "Hello.", &["ilse"]), aside],
            Vec::new(),
        );
        assert_eq!(texts(&keeper), "Hello.");
    }

    #[test]
    fn the_screen_can_tell_which_summaries_someone_is_told() {
        let mut keeper = Keeper::default();
        for n in 0..40 {
            // Ilse is there for every other scene.
            let present: &[&str] = if n % 2 == 0 {
                &["mara", "ilse"]
            } else {
                &["mara"]
            };
            let chat = (0..2).map(|m| message(&format!("a{n}-{m}"), "mara", "Hello.", present));
            assert!(keeper.set_chat(2 * n, chat.collect(), Vec::new()));
            let run = format!("r{n:02}");
            let (from, answer) = (2 * n, json!({"scenes": [{"text": format!("Scene {n}.")}]}));
            keeper.ask(run.clone(), from..from + 2, &pieces(), 8_000, 0);
            let answer = answer.to_string();
            keeper.answer(&run, &answer, &pieces(), ids(&run)).unwrap();
        }
        // Three of the whole story leave too little for a fourth. Then it is her turn.
        for run in ["one", "two", "three", "hers"] {
            let stage = ["ilse".to_owned()];
            keeper
                .ask_to_condense(run.into(), &stage, &[], 20, 8_000)
                .unwrap();
            let answer = json!({"scenes": [{"text": format!("From {run}.")}]}).to_string();
            keeper.answer(run, &answer, &pieces(), ids(run)).unwrap();
        }
        for who in ["mara", "ilse"] {
            let shown = keeper.shown();
            let texts = shown.iter().filter_map(|memory| {
                let wording = &memory.versions[0].wording;
                let is_told =
                    wording.known_by.include(who) && !memory.untold.iter().any(|w| w == who);
                is_told.then_some(wording.text.as_str())
            });
            let texts: Vec<&str> = texts.collect();
            let wanted = Remembering {
                reader: MemoryReader::Character(who.into()),
                pieces: pieces(),
                stage: Vec::new(),
                history_from: 80,
                left_out: Vec::new(),
            };
            let told: Vec<_> = keeper.choose(&wanted, 2_000);
            let told: Vec<String> = told.into_iter().map(|told| told.text).collect();
            assert!(
                texts
                    .iter()
                    .all(|text| told.iter().any(|line| line.contains(text))),
                "{told:?}"
            );
            assert_eq!(texts.len(), told.len(), "{told:?}");
        }
        assert!(keeper.shown().iter().any(|memory| memory.side));
    }

    #[test]
    fn debug_output_holds_nothing_private() {
        let keeper = keeper();
        let shown = format!("{keeper:?} {:?}", keeper.shown());
        assert!(!shown.contains("lost") && !shown.contains("Key"), "{shown}");
    }

    #[test]
    fn the_map_gets_only_what_somebody_knows() {
        let mut keeper = keeper();
        let texts = |keeper: &Keeper, who: &str| -> Vec<String> {
            let known = keeper.known_to(who).into_iter();
            known.map(|memory| memory.text).collect()
        };
        assert_eq!(texts(&keeper, "mara"), ["It is lost."]);
        // The AI says that she knows, and the user has not agreed.
        assert!(texts(&keeper, "ilse").is_empty());
        assert_eq!(keeper.known_to("mara")[0].messages, ["a1"]);
        act(&mut keeper, json!({"type": "delete", "memory": "r1-2"}));
        assert!(texts(&keeper, "mara").is_empty());
    }
}
