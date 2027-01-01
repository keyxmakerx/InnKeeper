//! Characters, to and from character cards.

use inn_protocol::{
    Book, BuiltInKind, Importance, KindRef, LedgerStart, Opening, Piece, Private, PromptPlace,
    Reader, STORY_LIMITS, Section, Usage, Voice, Wordiness,
};
use serde::Serialize;
use serde_json::{Value, json};
use ts_rs::TS;
use uuid::Uuid;

use super::book::{ImportedBook, InFile, adopt, for_others, read_book, write_book};
use super::kept::{Carried, EXTENSION, Field, Kept, same, take_text, to_map};
use super::renew_ids;
use crate::Card;

#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ImportedCharacter {
    pub piece: Piece,
    /// The lorebook that came inside the card. The character's voice names it.
    pub book: Option<ImportedBook>,
}

#[derive(Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ExportedCard {
    pub card: Card,
    /// Sections and ties that only InnKeeper will find in the file. The screen says so.
    pub only_here: Vec<Uuid>,
    /// Sections and ties for no AI that are not in the file at all. The screen says this too.
    pub left_out: Vec<Uuid>,
    /// Ties to somebody who is not in the file, which are not in it either.
    pub ties_left_out: Vec<Uuid>,
}

crate::private_debug!(ImportedCharacter, ExportedCard);

/// Turns a card into a piece. Everything in it starts as "this character and
/// the narrator", because a card often holds secrets.
///
/// `split_headings` makes a section of each titled part of the description.
/// Call `check` on the results before saving, because a file can be larger than
/// a record may be.
pub fn character_from_card(
    card: &Card,
    split_headings: bool,
    new_id: &mut dyn FnMut() -> Uuid,
) -> ImportedCharacter {
    let mut piece = read_card(card, split_headings, new_id);
    let mut book = card
        .character_book
        .as_ref()
        .map(|book| read_book(book, &card.name, Reader::Character, split_headings, new_id));

    // All at once, so that what they say about each other still holds.
    let mut all = vec![piece];
    if let Some(book) = &mut book {
        all.append(&mut book.pieces);
    }
    renew_ids(&mut all, new_id);
    piece = all.remove(0);
    if let Some(book) = &mut book {
        book.pieces = all;
        if let Some(voice) = &mut piece.voice {
            voice.books = vec![book.book.id];
        }
    }
    ImportedCharacter { piece, book }
}

/// A card has room for one lorebook, so the caller chooses if there are more.
///
/// People share these files, so sections marked for no AI stay out, the
/// creator's notes among them, unless the user picked them for `include`. So do ties to
/// somebody who is not in the file.
pub fn character_to_card(
    piece: &Piece,
    book: Option<(&Book, &[Piece])>,
    include: &[Uuid],
    new_id: &mut dyn FnMut() -> Uuid,
) -> ExportedCard {
    let lore = book.map_or(&[][..], |(_, pieces)| pieces);
    let mut file = InFile::of(lore.iter().chain([piece]), include);
    let piece = &file.shareable(piece);
    let pieces: Vec<Piece> = lore.iter().map(|piece| file.shareable(piece)).collect();
    let mut fresh = vec![piece.clone()];
    fresh.extend_from_slice(&pieces);
    renew_ids(&mut fresh, new_id);

    let (mut card, mut only_here) = write_card(piece);
    let says_all = [true, false]
        .into_iter()
        .any(|split| same(piece, &read_card(&card, split, &mut Uuid::nil)));
    if !says_all {
        let carried = json!(Carried::new(&fresh[0]));
        card.extensions.insert(EXTENSION.to_owned(), carried);
    }
    card.character_book =
        book.map(|(book, _)| write_book(book, &pieces, &fresh[1..], Reader::Character));
    only_here.extend(piece.ties.iter().map(|tie| tie.id));
    only_here.extend(pieces.iter().flat_map(super::book::only_here));
    ExportedCard {
        card,
        only_here,
        left_out: file.left_out,
        ties_left_out: file.ties_left_out,
    }
}

