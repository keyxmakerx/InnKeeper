//! Lorebooks, to and from the format of other programs.

use std::collections::HashMap;

use inn_protocol::{
    AlsoRule, Book, BuiltInKind, Importance, KindRef, Piece, Private, PromptPlace, Reader,
    STORY_LIMITS, Section, Triggers, Usage,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use ts_rs::TS;
use uuid::Uuid;

use super::kept::{Carried, EXTENSION, Field, Kept, same, take_text, to_map};
use super::renew_ids;
use super::share::hidden_ties;
use super::ties::going_along;
use crate::{Entry, Lorebook, decorators, lenient};

#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ImportedBook {
    pub book: Book,
    pub pieces: Vec<Piece>,
}

crate::private_debug!(ImportedBook);

/// What [`Book::kept`] holds.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct KeptBook {
    source: Map<String, Value>,
    /// The name it got here, because the file had none.
    named: Option<String>,
}

/// What a lorebook file has no field for.
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct CarriedBook {
    tags: Vec<Private<String>>,
    creator: Private<String>,
}

/// Turns each entry into a piece. `name` is used if the lorebook has none.
///
/// `reader` is who may read them: everyone for a lorebook of its own, or
/// "this character" for one that came inside a card. Call `check` on the
/// results before saving, because a file can be larger than a record may be.
pub fn book_from_lorebook(
    lorebook: &Lorebook,
    name: &str,
    reader: Reader,
    split_headings: bool,
    new_id: &mut dyn FnMut() -> Uuid,
) -> ImportedBook {
    let mut imported = read_book(lorebook, name, reader, split_headings, new_id);
    renew_ids(&mut imported.pieces, new_id);
    imported
}

/// Leaves the ids as they are in the file.
pub(super) fn read_book(
    lorebook: &Lorebook,
    name: &str,
    reader: Reader,
    split_headings: bool,
    new_id: &mut dyn FnMut() -> Uuid,
) -> ImportedBook {
    let mut source = lorebook.clone();
    source.entries.clear();
    let carried: CarriedBook = source
        .extensions
        .remove(EXTENSION)
        .and_then(|carried| serde_json::from_value(carried).ok())
        .unwrap_or_default();
    let named = book_name(&source).is_none().then(|| name.to_owned());
    let book = Book {
        id: new_id(),
        name: book_name(&source).unwrap_or_else(|| name.to_owned()).into(),
        summary: book_summary(&source).into(),
        picture: None,
        tags: carried.tags,
        creator: carried.creator,
        look_back: source.scan_depth.map(to_look_back),
        kept: to_map(&KeptBook {
            source: to_map(&source),
            named,
        })
        .into(),
        drafted_from_private: false,
        drafted_from_outside: false,
        for_story: false,
        shipped: false,
    };
    let pieces = lorebook
        .entries
        .iter()
        .enumerate()
        .map(|(at, entry)| read_entry(entry, at, reader, split_headings, new_id))
        .collect();
    ImportedBook { book, pieces }
}

#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ExportedBook {
    pub lorebook: Lorebook,
    /// Sections and ties that only InnKeeper will find in the file. The screen says so.
    pub only_here: Vec<Uuid>,
    /// Sections and ties for no AI that are not in the file at all. The screen says this too.
    pub left_out: Vec<Uuid>,
    /// Ties to somebody who is not in the file, which are not in it either.
    pub ties_left_out: Vec<Uuid>,
}

crate::private_debug!(ExportedBook);

/// Sections for the narrator alone go where only InnKeeper looks for them.
///
/// People share these files, so sections marked for no AI stay out, unless the
/// user picked them for `include`. So do ties to somebody who is not in the file.
pub fn book_to_lorebook(
    book: &Book,
    pieces: &[Piece],
    include: &[Uuid],
    new_id: &mut dyn FnMut() -> Uuid,
) -> ExportedBook {
    let mut file = InFile::of(pieces, include);
    let pieces: Vec<Piece> = pieces.iter().map(|piece| file.shareable(piece)).collect();
    let mut fresh = pieces.clone();
    renew_ids(&mut fresh, new_id);
    ExportedBook {
        only_here: pieces.iter().flat_map(only_here).collect(),
        lorebook: write_book(book, &pieces, &fresh, Reader::Everyone),
        left_out: file.left_out,
        ties_left_out: file.ties_left_out,
    }
}

/// What goes into one file.
pub(super) struct InFile<'a> {
    pieces: HashMap<Uuid, &'a Piece>,
    include: &'a [Uuid],
    pub left_out: Vec<Uuid>,
    pub ties_left_out: Vec<Uuid>,
}

impl<'a> InFile<'a> {
    /// `include` are the ids of sections and ties that go along all the same.
    pub fn of(pieces: impl IntoIterator<Item = &'a Piece>, include: &'a [Uuid]) -> Self {
        let pieces = pieces.into_iter().map(|piece| (piece.id, piece));
        Self {
            pieces: pieces.collect(),
            include,
            left_out: Vec::new(),
            ties_left_out: Vec::new(),
        }
    }

    /// The piece without its sections for nobody and its ties to somebody else.
    pub fn shareable(&mut self, piece: &Piece) -> Piece {
        let mut piece = piece.clone();
        let include = self.include;
        let kept = hidden_ties(&piece).filter(|tie| !include.contains(tie));
        self.left_out.extend(kept);
        let (there, others) = (&self.pieces, &mut self.ties_left_out);
        piece.ties = going_along(&piece, there, include, include, others);
        piece.sections.retain(|section| {
            let stays = section.reader != Reader::Nobody || self.include.contains(&section.id);
            if !stays {
                self.left_out.push(section.id);
            }
            stays
        });
        piece
    }
}

/// `fresh` are the same pieces with ids that may leave the user's records.
/// `reader` is who may read an entry of this file that does not say so itself.
/// Every entry that differs from that has to say it.
pub(super) fn write_book(
    book: &Book,
    pieces: &[Piece],
    fresh: &[Piece],
    reader: Reader,
) -> Lorebook {
    let kept: KeptBook =
        serde_json::from_value(Value::Object(book.kept.expose().clone())).unwrap_or_default();
    let mut lorebook: Lorebook =
        serde_json::from_value(Value::Object(kept.source)).unwrap_or_default();
    let name = book.name.expose();
    if book_name(&lorebook).or(kept.named).as_ref() != Some(name) {
        lorebook.name = Some(name.clone());
    }
    if book_summary(&lorebook) != *book.summary.expose() {
        lorebook.description = Some(book.summary.expose().clone());
    }
    if lorebook.scan_depth.map(to_look_back) != book.look_back {
        lorebook.scan_depth = book.look_back.map(f64::from);
    }
    if !book.tags.is_empty() || !book.creator.expose().is_empty() {
        let carried = CarriedBook {
            tags: book.tags.clone(),
            creator: book.creator.clone(),
        };
        lorebook
            .extensions
            .insert(EXTENSION.to_owned(), json!(carried));
    }

    let mut entries: Vec<(usize, Entry)> = pieces
        .iter()
        .zip(fresh)
        .map(|(piece, fresh)| {
            let at = Kept::of(piece).at.unwrap_or(usize::MAX);
            let mut entry = entry_from_piece(piece);
            let says_all = [true, false]
                .into_iter()
                .any(|split| same(piece, &read_entry(&entry, 0, reader, split, &mut Uuid::nil)));
            if !says_all {
                let carried = json!(Carried::new(fresh));
                entry.extensions.insert(EXTENSION.to_owned(), carried);
            }
            (at, entry)
        })
        .collect();
    // New pieces go to the end, in the order given.
    entries.sort_by_key(|(at, _)| *at);
    lorebook.entries = entries.into_iter().map(|(_, entry)| entry).collect();
    lorebook
}

fn book_name(source: &Lorebook) -> Option<String> {
    let name = source.name.clone()?;
    (!name.trim().is_empty()).then(|| shortened(&name, STORY_LIMITS.name))
}

/// A long description is cut short here and kept whole in the source.
fn book_summary(source: &Lorebook) -> String {
    let description = source.description.as_deref().unwrap_or_default();
    shortened(description, STORY_LIMITS.summary)
}

fn shortened(text: &str, most: u32) -> String {
    text.chars().take(most as usize).collect()
}

/// As near as a piece allows. The source keeps the real number.
fn to_u32(number: f64, most: u32) -> u32 {
    (number.round() as u32).min(most)
}

fn to_look_back(number: f64) -> u32 {
    to_u32(number, STORY_LIMITS.look_back)
}