/// Without the lorebook, and with the ids that the file holds.
fn read_card(card: &Card, split_headings: bool, new_id: &mut dyn FnMut() -> Uuid) -> Piece {
    let mut source = card.clone();
    source.character_book = None;
    let carried = Carried::take(&mut source.extensions);
    let original = source.clone();

    let mut kept = Kept::default();
    let mut sections = Vec::new();
    let own = |place| (Reader::Character, place);
    let mut read = |field, title: &str, text: &mut String, who, split| {
        sections.extend(kept.read(field, title, text, who, split, new_id));
        take_text(text);
    };
    read(
        Field::Description,
        "Description",
        &mut source.description,
        own(None),
        split_headings,
    );
    read(
        Field::Personality,
        "Personality",
        &mut source.personality,
        own(None),
        false,
    );
    read(
        Field::Scenario,
        "Scenario",
        &mut source.scenario,
        own(Some(PromptPlace::Scenario)),
        false,
    );
    read(
        Field::Instructions,
        "Instructions",
        &mut source.system_prompt,
        own(Some(PromptPlace::Instructions)),
        false,
    );
    read(
        Field::End,
        "Final instructions",
        &mut source.post_history_instructions,
        own(Some(PromptPlace::End)),
        false,
    );
    if let Some(mut note) = source.depth_note() {
        let place = PromptPlace::AmongMessages {
            below: to_u32(note.depth),
        };
        read(Field::Note, "Note", &mut note.text, own(Some(place)), false);
        source.extensions["depth_prompt"]["prompt"] = "".into();
    }
    read(
        Field::CreatorNotes,
        "Creator's notes",
        &mut source.creator_notes,
        (Reader::Nobody, None),
        false,
    );

    let mut openings = Vec::new();
    let mut open = |text: &str, group| {
        openings.push(Opening {
            id: new_id(),
            title: Private::default(),
            text: text.to_owned().into(),
            group,
            stamp: None,
        });
    };
    if source.first_mes.trim().is_empty() {
        kept.without_first = Some(source.alternate_greetings.len());
    } else {
        open(&source.first_mes, false);
    }
    for text in &source.alternate_greetings {
        open(text, false);
    }
    for text in &source.group_only_greetings {
        open(text, true);
    }
    take_text(&mut source.first_mes);
    source.alternate_greetings.clear();
    source.group_only_greetings.clear();
    let examples = std::mem::take(&mut source.mes_example);
    kept.source = to_map(&source);

    let mut piece = Piece {
        id: new_id(),
        kind: KindRef::BuiltIn(BuiltInKind::Person),
        name: source.name.clone().into(),
        summary: Private::default(),
        picture: None,
        accent: None,
        tags: source.tags.iter().cloned().map(Private::new).collect(),
        creator: source.creator.clone().into(),
        age: None,
        nicknames: Vec::new(),
        sections,
        importance: Importance::default(),
        usage: Usage::default(),
        place: PromptPlace::default(),
        links: Vec::new(),
        ties: Vec::new(),
        spoiler: false,
        voice: Some(Voice {
            called: source.nickname.clone().unwrap_or_default().into(),
            openings,
            examples: examples.into(),
            talkativeness: talkativeness(&source),
            wordiness: Wordiness::default(),
            playable: false,
            books: Vec::new(),
            ledger: LedgerStart::default(),
        }),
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
    if write_card(&restored).0 == original {
        return restored;
    }
    // Another program changed the card since. What it can change comes from
    // there, and the rest from what was carried.
    let (_, only_here) = write_card(&restored);
    let mut carried = carried.piece;
    carried.sections.retain(|s| only_here.contains(&s.id));
    piece.usage = carried.usage.clone();
    if let (Some(voice), Some(before)) = (&mut piece.voice, &carried.voice) {
        voice.playable = before.playable;
        voice.wordiness = before.wordiness;
    }
    adopt(&mut piece, carried);
    piece
}

/// The card, without a lorebook or anything only InnKeeper reads, and the
/// sections that it leaves out.
fn write_card(piece: &Piece) -> (Card, Vec<Uuid>) {
    let kept = Kept::of(piece);
    let mut card: Card = kept.source();
    let mut fields: [(Field, Vec<&Section>); 7] = [
        Field::Description,
        Field::Personality,
        Field::Scenario,
        Field::Instructions,
        Field::End,
        Field::Note,
        Field::CreatorNotes,
    ]
    .map(|field| (field, Vec::new()));
    let mut only_here = Vec::new();
    let mut depth = None;
    for section in &piece.sections {
        let is = |field| kept.whole.get(&field) == Some(&section.id);
        let place = section.place.unwrap_or(piece.place);
        let field = if is(Field::CreatorNotes) && section.reader == Reader::Nobody {
            Field::CreatorNotes
        } else if !for_others(section) {
            only_here.push(section.id);
            continue;
        } else {
            match place {
                PromptPlace::Instructions => Field::Instructions,
                PromptPlace::Scenario => Field::Scenario,
                PromptPlace::End => Field::End,
                PromptPlace::AmongMessages { below } => {
                    // A card has one note, at one place.
                    if *depth.get_or_insert(below) != below {
                        only_here.push(section.id);
                        continue;
                    }
                    Field::Note
                }
                _ if is(Field::Personality) => Field::Personality,
                _ => Field::Description,
            }
        };
        if let Some((_, sections)) = fields.iter_mut().find(|(name, _)| *name == field) {
            sections.push(section);
        }
    }
    for (field, sections) in &fields {
        let text = match field {
            Field::Description => &mut card.description,
            Field::Personality => &mut card.personality,
            Field::Scenario => &mut card.scenario,
            Field::Instructions => &mut card.system_prompt,
            Field::End => &mut card.post_history_instructions,
            Field::CreatorNotes => &mut card.creator_notes,
            Field::Note => continue,
        };
        *text = kept.write(*field, sections, text);
    }
    if let (Some(depth), Some((_, sections))) = (
        depth,
        fields.iter().find(|(field, _)| *field == Field::Note),
    ) {
        write_note(&mut card, &kept.write(Field::Note, sections, ""), depth);
    }

    // Translations go along only with the notes that they translate. No section
    // shows them, so without those notes nobody would know of them.
    let notes = kept.whole.get(&Field::CreatorNotes);
    if !piece
        .sections
        .iter()
        .any(|section| Some(&section.id) == notes)
    {
        card.other.remove("creator_notes_multilingual");
    }

    card.name = piece.name.expose().clone();
    card.creator = piece.creator.expose().clone();
    card.tags = piece.tags.iter().map(|tag| tag.expose().clone()).collect();
    if let Some(voice) = &piece.voice {
        write_voice(&mut card, voice, kept.without_first);
    }
    (card, only_here)
}

fn write_note(card: &mut Card, text: &str, depth: u32) {
    let note = card
        .extensions
        .entry("depth_prompt")
        .or_insert_with(|| json!({ "role": "system" }));
    if !note.is_object() {
        *note = json!({ "role": "system" });
    }
    note["prompt"] = text.into();
    let before = card.depth_note().map(|note| to_u32(note.depth));
    if before != Some(depth) || card.extensions["depth_prompt"].get("depth").is_none() && depth != 4
    {
        card.extensions["depth_prompt"]["depth"] = depth.into();
    }
}

fn write_voice(card: &mut Card, voice: &Voice, without_first: Option<usize>) {
    let called = voice.called.expose();
    if card.nickname.as_deref().unwrap_or_default() != called {
        card.nickname = (!called.is_empty()).then(|| called.clone());
    }
    if talkativeness(card) != voice.talkativeness {
        let value: Value = (f64::from(voice.talkativeness) / 100.0).into();
        card.extensions.insert("talkativeness".to_owned(), value);
    }
    card.mes_example = voice.examples.expose().clone();
    let (group, mut single): (Vec<_>, Vec<_>) = voice
        .openings
        .iter()
        .map(|opening| (opening.group, opening.text.expose().clone()))
        .partition(|(group, _)| *group);
    if !single.is_empty() && without_first != Some(single.len()) {
        card.first_mes = single.remove(0).1;
    }
    card.alternate_greetings = single.into_iter().map(|(_, text)| text).collect();
    card.group_only_greetings = group.into_iter().map(|(_, text)| text).collect();
}

fn talkativeness(card: &Card) -> u8 {
    (card.talkativeness() * 100.0).round() as u8
}

/// As near as a piece allows. The source keeps the real number.
fn to_u32(number: usize) -> u32 {
    let most = STORY_LIMITS.messages;
    number.try_into().unwrap_or(most).min(most)
}

#[cfg(test)]
mod tests {
    use inn_protocol::{Accent, EmptyPart, Plan, Shows, Stamp};

    use super::super::testing::{counter, id, piece, section, tie, with_wishes};
    use super::*;

    const V1: &[u8] = include_bytes!("../../tests/fixtures/card_v1.json");
    const V2: &[u8] = include_bytes!("../../tests/fixtures/card_v2.json");
    const V3: &[u8] = include_bytes!("../../tests/fixtures/card_v3.json");

    fn read(file: &[u8]) -> Card {
        Card::import(file).unwrap().card
    }

    fn import(card: &Card) -> ImportedCharacter {
        character_from_card(card, true, &mut counter())
    }

    fn export(character: &ImportedCharacter) -> ExportedCard {
        export_with(character, &[])
    }

    /// With everything the user could tick.
    fn export_all(character: &ImportedCharacter) -> ExportedCard {
        let lore = character.book.iter().flat_map(|book| &book.pieces);
        let sections = lore.chain([&character.piece]).flat_map(|p| &p.sections);
        let all: Vec<Uuid> = sections.map(|section| section.id).collect();
        export_with(character, &all)
    }

    fn export_with(character: &ImportedCharacter, include: &[Uuid]) -> ExportedCard {
        let book = character.book.as_ref();
        let book = book.map(|book| (&book.book, &book.pieces[..]));
        character_to_card(&character.piece, book, include, &mut counter())
    }

    fn odd() -> Card {
        read(
            r#"{"spec":"chara_card_v2","data":{"name":"Wren","description":
                "『PROFILE』\nAge 34 | Pilot\n\n『LOOKS』\nWind-burned.\n","personality":" ",
                "scenario":"A ferry.","first_mes":"","alternate_greetings":["Ahoy.",""],
                "nickname":"","system_prompt":"{{original}} Be brief.",
                "post_history_instructions":"Stay calm.","creator_notes":"For slow scenes.",
                "extensions":{"talkativeness":"0.333","mine":[1],
                "depth_prompt":{"prompt":"It rains.","depth":"3","role":"user"}}}}"#
                .as_bytes(),
        )
    }

    #[test]
    fn unchanged_cards_come_back_the_same() {
        for card in [read(V1), read(V2), read(V3), odd()] {
            for split in [true, false] {
                let character = character_from_card(&card, split, &mut counter());
                character.piece.check().unwrap();
                let exported = export_all(&character);
                assert!(exported.card == card, "{}", card.name);
                assert!(exported.only_here.is_empty() && exported.left_out.is_empty());
            }
        }
    }

    #[test]
    fn what_only_its_owner_is_told_is_in_no_file_and_comes_from_none() {
        let mut character = import(&read(V3));
        // More than a card has fields for, so that whole pieces go along.
        character.piece.accent = Some(Accent::Teal);
        let book = character.book.as_mut().unwrap();
        book.pieces[0].accent = Some(Accent::Teal);
        let plain = export_all(&character).card;

        character.piece.drafted_from_private = true;
        character.piece.drafted_from_outside = true;
        character.piece.for_story = true;
        character.piece.shipped = true;
        character.piece.left_empty = vec![EmptyPart::Age];
        character.piece.made = Some(77);
        let book = character.book.as_mut().unwrap();
        book.book.drafted_from_private = true;
        book.book.drafted_from_outside = true;
        book.book.for_story = true;
        book.book.shipped = true;
        for piece in &mut book.pieces {
            piece.drafted_from_private = true;
            piece.drafted_from_outside = true;
            piece.for_story = true;
            piece.shipped = true;
            piece.left_empty = vec![EmptyPart::Age];
            piece.made = Some(77);
        }
        let marked = export_all(&character).card;
        assert!(marked == plain);

        // A file that says it all the same.
        let mut file = String::from_utf8(marked.to_json()).unwrap();
        for mark in ["drafted_from_private", "drafted_from_outside", "for_story"] {
            let [off, on] = [false, true].map(|on| format!("\"{mark}\":{on}"));
            assert!(file.matches(&off).count() >= 2);
            file = file.replace(&off, &on);
        }
        file = file.replace(
            "\"for_story\":true",
            "\"for_story\":true,\"shipped\":true,\"left_empty\":[\"age\"],\"made\":77",
        );
        let ImportedCharacter { piece, book } = import(&read(file.as_bytes()));
        assert_eq!(piece.accent, Some(Accent::Teal));
        assert!(book.iter().all(|book| !book.book.shipped));
        let pieces = book.iter().flat_map(|book| &book.pieces);
        for piece in pieces.chain([&piece]) {
            assert!(!piece.shipped);
            assert!(!piece.drafted_from_private && !piece.drafted_from_outside);
            assert!(!piece.for_story && piece.left_empty.is_empty());
            assert_eq!(piece.made, None);
        }
    }

    #[test]
    fn what_a_player_wishes_and_does_not_want_is_in_no_file_and_comes_from_none() {
        let mut character = import(&read(V3));
        // More than a card has fields for, so that whole pieces go along.
        character.piece.accent = Some(Accent::Teal);
        with_wishes(&mut character.piece, "MARKER");
        let book = character.book.as_mut().unwrap();
        book.pieces[0].accent = Some(Accent::Teal);
        with_wishes(&mut book.pieces[0], "MARKER");
        let file = String::from_utf8(export_all(&character).card.to_json()).unwrap();
        assert!(!file.contains("MARKER"));

        // A file that brings some in all the same.
        let planted = json!(character.piece);
        let mut planting = file.clone();
        for field in ["limits", "wishes"] {
            let empty = format!("\"{field}\":[]");
            assert!(file.matches(&empty).count() >= 2, "{file}");
            planting = planting.replace(&empty, &format!("\"{field}\":{}", planted[field]));
        }
        assert!(planting.contains("MARKER"));
        let ImportedCharacter { piece, book } = import(&read(planting.as_bytes()));
        assert_eq!(piece.accent, Some(Accent::Teal));
        let pieces = book.iter().flat_map(|book| &book.pieces);
        for piece in pieces.chain([&piece]) {
            assert!(piece.wishes.is_empty() && piece.limits.is_empty());
        }
    }

    #[test]
    fn a_card_becomes_sections_that_keep_its_secrets() {
        let ImportedCharacter { piece, .. } = import(&odd());
        let sections: Vec<_> = piece
            .sections
            .iter()
            .map(|s| (s.title.expose().as_str(), s.reader, s.place))
            .collect();
        let own = Reader::Character;
        assert_eq!(
            sections,
            [
                ("PROFILE", own, None),
                ("LOOKS", own, None),
                ("Scenario", own, Some(PromptPlace::Scenario)),
                ("Instructions", own, Some(PromptPlace::Instructions)),
                ("Final instructions", own, Some(PromptPlace::End)),
                ("Note", own, Some(PromptPlace::AmongMessages { below: 3 })),
                ("Creator's notes", Reader::Nobody, None),
            ]
        );
        let voice = piece.voice.unwrap();
        assert_eq!(voice.talkativeness, 33);
        assert_eq!(voice.openings.len(), 2);
    }

    #[test]
    fn the_lorebook_inside_belongs_to_the_character() {
        let ImportedCharacter { piece, book } = import(&read(V3));
        let book = book.unwrap();
        assert_eq!(book.book.name.expose(), "Ilse Marrow");
        assert_eq!(piece.voice.unwrap().books, [book.book.id]);
        assert_eq!(book.pieces[0].sections[0].reader, Reader::Character);
    }

    #[test]
    fn a_changed_section_changes_only_its_own_field() {
        let mut character = import(&odd());
        character.piece.sections[1].text = "Tall.".to_owned().into();
        character.piece.sections[2].text = "A quay.".to_owned().into();
        let mut expected = odd();
        expected.description = "『PROFILE』\nAge 34 | Pilot\n\n『LOOKS』\nTall.".into();
        expected.scenario = "A quay.".into();
        assert!(export_all(&character).card == expected);

        character.piece.sections.remove(5);
        let card = export(&character).card;
        assert!(card.depth_note().is_none());
    }

    fn made_here() -> ImportedCharacter {
        let mut wren = piece(1, "Wren");
        wren.kind = KindRef::BuiltIn(BuiltInKind::Person);
        wren.summary = "Ferry pilot".to_owned().into();
        wren.age = Some(34);
        wren.accent = Some(Accent::Teal);
        wren.links = vec![id(2)];
        wren.plan = Some(Plan::default());
        wren.usage.when_it_fits = true;
        wren.sections = vec![
            section(11, "Looks", "Tall.", Reader::Everyone),
            section(12, "Fate", "SECRET", Reader::Narrator),
            section(13, "Fear", "Deep water.", Reader::Character),
        ];
        wren.voice = Some(Voice {
            openings: vec![Opening {
                id: id(14),
                title: "Dawn".to_owned().into(),
                text: "Ahoy.".to_owned().into(),
                group: false,
                stamp: Some(Stamp {
                    time: "Dawn".to_owned().into(),
                    place: "The quay".to_owned().into(),
                }),
            }],
            wordiness: Wordiness::Talkative,
            playable: true,
            ..Voice::default()
        });
        let mut quay = piece(2, "Quay");
        quay.links = vec![id(1)];
        let mut book = import(&read(V3)).book.unwrap();
        book.pieces = vec![quay];
        ImportedCharacter {
            piece: wren,
            book: Some(book),
        }
    }

    #[test]
    fn what_no_ai_may_read_stays_out_unless_picked() {
        let mut character = made_here();
        let note = |number| section(number, "To do", "PRIVATE", Reader::Nobody);
        character.piece.sections.push(note(15));
        let book = character.book.as_mut().unwrap();
        book.pieces[0].sections.push(note(22));
        let has = |exported: &ExportedCard| {
            let text = String::from_utf8(exported.card.to_json()).unwrap();
            text.matches("PRIVATE").count()
        };

        let exported = export(&character);
        assert_eq!(exported.left_out, [id(15), id(22)]);
        assert_eq!((has(&exported), exported.only_here), (0, vec![id(12)]));

        let exported = export_with(&character, &[id(22)]);
        assert_eq!(exported.left_out, [id(15)]);
        assert_eq!(has(&exported), 1);
        assert_eq!(exported.only_here, [id(12), id(22)]);
    }

    #[test]
    fn ties_go_along_only_with_whoever_is_in_the_file() {
        let mut character = made_here();
        character.piece.ties = vec![
            tie(101, Some(2), "Quay", "Sleeps above the nets."),
            tie(102, Some(99), "PRIVATE", "PRIVATE"),
        ];
        let exported = export(&character);
        assert_eq!(exported.ties_left_out, [id(102)]);
        let json = exported.card.to_json();
        let text = String::from_utf8(json.clone()).unwrap();
        assert!(!text.contains("PRIVATE"));
        assert!(![2, 101].iter().any(|n| text.contains(&id(*n).to_string())));
        let after = import(&read(&json));
        assert_eq!(after.piece.ties.len(), 1);
        assert_eq!(
            after.piece.ties[0].to,
            Some(after.book.unwrap().pieces[0].id)
        );

        let ticked = import(&export_with(&character, &[id(102)]).card);
        assert_eq!(ticked.piece.ties[1].to, None);
        assert_eq!(ticked.piece.ties[1].name.expose(), "PRIVATE");

        // One for no AI is named like a section for no AI, and goes along only if picked.
        character.piece.ties = vec![inn_protocol::Tie {
            reader: Reader::Nobody,
            ..tie(104, Some(2), "Quay", "PRIVATE")
        }];
        let exported = export(&character);
        assert_eq!(
            (exported.left_out, exported.ties_left_out),
            (vec![id(104)], vec![])
        );
        let picked = import(&export_with(&character, &[id(104)]).card);
        assert_eq!(picked.piece.ties[0].line.expose(), "PRIVATE");

        // Alone in the file, only a tie tells that this is more than a plain card.
        let mut plain = piece(1, "Wren");
        plain.voice = Some(Voice::default());
        plain.ties = vec![tie(103, None, "{{user}}", "Rents her attic.")];
        let alone = ImportedCharacter {
            piece: plain,
            book: None,
        };
        assert_eq!(import(&export(&alone).card).piece.ties.len(), 1);
    }

    #[test]
    fn a_starting_page_and_outfits_stay_out() {
        let mut character = made_here();
        let before = export(&character).card.to_json();
        let ledger = json!({
            "lines": [{"line": {"other": "PRIVATE"}, "now": "PRIVATE", "secret": true}],
            "outfits": [{"id": id(30), "name": "PRIVATE", "pieces": []}],
        });
        character.piece.voice.as_mut().unwrap().ledger = serde_json::from_value(ledger).unwrap();
        character.piece.check().unwrap();
        assert!(export(&character).card.to_json() == before);
    }

    #[test]
    fn creators_notes_go_along_only_if_picked() {
        let character = import(&odd());
        let exported = export(&character);
        assert_eq!(exported.left_out, [character.piece.sections[6].id]);
        let mut expected = odd();
        expected.creator_notes.clear();
        assert!(exported.card == expected);

        let card = read(V3);
        assert!(card.other.contains_key("creator_notes_multilingual"));
        let exported = export(&import(&card)).card;
        assert!(!exported.other.contains_key("creator_notes_multilingual"));
        let mut only_translated = card.clone();
        only_translated.creator_notes.clear();
        let exported_too = export_all(&import(&only_translated)).card;
        assert!(
            !exported_too
                .other
                .contains_key("creator_notes_multilingual")
        );
        // Nor do they come back through another round.
        let again = export(&import(&exported));
        assert!(again.card == exported && again.left_out.is_empty());
    }

    #[test]
    fn a_character_made_here_survives_a_file() {
        let before = made_here();
        let ExportedCard {
            card, only_here, ..
        } = export(&before);
        assert_eq!(only_here, [id(12)]);
        assert_eq!(card.description, "## Looks\nTall.\n\n## Fear\nDeep water.");
        let json = card.to_json();
        let text = String::from_utf8(json.clone()).unwrap();
        for private in [1, 2, 11, 12, 13, 14] {
            assert!(!text.contains(&id(private).to_string()), "private id");
        }

        let after = import(&read(&json));
        let quay = &after.book.unwrap().pieces[0];
        assert_eq!(after.piece.links, [quay.id]);
        assert_eq!(quay.links, [after.piece.id]);
        let mut expected = before.piece;
        expected.links.clear();
        expected.usage.when_it_fits = false;
        let mut piece = after.piece;
        piece.links.clear();
        assert!(same(&piece, &expected));
    }

    #[test]
    fn an_edit_in_another_program_wins_and_keeps_our_own_sections() {
        let mut card = export(&made_here()).card;
        card.description = "Short, these days.".into();
        let ImportedCharacter { piece, .. } = import(&card);
        let texts: Vec<_> = piece.sections.iter().map(|s| s.text.expose()).collect();
        assert_eq!(texts, ["Short, these days.", "SECRET"]);
        assert_eq!((piece.age, piece.accent), (Some(34), Some(Accent::Teal)));
        assert!(!piece.usage.when_it_fits);
        assert_eq!(piece.voice.unwrap().wordiness, Wordiness::Talkative);
    }

    #[test]
    fn how_strongly_a_trait_shows_comes_back_until_another_program_changes_it() {
        let mut before = made_here();
        for (at, shows) in [(0, Shows::Strong), (2, Shows::Hint)] {
            before.piece.sections[at].shows = Some(shows);
        }
        let shows = |card: &Card| {
            let sections = import(card).piece.sections;
            sections.iter().map(|one| one.shows).collect::<Vec<_>>()
        };
        let card = export(&before).card;
        let mut back = shows(&read(&card.to_json()));
        back.sort_by_key(|one| one.map(|shows| shows as u8));
        assert_eq!(back, [None, Some(Shows::Hint), Some(Shows::Strong)]);
        let mut changed = card;
        changed.description = "Short, these days.".into();
        assert_eq!(shows(&changed), [None, None]);
    }

    #[test]
    fn traits_come_back_and_other_programs_read_them_as_text() {
        let one = |name: &str, text: &str| inn_protocol::Trait {
            name: name.to_owned().into(),
            text: text.to_owned().into(),
        };
        let mut before = made_here();
        before.piece.sections[0].traits = vec![one("Blunt", "Says it."), one("Proud", "")];
        let mut card = export(&before).card;
        assert_eq!(
            card.description,
            "## Looks\nTall.\n- Blunt. Says it.\n- Proud.\n\n## Fear\nDeep water."
        );
        let traits = |card: &Card| -> usize {
            let sections = import(card).piece.sections;
            sections.iter().map(|one| one.traits.len()).sum()
        };
        assert_eq!(traits(&read(&card.to_json())), 2);
        card.description = "Short, these days.".into();
        assert_eq!(traits(&card), 0);
    }

    #[test]
    fn damaged_extras_do_not_lose_the_card() {
        let mut card = odd();
        let extras = json!({ "piece": { "name": 4 } });
        card.extensions.insert(EXTENSION.to_owned(), extras);
        assert_eq!(import(&card).piece.sections.len(), 7);
    }
}