/// Sections that no other program is given.
pub(super) fn only_here(piece: &Piece) -> Vec<Uuid> {
    piece
        .sections
        .iter()
        .filter(|section| !for_others(section))
        .map(|section| section.id)
        .chain(piece.ties.iter().map(|tie| tie.id))
        .collect()
}

/// Other programs show an AI everything they have.
pub(super) fn for_others(section: &Section) -> bool {
    matches!(section.reader, Reader::Everyone | Reader::Character)
}

fn read_entry(
    entry: &Entry,
    at: usize,
    reader: Reader,
    split_headings: bool,
    new_id: &mut dyn FnMut() -> Uuid,
) -> Piece {
    let mut source = entry.clone();
    let says_more = source.extensions.contains_key(EXTENSION);
    let carried = Carried::take(&mut source.extensions);
    let original = source.clone();
    // If the text was changed since, nobody can tell which part of it was the
    // secret one. The same goes for what is carried but cannot be read.
    let holds_secrets = carried.as_ref().map_or(says_more, |carried| {
        let mut sections = carried.piece.sections.iter();
        sections.any(|section| section.reader == Reader::Character)
    });
    let reader = if holds_secrets {
        Reader::Character
    } else {
        reader
    };

    let (lines, text) = decorators::split(&entry.content);
    let mut kept = Kept {
        at: Some(at),
        ..Kept::default()
    };
    if !lines.is_empty() {
        kept.decorators = entry.content[..entry.content.len() - text.len()].to_owned();
        source.content = text.to_owned();
    }
    let sections = kept.read(
        Field::Description,
        "Description",
        text,
        (reader, None),
        split_headings,
        new_id,
    );
    take_text(&mut source.content);
    kept.source = to_map(&source);

    let mut piece = Piece {
        id: new_id(),
        kind: KindRef::BuiltIn(BuiltInKind::Other),
        name: entry_name(&source).into(),
        summary: Private::default(),
        picture: None,
        accent: None,
        tags: Vec::new(),
        creator: Private::default(),
        age: None,
        nicknames: Vec::new(),
        sections,
        importance: Importance::default(),
        usage: entry_usage(&source),
        place: entry_place(&source),
        links: Vec::new(),
        ties: Vec::new(),
        spoiler: false,
        voice: None,
        plan: None,
        limits: Vec::new(),
        wishes: Vec::new(),
        kept: Private::default(),
        drafted_from_private: false,
        drafted_from_outside: false,
        for_story: false,
        shipped: false,
        left_empty: Vec::new(),
        made: None,
    };
    kept.store(&mut piece);
    let Some(carried) = carried else {
        return piece;
    };
    let restored = carried.restore(&kept);
    if entry_from_piece(&restored) == original {
        return restored;
    }
    // Another program changed the entry since. What it can change comes from
    // there, and the rest from what was carried.
    adopt(&mut piece, carried.piece);
    piece
}

/// Fills in what another program neither shows nor changes.
pub(super) fn adopt(piece: &mut Piece, carried: Piece) {
    piece.id = carried.id;
    piece.kind = carried.kind;
    piece.summary = carried.summary;
    piece.accent = carried.accent;
    piece.age = carried.age;
    piece.nicknames = carried.nicknames;
    piece.importance = carried.importance;
    piece.links = carried.links;
    piece.ties = carried.ties;
    piece.spoiler = carried.spoiler;
    piece.plan = carried.plan;
    piece.sections.extend(
        carried
            .sections
            .into_iter()
            .filter(|section| !for_others(section)),
    );
}

/// The entry another program would need for this piece. Its text holds only the
/// sections for everyone and for "this character".
pub fn entry_from_piece(piece: &Piece) -> Entry {
    let kept = Kept::of(piece);
    let mut entry: Entry = kept.source();
    let sections: Vec<&Section> = piece.sections.iter().filter(|s| for_others(s)).collect();
    entry.content = kept.write(Field::Description, &sections, &entry.content);

    let name = piece.name.expose();
    if entry_name(&entry) != *name {
        entry.comment = Some(name.clone());
        if entry.name.is_some() {
            entry.name = Some(name.clone());
        }
    }
    let changed = write_usage(&mut entry, &piece.usage) | write_place(&mut entry, piece.place);
    // Decorators overrule the settings, so they would undo the change.
    if !changed {
        entry.content.insert_str(0, &kept.decorators);
    }
    entry
}

fn entry_name(entry: &Entry) -> String {
    let named = [&entry.comment, &entry.name].into_iter().flatten();
    let name = named
        .chain(entry.keys.first())
        .find(|name| !name.trim().is_empty());
    name.map_or_else(
        || "Entry".to_owned(),
        |name| shortened(name, STORY_LIMITS.name),
    )
}

fn number(entry: &Entry, name: &str) -> Option<f64> {
    entry.extensions.get(name).and_then(lenient::as_number)
}

fn flag(entry: &Entry, name: &str) -> Option<bool> {
    entry.extensions.get(name).and_then(lenient::as_bool)
}

const ALSO_RULES: [AlsoRule; 4] = [
    AlsoRule::Any,
    AlsoRule::NotAll,
    AlsoRule::None,
    AlsoRule::All,
];

fn entry_usage(entry: &Entry) -> Usage {
    let private = |words: &[String]| words.iter().cloned().map(Private::new).collect();
    let rule = number(entry, "selectiveLogic").map(|n| n as usize);
    let chance = match flag(entry, "useProbability") {
        Some(false) => 100.0,
        _ => number(entry, "probability").unwrap_or(100.0),
    };
    Usage {
        enabled: entry.enabled,
        always: entry.constant,
        words: Triggers {
            any: private(&entry.keys),
            also: if entry.selective {
                private(&entry.secondary_keys)
            } else {
                Vec::new()
            },
            also_rule: rule
                .and_then(|n| ALSO_RULES.get(n).copied())
                .unwrap_or_default(),
            exact_case: entry
                .case_sensitive
                .or(flag(entry, "case_sensitive"))
                .unwrap_or(false),
            whole_words: flag(entry, "match_whole_words").unwrap_or(false),
            // SillyTavern marks every entry this way but reads only words
            // written /like this/ as patterns. Its own setting gives it away.
            patterns: entry.use_regex && rule.is_none(),
            look_back: number(entry, "scan_depth").map(to_look_back),
        },
        when_it_fits: false,
        when_linked: false,
        chance: chance.clamp(0.0, 100.0).round() as u8,
        order: entry
            .insertion_order
            .clamp(i32::MIN.into(), i32::MAX.into()) as i32,
    }
}

/// Writes only what differs from what the entry says already. Says whether
/// anything did.
fn write_usage(entry: &mut Entry, wanted: &Usage) -> bool {
    let now = entry_usage(entry);
    let same_here = Usage {
        when_it_fits: false,
        when_linked: false,
        ..wanted.clone()
    };
    if now == same_here {
        return false;
    }
    let plain = |words: &[Private<String>]| words.iter().map(|w| w.expose().clone()).collect();
    entry.enabled = wanted.enabled;
    entry.constant = wanted.always;
    let (old, new) = (&now.words, &wanted.words);
    if old.any != new.any {
        entry.keys = plain(&new.any);
    }
    if old.also != new.also {
        entry.secondary_keys = plain(&new.also);
        entry.selective = !new.also.is_empty();
    }
    let mut set = |name: &str, value: Value| entry.extensions.insert(name.to_owned(), value);
    if old.also_rule != new.also_rule {
        let index = ALSO_RULES.iter().position(|rule| *rule == new.also_rule);
        set("selectiveLogic", json!(index));
    }
    if old.whole_words != new.whole_words {
        set("match_whole_words", json!(new.whole_words));
    }
    if old.look_back != new.look_back {
        set("scan_depth", json!(new.look_back));
    }
    if now.chance != wanted.chance {
        set("probability", json!(wanted.chance));
        set("useProbability", json!(true));
    }
    if old.exact_case != new.exact_case {
        set("case_sensitive", json!(new.exact_case));
        entry.case_sensitive = Some(new.exact_case);
    }
    if now.order != wanted.order {
        entry.insertion_order = wanted.order.into();
    }
    if new.patterns {
        entry.use_regex = true;
        if entry.extensions.contains_key("selectiveLogic") {
            for key in entry.keys.iter_mut().chain(&mut entry.secondary_keys) {
                if !key.starts_with('/') {
                    *key = format!("/{key}/");
                }
            }
        }
    } else if old.patterns {
        entry.use_regex = false;
    }
    true
}

fn entry_place(entry: &Entry) -> PromptPlace {
    match number(entry, "position").map(|n| n as i64) {
        Some(0) => PromptPlace::BeforeCharacters,
        // 2 and 3 sit beside the author's note, which is among the messages.
        Some(2..=4) => PromptPlace::AmongMessages {
            below: number(entry, "depth").map_or(4, |n| to_u32(n, STORY_LIMITS.messages)),
        },
        None if entry.position.as_deref() == Some("before_char") => PromptPlace::BeforeCharacters,
        _ => PromptPlace::AfterCharacters,
    }
}

fn write_place(entry: &mut Entry, wanted: PromptPlace) -> bool {
    if entry_place(entry) == wanted {
        return false;
    }
    let (position, code) = match wanted {
        PromptPlace::BeforeCharacters | PromptPlace::Instructions | PromptPlace::Scenario => {
            ("before_char", 0)
        }
        PromptPlace::Auto | PromptPlace::AfterCharacters => ("after_char", 1),
        PromptPlace::AmongMessages { .. } | PromptPlace::End => ("after_char", 4),
    };
    let below = match wanted {
        PromptPlace::AmongMessages { below } => below,
        _ => 0,
    };
    entry.position = Some(position.to_owned());
    // Only SillyTavern reads this one. Without need it stays away.
    if code == 4 || entry.extensions.contains_key("position") {
        entry.extensions.insert("position".to_owned(), json!(code));
    }
    if code == 4 {
        entry.extensions.insert("depth".to_owned(), json!(below));
    }
    true
}

#[cfg(test)]
mod tests {
    use inn_protocol::{Outcome, Plan, Reveals, Start};

    use super::super::testing::{counter, id, piece, section};
    use super::*;

    fn world() -> Lorebook {
        Lorebook::from_json(include_bytes!("../../tests/fixtures/world_info.json")).unwrap()
    }

    fn import(lorebook: &Lorebook) -> ImportedBook {
        book_from_lorebook(lorebook, "Harbour", Reader::Everyone, true, &mut counter())
    }

    fn export(imported: &ImportedBook) -> Lorebook {
        let all = &[id(13)];
        book_to_lorebook(&imported.book, &imported.pieces, all, &mut counter()).lorebook
    }

    #[test]
    fn world_info_becomes_pieces() {
        let ImportedBook { book, pieces } = import(&world());
        book.check().unwrap();
        assert_eq!(book.name.expose(), "Harbour");
        let [bell, ferry, weather] = &pieces[..] else {
            panic!("three entries");
        };
        for piece in &pieces {
            piece.check().unwrap();
            assert!(!piece.usage.when_it_fits);
            assert_eq!(piece.sections[0].reader, Reader::Everyone);
        }
        assert_eq!(bell.name.expose(), "Tide bell");
        assert_eq!(bell.usage.words.any.len(), 2);
        assert_eq!(bell.usage.words.also[0].expose(), "harbour");
        assert_eq!(bell.usage.words.also_rule, AlsoRule::None);
        assert!(!bell.usage.words.patterns);
        assert_eq!((bell.usage.order, bell.usage.chance), (50, 100));
        assert_eq!(bell.place, PromptPlace::BeforeCharacters);
        assert!(!ferry.usage.enabled);
        assert!(weather.usage.always);
        assert_eq!(weather.place, PromptPlace::AmongMessages { below: 2 });
    }

    #[test]
    fn an_unchanged_lorebook_comes_back_the_same() {
        assert!(export(&import(&world())) == world());

        let odd = Lorebook::from_json(
            br###"{"name":"  ","description":"d","scan_depth":"5000.0","token_budget":9,"more":[1],
                "extensions":{"a":1},"entries":[
                {"keys":["a","b"],"content":"@@depth 5\n@@role user\n\n## One\nx\n\n## Two\ny",
                 "use_regex":true,"secondary_keys":["c"],"selective":false,"id":7,"priority":3},
                {"keys":[],"content":"  ","name":"N","position":"before_char","case_sensitive":true},
                {"keys":["k"],"content":"@@activate","insertion_order":-4,
                 "extensions":{"probability":"33.4","position":7,"sticky":2,"scan_depth":2}}]}"###,
        )
        .unwrap();
        let imported = import(&odd);
        imported.book.check().unwrap();
        assert_eq!(imported.pieces[0].sections.len(), 2);
        assert!(imported.pieces[0].usage.words.patterns);
        assert_eq!(imported.pieces[2].usage.chance, 33);
        assert!(export(&imported) == odd);
    }

    #[test]
    fn a_change_touches_only_its_own_setting() {
        let mut imported = import(&world());
        let bell = &mut imported.pieces[0];
        bell.usage.words.any.push("ding".to_owned().into());
        let mut expected = world();
        expected.entries[0].keys.push("ding".into());
        assert!(export(&imported) == expected);
    }

    #[test]
    fn a_changed_place_beats_an_old_decorator() {
        let book = br#"{"entries":[{"keys":["a"],"content":"@@depth 5\nText."}]}"#;
        let mut imported = import(&Lorebook::from_json(book).unwrap());
        let before = &export(&imported).entries[0];
        assert_eq!(before.content, "@@depth 5\nText.");
        imported.pieces[0].place = PromptPlace::BeforeCharacters;
        assert_eq!(export(&imported).entries[0].content, "Text.");
    }

    /// Everything a piece can say that other programs have no word for.
    fn rich() -> ImportedBook {
        let mut storm = piece(1, "Storm");
        storm.kind = KindRef::BuiltIn(BuiltInKind::Event);
        storm.summary = "It comes in fast.".to_owned().into();
        storm.importance = Importance::Critical;
        storm.usage.words.any = vec!["storm".to_owned().into()];
        storm.usage.words.patterns = true;
        storm.usage.words.also = vec!["sea".to_owned().into()];
        storm.usage.words.also_rule = AlsoRule::All;
        storm.usage.when_linked = true;
        storm.place = PromptPlace::Instructions;
        storm.plan = Some(Default::default());
        storm.links = vec![id(2)];
        storm.sections = vec![
            section(11, "Signs", "Low cloud.", Reader::Everyone),
            section(12, "Cause", "SECRET", Reader::Narrator),
            section(13, "To do", "SECRET", Reader::Nobody),
        ];
        let mut quay = piece(2, "Quay");
        quay.sections = vec![section(21, "Looks", "Wet.", Reader::Everyone)];
        let mut book = import(&Lorebook::default()).book;
        book.tags = vec!["sea".to_owned().into()];
        ImportedBook {
            book,
            pieces: vec![storm, quay],
        }
    }

    #[test]
    fn a_piece_made_here_survives_a_file() {
        let before = rich();
        let ExportedBook {
            lorebook: file,
            only_here,
            left_out,
            ..
        } = book_to_lorebook(&before.book, &before.pieces, &[id(13)], &mut counter());
        assert_eq!(only_here, [id(12), id(13)]);
        assert!(left_out.is_empty());
        assert_eq!(file.entries[0].content, "## Signs\nLow cloud.");
        let json = file.to_json();
        let text = String::from_utf8(json.clone()).unwrap();
        for private in before.pieces.iter().map(|piece| piece.id) {
            assert!(!text.contains(&private.to_string()), "private id in a file");
        }

        let after = import(&Lorebook::from_json(&json).unwrap());
        assert_eq!(after.book.tags, before.book.tags);
        let [storm, quay] = &after.pieces[..] else {
            panic!("two pieces");
        };
        assert_eq!(storm.links, [quay.id]);
        let unlinked = |piece: &Piece| Piece {
            links: Vec::new(),
            ..piece.clone()
        };
        assert!(same(&unlinked(storm), &unlinked(&before.pieces[0])));
        assert!(same(quay, &before.pieces[1]));
    }

    #[test]
    fn what_no_ai_may_read_stays_out_unless_picked() {
        let mut before = rich();
        before.pieces[0].sections[2].text = "PRIVATE".to_owned().into();
        let exported = book_to_lorebook(&before.book, &before.pieces, &[], &mut counter());
        assert_eq!(exported.only_here, [id(12)]);
        assert_eq!(exported.left_out, [id(13)]);
        let text = String::from_utf8(exported.lorebook.to_json()).unwrap();
        assert!(!text.contains("PRIVATE") && !text.contains("To do"));
    }

    #[test]
    fn an_edit_in_another_program_wins_and_keeps_our_own_sections() {
        let before = rich();
        let mut file = export(&before);
        file.entries[0].content = "Low cloud and gulls.".into();
        let after = import(&file);
        let storm = &after.pieces[0];
        let texts: Vec<&str> = storm
            .sections
            .iter()
            .map(|s| s.text.expose().as_str())
            .collect();
        assert_eq!(texts, ["Low cloud and gulls.", "SECRET", "SECRET"]);
        assert_eq!(storm.sections[1].reader, Reader::Narrator);
        assert_eq!(storm.importance, Importance::Critical);
        assert_eq!(storm.links, [after.pieces[1].id]);
    }

    #[test]
    fn a_characters_secrets_stay_its_own_in_a_lorebook_file() {
        // As a lorebook inside a card starts out.
        let mine = book_from_lorebook(&world(), "", Reader::Character, true, &mut counter());
        let mut file = export(&mine);
        let readers = |file: &Lorebook| -> Vec<Reader> {
            let pieces = import(file).pieces;
            let sections = pieces.iter().flat_map(|piece| &piece.sections);
            sections.map(|section| section.reader).collect()
        };
        assert_eq!(readers(&file), [Reader::Character; 3]);

        file.entries[0].content = "Changed elsewhere.".into();
        let damaged = json!({ "piece": 4 });
        file.entries[1]
            .extensions
            .insert(EXTENSION.to_owned(), damaged);
        assert_eq!(readers(&file), [Reader::Character; 3]);
    }

    #[test]
    fn a_file_never_names_a_kind_the_user_made() {
        let mut before = rich();
        before.pieces[0].kind = KindRef::Own(id(77));
        let file = export(&before);
        let text = String::from_utf8(file.to_json()).unwrap();
        assert!(!text.contains(&id(77).to_string()));
        let kind = import(&file).pieces[0].kind;
        assert_eq!(kind, KindRef::BuiltIn(BuiltInKind::Other));
    }

    #[test]
    fn what_comes_some_time_counts_from_the_beginning_in_a_file() {
        let sometime = |since| Start::Sometime {
            since,
            from: 10,
            until: 25,
        };
        let mut before = rich();
        before.pieces[0].plan = Some(Plan {
            starts: vec![sometime(712)],
            ..Plan::default()
        });
        let file = export(&before);
        let text = String::from_utf8(file.to_json()).unwrap();
        assert!(!text.contains("712"));
        let read = |file| import(file).pieces[0].plan.as_ref().unwrap().starts.clone();
        assert_eq!(read(&file), [sometime(0)]);
        // A file that somebody else wrote.
        let theirs = text.replace("\"since\": 0", "\"since\": 712");
        let theirs = theirs.replace("\"since\":0", "\"since\":712");
        assert_ne!(theirs, text);
        let theirs = crate::Lorebook::from_json(theirs.as_bytes()).unwrap();
        assert_eq!(read(&theirs), [sometime(0)]);
    }

    #[test]
    fn a_file_brings_out_no_secret_of_anybody() {
        let mut before = rich();
        before.pieces[0].plan = Some(Plan {
            reveals: Some(Reveals {
                piece: id(3),
                section: id(31),
            }),
            ..Plan::default()
        });
        let file = export(&before);
        let text = String::from_utf8(file.to_json()).unwrap();
        assert!(!text.contains("reveals"));
        // A file that somebody else wrote, with the ids of the user's own.
        let secret = json!({"piece": id(3), "section": id(31)});
        let theirs = text.replace("\"again\"", &format!("\"reveals\": {secret}, \"again\""));
        assert_ne!(theirs, text);
        let theirs = crate::Lorebook::from_json(theirs.as_bytes()).unwrap();
        let plan = import(&theirs).pieces[0].plan.clone().unwrap();
        assert_eq!(plan.reveals, None);
    }

    #[test]
    fn a_file_cannot_switch_on_requests_that_cost_money() {
        let mut before = rich();
        before.pieces[1].usage.when_it_fits = true;
        before.pieces[0].plan = Some(Plan {
            starts: vec![Start::Reached {
                point: "Clouds gather.".to_owned().into(),
                watched: true,
            }],
            outcomes: vec![Outcome {
                id: id(5),
                point: "It passes.".to_owned().into(),
                watched: true,
                fact: Private::default(),
                unnoticed: false,
            }],
            ..Plan::default()
        });
        let after = import(&export(&before));
        assert!(!after.pieces[1].usage.when_it_fits);
        let plan = after.pieces[0].plan.as_ref().unwrap();
        assert!(matches!(
            plan.starts[..],
            [Start::Reached { watched: false, .. }]
        ));
        assert!(!plan.outcomes[0].watched);
    }
}
