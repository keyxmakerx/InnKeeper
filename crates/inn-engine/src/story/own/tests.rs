use inn_protocol::*;

use super::super::testing::{id, piece, section, tie, with_wishes};
use super::*;

const STORY: u128 = 1;
const PERSONA: u128 = 2;
const MARTA: u128 = 3;
const OSRIC: u128 = 4;
const BOOK: u128 = 5;
const QUAY: u128 = 6;
const HARBOUR: u128 = 7;

fn step(number: u128) -> BranchStep {
    BranchStep {
        id: id(number),
        revision: 0,
        hidden: false,
    }
}

fn branch(messages: &[u128]) -> Vec<BranchStep> {
    messages.iter().copied().map(step).collect()
}

fn member(number: u128, place: &str) -> serde_json::Value {
    serde_json::json!({ "piece": id(number), "place": place })
}

/// Two in the cast and two pieces of lore, with the messages 101, 102 and 103.
fn story() -> WithOwn {
    let roleplay = serde_json::json!({
        "id": id(STORY), "name": "The ferry", "seed": 7,
        "personas": [{ "id": id(PERSONA), "kind": "persona" }],
        "playing": id(PERSONA),
        "cast": [member(MARTA, "nearby"), member(OSRIC, "stage")],
        "books": [id(BOOK)],
    });
    let mut marta = piece(MARTA, "Marta");
    marta.picture = Some(id(50));
    WithOwn {
        roleplay: serde_json::from_value(roleplay).unwrap(),
        branch: branch(&[101, 102, 103]),
        characters: vec![piece(PERSONA, "Sam"), marta, piece(OSRIC, "Osric")],
        books: vec![StoryBook {
            book: nameless(id(BOOK)),
            pieces: vec![piece(QUAY, "Quay"), piece(HARBOUR, "Harbour")],
        }],
        own: Vec::new(),
        giving: false,
    }
}

fn own(number: u128, now: Piece, what: OwnKind, from: Option<u128>) -> OwnPiece {
    OwnPiece {
        id: id(number),
        piece: now.id,
        what,
        book: (what == OwnKind::Lore).then_some(id(BOOK)),
        now: OwnContent::Piece(Box::new(now)),
        own_picture: false,
        from: from.map(id),
        turn: 1,
        change: id(900 + number),
        written: number as u64,
        by: OwnBy::Person,
        state: OwnState::Holds,
        did: None,
        because: Vec::new(),
        original: None,
        gone: Vec::new(),
    }
}

fn by_ai(mut version: OwnPiece) -> OwnPiece {
    version.by = OwnBy::Ai;
    if let OwnContent::Piece(piece) = &mut version.now {
        piece.drafted_from_private = true;
        piece.drafted_from_outside = true;
    }
    version
}

fn same(number: u128, one: u128, other: u128, what: OwnKind, from: Option<u128>) -> OwnPiece {
    let mut version = by_ai(own(number, piece(one, "x"), what, from));
    version.now = OwnContent::SameAs(id(other));
    version.did = Some(OwnChange::Joined);
    version
}

fn names(here: &PiecesHere) -> Vec<&str> {
    let lore = here.books.iter().flat_map(|book| &book.pieces);
    let all = here.characters.iter().chain(lore);
    all.map(|piece| piece.name.expose().as_str()).collect()
}

fn names_of(story: &WithOwn) -> Vec<String> {
    let here = pieces_here(story);
    names(&here).into_iter().map(str::to_owned).collect()
}

#[test]
fn without_versions_everything_is_the_original() {
    let story = story();
    let here = pieces_here(&story);
    assert_eq!(here.roleplay, story.roleplay);
    assert_eq!(names(&here), ["Marta", "Osric", "Sam", "Quay", "Harbour"]);
    assert_eq!(here.books, story.books);
    assert!(here.same.is_empty() && here.holding.is_empty());
}

#[test]
fn the_latest_on_the_branch_holds() {
    let mut story = story();
    let quay = |number, name, from| own(number, piece(QUAY, name), OwnKind::Lore, from);
    story.own = vec![
        quay(21, "Quay after 102", Some(102)),
        quay(20, "Quay at first", None),
        quay(22, "Quay elsewhere", Some(999)),
    ];
    assert_eq!(names_of(&story)[3], "Quay after 102");
    // Going back takes it back, and another branch never had it.
    story.branch = branch(&[101]);
    assert_eq!(names_of(&story)[3], "Quay at first");
    story.branch = branch(&[101, 999]);
    let here = pieces_here(&story);
    assert_eq!(names(&here)[3], "Quay elsewhere");
    let version = Holding {
        piece: id(QUAY),
        version: id(22),
    };
    assert_eq!(here.holding, [version]);

    // Two that begin at the same message: the turn decides, then the id.
    let mut later = quay(18, "Later", Some(102));
    later.turn = 2;
    story.own.push(later);
    story.own.push(quay(23, "Higher id", Some(102)));
    story.branch = branch(&[101, 102]);
    assert_eq!(names_of(&story)[3], "Later");
}

#[test]
fn what_an_ai_read_must_still_stand() {
    let mut story = story();
    let mut version = by_ai(own(20, piece(QUAY, "Burnt quay"), OwnKind::Lore, Some(103)));
    version.because = vec![Because {
        message: id(102),
        revision: 0,
    }];
    story.own = vec![version];
    assert_eq!(names_of(&story)[3], "Burnt quay");
    story.branch[1].hidden = true;
    assert_eq!(names_of(&story)[3], "Quay");
    story.branch[1].hidden = false;
    story.branch[1].revision = 1;
    assert_eq!(names_of(&story)[3], "Quay");
    story.branch = branch(&[101, 103]);
    assert_eq!(names_of(&story)[3], "Quay");
}

#[test]
fn the_picture_is_the_one_that_was_chosen_last() {
    let mut story = story();
    let marta = |number, from| own(number, piece(MARTA, "M"), OwnKind::Character, from);
    let picture = |story: &WithOwn| pieces_here(story).characters[0].picture;
    story.own = vec![marta(20, None)];
    assert_eq!(picture(&story), Some(id(50)), "the original's");

    let mut chosen = marta(21, Some(101));
    chosen.own_picture = true;
    let OwnContent::Piece(piece) = &mut chosen.now else {
        unreachable!()
    };
    piece.picture = Some(id(51));
    story.own.push(chosen);
    story.own.push(marta(22, Some(102)));
    assert_eq!(picture(&story), Some(id(51)), "also under a later version");
    story.branch.clear();
    assert_eq!(picture(&story), Some(id(50)));
}

#[test]
fn a_thing_of_the_story_needs_no_original() {
    let mut story = story();
    let mut cellar = own(20, piece(30, "Cellar"), OwnKind::Lore, None);
    cellar.book = None;
    let mut gone = own(21, piece(31, "Mill"), OwnKind::Lore, None);
    gone.book = Some(id(77));
    story.own = vec![cellar, gone];
    let here = pieces_here(&story);
    // The mill's lorebook is not one of the story's.
    let last = here.books.last().unwrap();
    assert_eq!((last.book.id, here.books.len()), (id(STORY), 2));
    assert_eq!(last.pieces[0].name.expose(), "Cellar");
    assert_eq!(here.roleplay.books, [id(BOOK), id(STORY)]);

    // It was, and has been deleted since. Whose lorebook it was still counts.
    let voice = Voice {
        books: vec![id(77)],
        ..Voice::default()
    };
    story.characters[1].voice = Some(voice);
    let here = pieces_here(&story);
    let mill = here.books.iter().find(|one| one.book.id == id(77)).unwrap();
    assert_eq!(mill.pieces[0].name.expose(), "Mill");

    // Somebody in the cast who was deleted from the collection.
    story.characters.remove(2);
    assert!(!names_of(&story).contains(&"Osric".to_owned()));
    story
        .own
        .push(own(22, piece(OSRIC, "Osric"), OwnKind::Character, None));
    assert!(names_of(&story).contains(&"Osric".to_owned()));
}

#[test]
fn two_who_are_the_same_become_one() {
    let mut story = story();
    story.roleplay.adjusted = vec![AdjustedPiece {
        piece: id(OSRIC),
        importance: None,
        usage: None,
    }];
    let close = |one, may_begin, text: &str| ClosePerson {
        piece: id(one),
        may_begin: Some(may_begin),
        text: text.to_string().into(),
    };
    story.roleplay.close.people = vec![close(OSRIC, false, "Loud."), close(MARTA, true, "Shy.")];
    story.books[0].pieces[1].links = vec![id(OSRIC), id(MARTA), id(QUAY)];
    story.books[0].pieces[1].ties = vec![tie(90, Some(OSRIC), "Osric", "")];
    story.own = vec![same(20, OSRIC, MARTA, OwnKind::Character, Some(102))];
    let here = pieces_here(&story);
    assert_eq!(names(&here), ["Marta", "Sam", "Quay", "Harbour"]);
    // Osric was on stage.
    let cast = &here.roleplay.cast;
    assert_eq!((cast.len(), cast[0].piece), (1, id(MARTA)));
    assert_eq!(cast[0].place, Presence::Stage);
    assert!(here.roleplay.adjusted.is_empty());
    // Her own line, and whoever may not begin may not as somebody else either.
    assert_eq!(here.roleplay.close.people, [close(MARTA, false, "Shy.")]);
    // A yes was for the one it was given to, and nobody was asked about her.
    let mut given = story.clone();
    given.roleplay.close.people = vec![close(OSRIC, true, "Loud.")];
    let now = pieces_here(&given).roleplay.close.people.clone();
    assert_eq!((now.len(), now[0].piece), (1, id(MARTA)));
    assert_eq!(now[0].may_begin, None);
    assert_eq!(here.books[0].pieces[1].links, [id(MARTA), id(QUAY)]);
    assert_eq!(here.books[0].pieces[1].ties[0].to, Some(id(MARTA)));
    let joined = Same {
        piece: id(OSRIC),
        is: id(MARTA),
    };
    assert_eq!(here.same, [joined]);

    let message = serde_json::json!({
        "id": id(101), "after": null, "written": 1, "from": { "character": id(OSRIC) },
        "text": "Good evening.", "hidden": false,
        "present": { "known": [id(PERSONA), id(OSRIC), id(MARTA)] },
        "out_of_character": { "reader": { "only": { "character": id(OSRIC) } } },
        "events": [{ "event": id(OSRIC), "change": "started" }],
        "ledger": { "read": 0, "changes": [{
            "whose": id(OSRIC), "line": "feeling", "now": "calm", "secret": false,
        }] },
    });
    let mut messages: Vec<SavedMessage> = vec![serde_json::from_value(message).unwrap()];
    messages_here(&mut messages, &here.same);
    let message = &messages[0];
    assert_eq!(message.from, Speaker::Character(id(MARTA)));
    let present = Present::Known(vec![id(PERSONA), id(MARTA)]);
    assert_eq!(message.present, present);
    assert!(
        !serde_json::to_string(message)
            .unwrap()
            .contains(&id(OSRIC).to_string())
    );

    story.branch = branch(&[101]);
    assert_eq!(pieces_here(&story).roleplay, story.roleplay);
}

#[test]
fn nobody_is_in_two_places_when_the_story_has_split_up() {
    let group = |people: &[u128]| Elsewhere {
        id: id(70),
        people: people.iter().map(|one| id(*one)).collect(),
    };
    let places = |with: &[u128], cast: &[u128]| {
        let mut story = story();
        story.roleplay.elsewhere = vec![group(with)];
        story
            .roleplay
            .cast
            .retain(|one| cast.contains(&one.piece.as_u128()));
        story.own = vec![same(20, OSRIC, MARTA, OwnKind::Character, None)];
        let here = pieces_here(&story).roleplay;
        let cast = here
            .cast
            .iter()
            .map(|one| (one.piece, one.place))
            .collect::<Vec<_>>();
        (here.elsewhere[0].people.clone(), cast)
    };
    // Marta is here nearby, and the one who has split off turns out to be her.
    let nearby = vec![(id(MARTA), Presence::Nearby)];
    let both = [MARTA, OSRIC];
    assert_eq!(places(&[80, OSRIC], &both), (vec![id(80)], nearby));
    // She has split off herself, or both have.
    for with in [&[80, MARTA][..], &[80, OSRIC, MARTA]] {
        assert_eq!(places(with, &both).0, [id(80), id(MARTA)]);
    }
    // She was not in the cast, so his place is hers.
    assert_eq!(places(&[80, OSRIC], &[OSRIC]).0, [id(80), id(MARTA)]);
}

#[test]
fn lore_can_turn_out_to_be_somebody_in_the_cast() {
    let mut story = story();
    story.own = vec![same(20, QUAY, MARTA, OwnKind::Lore, None)];
    assert_eq!(names_of(&story), ["Marta", "Osric", "Sam", "Harbour"]);
    // Nobody in the cast becomes lore, or the user.
    for wrong in [
        same(20, MARTA, QUAY, OwnKind::Character, None),
        same(20, MARTA, PERSONA, OwnKind::Character, None),
        same(20, PERSONA, MARTA, OwnKind::Character, None),
        same(20, QUAY, PERSONA, OwnKind::Lore, None),
        same(20, QUAY, 99, OwnKind::Lore, None),
    ] {
        story.own = vec![wrong];
        assert_eq!(names_of(&story).len(), 5);
        assert!(pieces_here(&story).same.is_empty());
    }
}

#[test]
fn rings_from_two_devices_do_no_harm() {
    let mut story = story();
    let changed = own(19, piece(QUAY, "New quay"), OwnKind::Lore, None);
    story.own = vec![
        changed,
        same(20, QUAY, HARBOUR, OwnKind::Lore, Some(101)),
        same(21, HARBOUR, QUAY, OwnKind::Lore, Some(102)),
    ];
    let here = pieces_here(&story);
    assert_eq!(here.same.len(), 1, "one of the two still counts");
    // A chain leads to its end.
    story.books[0].pieces.push(piece(8, "Pier"));
    story.own = vec![
        same(20, QUAY, HARBOUR, OwnKind::Lore, Some(101)),
        same(21, HARBOUR, 8, OwnKind::Lore, Some(102)),
    ];
    let here = pieces_here(&story);
    assert!(here.same.iter().all(|one| one.is == id(8)));
    assert_eq!(names(&here), ["Marta", "Osric", "Sam", "Pier"]);
}

/// Marta with one section, and who may read it.
fn marta(reader: Reader) -> Piece {
    let mut marta = piece(MARTA, "Marta");
    marta.sections = vec![section(60, "Past", "She sank the first ferry.", reader)];
    marta
}

fn reader_of(story: &WithOwn) -> Reader {
    pieces_here(story).characters[0].sections[0].reader
}

/// An AI changed Marta at 102, and then the person hid her section above that.
fn hidden() -> WithOwn {
    let mut story = story();
    story.characters[1] = marta(Reader::Everyone);
    let who = OwnKind::Character;
    let ais = by_ai(own(20, marta(Reader::Everyone), who, Some(102)));
    let mut mine = own(21, marta(Reader::Nobody), who, Some(102));
    mine.turn = 2;
    story.own = vec![ais, mine];
    story
}

#[test]
fn what_a_person_hid_stays_hidden_in_the_whole_story() {
    let mut story = hidden();
    assert_eq!(reader_of(&story), Reader::Nobody);
    // Going back, another branch, and a message that is gone or was never here.
    for messages in [&[101][..], &[101, 999], &[101, 103], &[]] {
        story.branch = branch(messages);
        let here = pieces_here(&story);
        assert!(here.holding.is_empty());
        assert_eq!(reader_of(&story), Reader::Nobody);
        story.giving = !story.giving;
        assert_eq!(reader_of(&story), Reader::Nobody);
    }
    // What an AI writes later, or a suggestion that is accepted later, does not open it.
    story.branch = branch(&[101, 102, 103]);
    let late = by_ai(own(
        30,
        marta(Reader::Everyone),
        OwnKind::Character,
        Some(103),
    ));
    story.own.push(late);
    assert_eq!(pieces_here(&story).holding[0].version, id(30));
    assert_eq!(reader_of(&story), Reader::Nobody);
}

#[test]
fn opening_up_takes_only_the_persons_own_limit_away() {
    let mut story = hidden();
    story.characters[1] = marta(Reader::Narrator);
    story.own[1].now = OwnContent::Piece(Box::new(marta(Reader::Everyone)));
    assert_eq!(reader_of(&story), Reader::Everyone);
    // Before the change it is as it was in the collection.
    story.branch = branch(&[101]);
    assert_eq!(reader_of(&story), Reader::Narrator);
    // The narrower one counts, whichever of the two it is.
    story.own[1].now = OwnContent::Piece(Box::new(marta(Reader::Character)));
    assert_eq!(reader_of(&story), Reader::Narrator);
    story.characters[1] = marta(Reader::Everyone);
    assert_eq!(reader_of(&story), Reader::Character);
}

/// What the person makes of Marta on this branch.
fn edited(story: &mut WithOwn, messages: &[u128], piece: Piece, number: u128) -> OwnPiece {
    let edit = OwnEdit {
        piece,
        what: OwnKind::Character,
        book: None,
        own_picture: false,
        original: story
            .characters
            .iter()
            .find(|one| one.id == id(MARTA))
            .cloned(),
        id: id(number),
        change: id(number),
        now: 5,
    };
    let mut version = edit_own(&branch(messages), &story.own, edit).unwrap();
    assert_eq!(version.check(), Ok(()));
    // As `add_own` does.
    version.turn = version.turn.max(1);
    story.own.retain(|one| one.id != version.id);
    story.own.push(version.clone());
    version
}

#[test]
fn what_was_hidden_and_then_deleted_stays_hidden() {
    let without = || Piece {
        sections: Vec::new(),
        ..marta(Reader::Everyone)
    };
    // The AI's version holds from 102 on. On the other branch the person hid the
    // section, and then deleted it.
    let mut story = hidden();
    story.own.pop();
    edited(&mut story, &[101], marta(Reader::Nobody), 40);
    let gone =
        |version: &OwnPiece| -> Vec<Reader> { version.gone.iter().map(|one| one.reader).collect() };
    assert_eq!(
        gone(&edited(&mut story, &[101], without(), 41)),
        [Reader::Nobody]
    );
    assert_eq!(reader_of(&story), Reader::Nobody);
    // Also after more was changed, here or where an AI's version without it holds.
    let bold = Piece {
        name: "Marta the Bold".to_owned().into(),
        ..without()
    };
    edited(&mut story, &[101], bold, 41);
    assert_eq!(reader_of(&story), Reader::Nobody);
    let mut later = own(30, without(), OwnKind::Character, Some(103));
    later.turn = 3;
    story.own.push(by_ai(later));
    let above = edited(&mut story, &[101, 102, 103], without(), 42);
    assert_eq!((above.id, gone(&above)), (id(42), vec![Reader::Nobody]));
    assert_eq!(reader_of_marta_at(&mut story, &[101, 102]), Reader::Nobody);

    // Whoever puts it in again has said something new.
    let back = edited(&mut story, &[101], marta(Reader::Everyone), 41);
    assert_eq!(gone(&back), []);
    assert_eq!(
        reader_of_marta_at(&mut story, &[101, 102]),
        Reader::Everyone
    );
    // An older version that had it as gone does not take that back.
    let above = edited(&mut story, &[101, 102, 103], without(), 42);
    assert_eq!(gone(&above), []);
}

#[test]
fn what_the_original_hides_is_not_forgotten_when_the_person_deletes_it_here() {
    let mut story = hidden();
    story.own.pop();
    story.characters[1] = marta(Reader::Narrator);
    let without = Piece {
        sections: Vec::new(),
        ..marta(Reader::Everyone)
    };
    let version = edited(&mut story, &[101], without, 41);
    assert_eq!(version.gone[0].reader, Reader::Narrator);
    assert_eq!(
        reader_of_marta_at(&mut story, &[101, 102]),
        Reader::Narrator
    );
}

#[test]
fn what_is_gone_is_only_for_a_persons_version_and_has_a_limit() {
    let gone = |number| GoneSection {
        id: id(number),
        reader: Reader::Nobody,
    };
    let mut version = quay(20, None);
    version.gone = (0..400).map(gone).collect();
    assert_eq!(version.check(), Ok(()));
    assert!(by_ai(version.clone()).check().is_err());
    // What nothing has any more makes room.
    let edit = OwnEdit {
        piece: piece(QUAY, "Quay"),
        what: OwnKind::Lore,
        book: Some(id(BOOK)),
        own_picture: false,
        original: None,
        id: id(40),
        change: id(41),
        now: 5,
    };
    let mut other = by_ai(quay(21, Some(102)));
    other.now = OwnContent::Piece(Box::new(Piece {
        drafted_from_private: true,
        drafted_from_outside: true,
        ..piece_with(QUAY, 7)
    }));
    let mut full = version.clone();
    full.now = OwnContent::Piece(Box::new(piece_with(QUAY, 1000)));
    let edited = edit_own(&[], &[full, other], edit).unwrap();
    assert_eq!(edited.gone, [gone(7), gone(1000)]);

    version.gone.push(gone(500));
    assert!(version.check().is_err());
    version.gone.truncate(2);
    version.gone[1] = version.gone[0];
    assert!(version.check().is_err());
}

fn piece_with(number: u128, hidden: u128) -> Piece {
    let mut piece = piece(number, "Quay");
    piece.sections = vec![section(hidden, "Cellar", "Wet.", Reader::Nobody)];
    piece
}

fn reader_of_marta_at(story: &mut WithOwn, messages: &[u128]) -> Reader {
    story.branch = branch(messages);
    reader_of(story)
}

#[test]
fn of_two_devices_the_last_one_that_wrote_says_who_may_read() {
    let mut story = hidden();
    let who = OwnKind::Character;
    let mut other = own(22, marta(Reader::Narrator), who, None);
    other.written = 50;
    story.own.push(other);
    // A version from before that hides more goes on hiding it where it holds.
    assert_eq!(reader_of(&story), Reader::Nobody);
    story.branch = branch(&[101]);
    assert_eq!(reader_of(&story), Reader::Narrator);
    // It does not matter which of them is read first.
    story.own.reverse();
    assert_eq!(reader_of(&story), Reader::Narrator);
}

#[test]
fn a_spoiler_stays_one_and_lore_of_the_story_is_limited_too() {
    let mut story = story();
    let mut quay = piece(QUAY, "Quay");
    quay.spoiler = true;
    story.own = vec![own(20, quay, OwnKind::Lore, Some(102))];
    story.branch = branch(&[101]);
    assert!(pieces_here(&story).books[0].pieces[0].spoiler);
}

#[test]
fn a_copy_of_a_deleted_original_sets_no_limit_until_the_person_changes_it() {
    let mut story = hidden();
    let original = marta(Reader::Everyone);
    let mut copy = own(40, original.clone(), OwnKind::Character, None);
    copy.turn = 0;
    copy.own_picture = true;
    copy.original = Some(print_of(&original));
    story.characters.remove(1);
    story.own.push(copy);
    story.branch = branch(&[101]);
    let of_marta = |story: &WithOwn| {
        let here = pieces_here(story);
        let marta = here.characters.iter().find(|one| one.id == id(MARTA));
        marta.unwrap().sections[0].reader
    };
    // It was written after the person had hidden the section.
    assert_eq!(of_marta(&story), Reader::Nobody);
    story.own[2].now = OwnContent::Piece(Box::new(marta(Reader::Narrator)));
    assert_eq!(of_marta(&story), Reader::Narrator);
}

#[test]
fn an_ai_shows_no_more_than_the_original_does() {
    let mut story = hidden();
    let of_marta = |story: &WithOwn| {
        let here = pieces_here(story);
        let marta = here.characters.iter().find(|one| one.id == id(MARTA));
        marta.unwrap().sections[0].reader
    };
    // The person hid it, and then changed the original too. Their version is gone, and
    // the AI's still holds on this branch.
    let mine = story.own.remove(1);
    let original = marta(Reader::Nobody);
    story.characters[1] = original.clone();
    assert_eq!(pieces_here(&story).holding[0].version, id(20));
    assert_eq!(of_marta(&story), Reader::Nobody);
    story.characters[1].sections[0].reader = Reader::Everyone;
    assert_eq!(of_marta(&story), Reader::Everyone);
    // The same when the original is deleted and only its copy is left.
    let mut copy = own(40, original.clone(), OwnKind::Character, None);
    copy.turn = 0;
    copy.original = Some(print_of(&original));
    story.characters.remove(1);
    story.own.push(copy);
    assert_eq!(pieces_here(&story).holding[0].version, id(20));
    assert_eq!(of_marta(&story), Reader::Nobody);
    // What the person opens up in this story is open.
    let mut open = mine;
    open.now = OwnContent::Piece(Box::new(marta(Reader::Everyone)));
    story.own.push(open);
    assert_eq!(of_marta(&story), Reader::Everyone);
    story.characters.insert(1, original);
    assert_eq!(of_marta(&story), Reader::Everyone);
}

#[test]
fn whoever_is_the_same_as_somebody_young_leaves_as_young() {
    for (marta, osric) in [(15, 30), (30, 15)] {
        let mut story = story();
        story.giving = true;
        story.characters[1].age = Some(marta);
        story.characters[2].age = Some(osric);
        story.own = vec![same(20, MARTA, OSRIC, OwnKind::Character, None)];
        let here = pieces_here(&story);
        let osric = here.characters.iter().find(|one| one.id == id(OSRIC));
        assert_eq!(osric.unwrap().age, Some(15));
    }
    // People can stand in a lorebook as well.
    for (quay, other, end) in [
        (15, 30, HARBOUR),
        (30, 15, HARBOUR),
        (15, 30, MARTA),
        (30, 15, MARTA),
    ] {
        let mut story = story();
        story.giving = true;
        for one in &mut story.books[0].pieces {
            one.age = Some(if one.id == id(QUAY) { quay } else { other });
        }
        story.characters[1].age = Some(other);
        story.own = vec![same(20, QUAY, end, OwnKind::Lore, None)];
        let here = pieces_here(&story);
        let lore = here.books.iter().flat_map(|book| &book.pieces);
        let all: Vec<&Piece> = here.characters.iter().chain(lore).collect();
        assert!(all.iter().all(|one| one.id != id(QUAY)));
        let left = all.iter().find(|one| one.id == id(end));
        assert_eq!(left.unwrap().age, Some(15));
    }
    // The age that somebody had here before counts too.
    let mut story = story();
    story.giving = true;
    story.characters[2].age = Some(30);
    let mut young = piece(MARTA, "Marta");
    young.age = Some(15);
    let mut later = same(21, MARTA, OSRIC, OwnKind::Character, Some(102));
    later.turn = 2;
    story.own = vec![own(20, young, OwnKind::Character, None), later];
    let here = pieces_here(&story);
    let osric = here.characters.iter().find(|one| one.id == id(OSRIC));
    assert_eq!(osric.unwrap().age, Some(15));
}

#[test]
fn a_young_original_counts_when_something_leaves_the_story() {
    let mut story = story();
    let aged = |age| {
        let mut older = piece(MARTA, "Marta");
        older.age = age;
        older
    };
    let age = |story: &WithOwn| pieces_here(story).characters[0].age;
    story.characters[1].age = Some(16);
    story.own = vec![own(20, aged(Some(25)), OwnKind::Character, Some(101))];
    assert_eq!(age(&story), Some(25));
    story.giving = true;
    assert_eq!(age(&story), Some(16));
    story.own = vec![own(20, aged(None), OwnKind::Character, Some(101))];
    assert_eq!(age(&story), Some(16));

    // The original is gone, and what the story kept of it says the same.
    story.characters.remove(1);
    let mut kept = own(19, aged(Some(16)), OwnKind::Character, None);
    kept.turn = 0;
    story.own.push(kept);
    assert_eq!(age(&story), Some(16));
    story.own.pop();
    assert_eq!(age(&story), None);
}

/// 101, then 102 and 103 in a row, and 104 beside 102.
fn before(own: Vec<OwnPiece>) -> OwnBefore {
    let step = |number, after: Option<u128>| TreeStep {
        id: id(number),
        after: after.map(id),
        revision: 0,
        hidden: false,
    };
    OwnBefore {
        messages: vec![
            step(103, Some(102)),
            step(101, None),
            step(102, Some(101)),
            step(104, Some(101)),
        ],
        own,
        personas: vec![id(PERSONA)],
    }
}

fn quay(number: u128, from: Option<u128>) -> OwnPiece {
    own(number, piece(QUAY, "Quay"), OwnKind::Lore, from)
}

#[test]
fn a_new_version_gets_the_next_turn() {
    let mut old = quay(20, None);
    old.turn = 4;
    let before = before(vec![old.clone()]);
    let made = add_own(&before, vec![quay(21, Some(102)), quay(22, Some(102))]).unwrap();
    let turns: Vec<u32> = made.save.iter().map(|one| one.turn).collect();
    assert_eq!((turns, made.remove.len()), (vec![5, 6], 0));
    // A person writes into one that is there. An AI never does.
    assert_eq!(
        add_own(&before, vec![quay(20, None)]).unwrap().save[0].turn,
        4
    );
    assert!(add_own(&before, vec![by_ai(quay(20, None))]).is_err());
    assert!(add_own(&before, vec![quay(21, Some(999))]).is_err());
}

#[test]
fn chains_and_personas_are_refused() {
    let lore = OwnKind::Lore;
    let there = before(vec![same(20, QUAY, HARBOUR, lore, Some(102))]);
    let add = |version| add_own(&there, vec![version]).is_ok();
    assert!(!add(same(21, 8, QUAY, lore, Some(103))));
    assert!(!add(same(21, HARBOUR, 8, lore, Some(103))));
    assert!(!add(same(21, HARBOUR, QUAY, lore, Some(103))));
    assert!(!add(same(21, 8, PERSONA, lore, Some(103))));
    assert!(!add(same(21, PERSONA, 8, lore, Some(103))));
    assert!(add(same(21, 8, HARBOUR, lore, Some(103))));
    // On another branch it is not another piece.
    assert!(add(same(21, 8, QUAY, lore, Some(104))));
}

#[test]
fn an_ais_oldest_go_first_and_never_one_that_holds() {
    let most = u128::from(OWN_LIMITS.of_piece);
    let mut all: Vec<OwnPiece> = (0..most).map(|n| by_ai(quay(200 + n, None))).collect();
    for (at, version) in all.iter_mut().enumerate() {
        version.turn = u32::try_from(at).unwrap() + 1;
    }
    // The oldest by the clock holds at the end of the other branch.
    all[0].from = Some(id(104));
    let made = add_own(&before(all.clone()), vec![quay(21, Some(102))]).unwrap();
    assert_eq!(made.remove, [id(201)]);

    // By this one a line from a memory is told from the words of whoever wrote on it.
    let line = |version: &mut OwnPiece| {
        let OwnContent::Piece(piece) = &mut version.now else {
            panic!();
        };
        let text = "Stone.\nSince then: It is under water.";
        piece.sections = vec![section(77, "About", text, Reader::Everyone)];
    };
    let mut kept = all.clone();
    line(&mut kept[1]);
    kept[1].did = Some(OwnChange::Updated);
    let mut theirs = quay(21, Some(102));
    line(&mut theirs);
    let made = add_own(&before(kept), vec![theirs]).unwrap();
    assert_eq!(made.remove, [id(202)]);

    // A person's own never go by themselves.
    for version in &mut all {
        version.by = OwnBy::Person;
    }
    let refused = add_own(&before(all), vec![quay(21, Some(102))]);
    let most = OWN_LIMITS.of_piece;
    let part = StoryPart::Own;
    assert_eq!(refused.err(), Some(StoryProblem::TooMany { part, most }));
}

#[test]
fn a_person_writes_into_what_holds() {
    let edit = |name: &str| OwnEdit {
        piece: Piece {
            picture: Some(id(50)),
            ..piece(QUAY, name)
        },
        what: OwnKind::Lore,
        book: Some(id(BOOK)),
        own_picture: false,
        original: Some(piece(QUAY, "Quay")),
        id: id(40),
        change: id(41),
        now: 5,
    };
    let mut first = edit_own(&branch(&[101]), &[], edit("Wet quay")).unwrap();
    assert_eq!(
        (first.id, first.from, first.check()),
        (id(40), None, Ok(()))
    );
    assert_eq!(first.original, Some(print_of(&piece(QUAY, "Quay"))));
    assert_eq!(first.piece_now().unwrap().picture, None);

    first.id = id(39);
    let mut ai = by_ai(quay(20, Some(101)));
    ai.did = Some(OwnChange::Updated);
    ai.because = vec![Because {
        message: id(101),
        revision: 0,
    }];
    let all = [first, ai];
    let theirs = edit_own(&branch(&[101]), &all, edit("Dry quay")).unwrap();
    assert_eq!(
        (theirs.id, theirs.change, theirs.from),
        (id(40), id(41), Some(id(101)))
    );
    assert_eq!((theirs.by, theirs.did), (OwnBy::Person, None));
    assert!(theirs.because.is_empty() && theirs.check().is_ok());
    // An AI wrote some of it after reading the story.
    let now = theirs.piece_now().unwrap();
    assert!(now.drafted_from_private && now.drafted_from_outside);
    // Before that message it is the older one, which is theirs already.
    let again = edit_own(&[], &all, edit("Dry quay")).unwrap();
    assert_eq!(again.id, all[0].id);

    let joined = [same(20, QUAY, HARBOUR, OwnKind::Lore, None)];
    assert!(edit_own(&[], &joined, edit("x")).is_none());
}

#[test]
fn a_change_counts_as_the_last_one_also_when_the_clock_is_behind() {
    let edit = |piece: Piece| OwnEdit {
        piece,
        what: OwnKind::Lore,
        book: Some(id(BOOK)),
        own_picture: false,
        original: None,
        id: id(40),
        change: id(41),
        now: 5,
    };
    // Written on another device, on a branch that is not on screen.
    let mut other = quay(20, Some(101));
    other.written = 900;
    let secret = Piece {
        spoiler: true,
        ..piece(QUAY, "Quay")
    };
    let all = [other];
    let hidden = edit_own(&[], &all, edit(secret)).unwrap();
    assert_eq!((hidden.id, hidden.written), (id(40), 901));

    // The same version again, and what an AI wrote does not matter.
    let mut ai = by_ai(quay(21, None));
    ai.written = 5000;
    let all = [all[0].clone(), hidden, ai];
    let again = edit_own(&[], &all, edit(piece(QUAY, "Quay"))).unwrap();
    assert_eq!((again.id, again.written), (id(40), 902));

    let first = edit_own(&[], &[], edit(piece(QUAY, "Quay"))).unwrap();
    assert_eq!(first.written, 5);
}

#[test]
fn a_story_keeps_what_is_deleted() {
    let leaving = || Leaving {
        piece: Piece {
            picture: Some(id(60)),
            ..piece(QUAY, "Quay")
        },
        what: OwnKind::Lore,
        book: Some(id(BOOK)),
        look_back: Some(9),
        id: id(40),
    };
    let ai = by_ai(own(20, piece(QUAY, "Burnt quay"), OwnKind::Lore, None));
    let kept = keep_originals(&before(vec![ai.clone()]), vec![leaving()], 5).unwrap();
    let version = &kept.save[0];
    assert_eq!((version.turn, version.check()), (0, Ok(())));
    let look_back = version.piece_now().unwrap().usage.words.look_back;
    assert_eq!(look_back, Some(9));

    let mut story = story();
    story.books.clear();
    story.own = vec![ai.clone(), version.clone()];
    let here = pieces_here(&story);
    assert_eq!(here.books[0].book.id, id(BOOK));
    let quay = &here.books[0].pieces[0];
    assert_eq!(quay.name.expose(), "Burnt quay");
    assert_eq!(quay.picture, Some(id(60)));

    let again = before(vec![ai.clone(), version.clone()]);
    let twice = |leaving| keep_originals(&again, vec![leaving], 6).unwrap();
    assert!(twice(leaving()).save.is_empty());

    // The original has changed since that first try, which could not delete it.
    let mut newer = leaving();
    newer.piece.name = "New quay".to_owned().into();
    newer.id = id(41);
    let anew = twice(newer.clone());
    assert_eq!((anew.save.len(), anew.save[0].id), (1, id(41)));
    assert_eq!(anew.remove, [version.id]);

    // What the person has changed in the copy is theirs.
    let mut theirs = version.clone();
    theirs.now = OwnContent::Piece(Box::new(piece(QUAY, "My quay")));
    let mine = keep_originals(&before(vec![ai, theirs]), vec![newer], 6).unwrap();
    assert!(mine.save.is_empty() && mine.remove.is_empty());
}

#[test]
fn a_fingerprint_changes_with_the_content_only() {
    let mut quay = piece(QUAY, "Quay");
    let first = print_of(&quay);
    assert_eq!(first.len(), 64);
    quay.sections = vec![section(9, "Smell", "Tar.", Reader::Everyone)];
    let second = print_of(&quay);
    assert_ne!(first, second);
    quay.sections[0].text = "Salt.".to_owned().into();
    assert_ne!(print_of(&quay), second);
    assert_eq!(print_of(&piece(QUAY, "Quay")), first);
}

fn short(number: u128, of: &str, by: OwnBy) -> OwnPiece {
    let mut version = own(number, piece(QUAY, "Quay"), OwnKind::Lore, None);
    version.book = None;
    version.turn = 0;
    version.by = by;
    version.did = (by == OwnBy::Ai).then_some(OwnChange::Shortened);
    version.now = OwnContent::Short(ShortForm {
        section: Some(id(60)),
        text: format!("short {number}").into(),
        of: print_of_text(of),
        off: false,
    });
    version
}

fn with_section(text: &str) -> WithOwn {
    let mut story = story();
    story.books[0].pieces[0].sections = vec![section(60, "Look", text, Reader::Everyone)];
    story
}

fn shorts(story: &WithOwn) -> Vec<String> {
    let here = pieces_here(story).short;
    here.iter().map(|one| one.text.expose().clone()).collect()
}

#[test]
fn a_short_form_counts_only_for_the_text_it_was_made_from() {
    let mut story = with_section("Long words");
    story.own = vec![short(20, "Long words", OwnBy::Ai)];
    let here = pieces_here(&story);
    assert_eq!(shorts(&story), ["short 20"]);
    // It is no version: the piece is still the original.
    assert!(here.holding.is_empty() && here.same.is_empty());
    assert_eq!(here.books, story.books);

    let changed = with_section("Other words");
    let changed = WithOwn {
        own: story.own.clone(),
        ..changed
    };
    assert_eq!(shorts(&changed), [""; 0]);
    // Nothing of it leaves the story.
    story.giving = true;
    assert_eq!(shorts(&story), [""; 0]);
}

#[test]
fn a_persons_short_form_counts_before_an_ais_and_can_be_off() {
    let mut story = with_section("Long words");
    let mut mine = short(20, "Long words", OwnBy::Person);
    story.own = vec![mine.clone(), short(21, "Long words", OwnBy::Ai)];
    assert_eq!(shorts(&story), ["short 20"]);
    let OwnContent::Short(form) = &mut mine.now else {
        unreachable!()
    };
    form.off = true;
    story.own[0] = mine;
    assert_eq!(shorts(&story), [""; 0]);
}

#[test]
fn a_short_form_that_was_taken_back_stays_away() {
    let mut story = with_section("Long words");
    story.own = vec![short(20, "Long words", OwnBy::Ai)];
    story.own = settle_change(&before(story.own), id(920), false)
        .unwrap()
        .save;
    assert_eq!(shorts(&story), [""; 0]);
    // No AI writes it again, but the person can.
    let known = before(story.own.clone());
    assert!(add_own(&known, vec![short(21, "Long words", OwnBy::Ai)]).is_err());
    let mine = add_own(&known, vec![short(22, "Long words", OwnBy::Person)]).unwrap();
    assert_eq!(mine.remove, [id(20)]);
    story.own = settle_change(&known, id(920), true).unwrap().save;
    assert_eq!(shorts(&story), ["short 20"]);
    // Two devices: the person's own words are not pushed aside.
    let both = [known.own, mine.save].concat();
    assert!(settle_change(&before(both), id(920), true).is_err());
}

#[test]
fn a_new_short_form_takes_the_place_of_the_old_one() {
    let ai = |number, of: &str| short(number, of, OwnBy::Ai);
    let writes = add_own(&before(vec![ai(20, "a")]), vec![ai(21, "a")]).unwrap();
    assert_eq!((writes.remove, writes.save[0].turn), (vec![id(20)], 0));

    // Four states of a text at most.
    let old = vec![ai(20, "a"), ai(21, "b"), ai(22, "c"), ai(23, "d")];
    let writes = add_own(&before(old), vec![ai(24, "e")]).unwrap();
    assert_eq!(writes.remove, [id(20)]);

    // What the person wrote or switched off, no AI replaces.
    let mine = before(vec![short(20, "a", OwnBy::Person)]);
    let refused = add_own(&mine, vec![ai(21, "a")]);
    let part = StoryPart::Own;
    assert_eq!(refused, Err(StoryProblem::Repeated { part }));

    // It can't turn into a version, and does not count among them.
    let mut version = quay(20, None);
    version.by = OwnBy::Person;
    assert!(add_own(&mine, vec![version]).is_err());
    let writes = add_own(&mine, vec![quay(30, None)]).unwrap();
    assert_eq!(writes.save[0].turn, 1);
}

#[test]
fn a_short_form_is_checked() {
    let good = short(20, "a", OwnBy::Ai);
    assert_eq!(good.check(), Ok(()));
    let mut from = good.clone();
    from.from = Some(id(101));
    let mut memory = good.clone();
    memory.what = OwnKind::Memory;
    let mut version = quay(21, None);
    version.what = OwnKind::Memory;
    version.book = None;
    for bad in [from, memory.clone(), version] {
        assert!(bad.check().is_err());
    }
    let OwnContent::Short(form) = &mut memory.now else {
        unreachable!()
    };
    form.section = None;
    assert_eq!(memory.check(), Ok(()));
}

#[test]
fn the_ledger_of_two_who_are_the_same_is_one() {
    let mut story = story();
    let start = |whose, now: &str| serde_json::json!({ "whose": id(whose), "line": "feeling", "now": now, "secret": false, "by_hand": true });
    let kept =
        |whose, how: &str| serde_json::json!({ "whose": id(whose), "line": "feeling", "how": how });
    story.roleplay.ledger = serde_json::from_value(serde_json::json!({
        "starts": [start(OSRIC, "calm"), start(MARTA, "angry")],
        "kept": [kept(MARTA, "locked"), kept(OSRIC, "removed")],
    }))
    .unwrap();
    story.own = vec![same(20, MARTA, OSRIC, OwnKind::Character, None)];
    let ledger = pieces_here(&story).roleplay.ledger;
    assert!(ledger.starts.iter().all(|one| one.whose == id(OSRIC)));
    let last = ledger.starts.last().unwrap().now.as_ref();
    assert_eq!(serde_json::to_value(last).unwrap(), "calm");
    assert_eq!(ledger.kept.len(), 1);
    assert_eq!(ledger.kept[0].how, Kept::Removed);
}

#[test]
fn what_an_ai_did_is_taken_back_and_brought_back() {
    let quay_in = |story: &WithOwn| {
        let here = pieces_here(story);
        let quay = here.books[0].pieces.iter().find(|one| one.id == id(QUAY));
        quay.unwrap().name.expose().clone()
    };
    let version = |number, name: &str, turn| {
        let mut version = own(number, piece(QUAY, name), OwnKind::Lore, Some(102));
        version.turn = turn;
        version
    };
    let mut story = story();
    story.own = vec![
        by_ai(version(20, "Burnt quay", 1)),
        version(21, "Old quay", 2),
    ];
    let settle = |story: &mut WithOwn, holds| {
        let writes = settle_change(&before(story.own.clone()), id(920), holds)?;
        assert!(writes.remove.is_empty());
        for new in writes.save {
            assert_eq!(new.check(), Ok(()));
            story.own.retain(|one| one.id != new.id);
            story.own.push(new);
        }
        Ok::<_, StoryProblem>(())
    };
    settle(&mut story, false).unwrap();
    assert_eq!(quay_in(&story), "Old quay");
    story.own.retain(|one| one.by == OwnBy::Ai);
    assert_eq!(quay_in(&story), "Quay");
    // Brought back, it stands above what came later.
    story.own.push(version(21, "Old quay", 2));
    settle(&mut story, true).unwrap();
    assert_eq!(quay_in(&story), "Burnt quay");
    // Twice changes nothing, and what a person did is no such change.
    let twice = settle_change(&before(story.own.clone()), id(920), true).unwrap();
    assert!(twice.save.is_empty());
    assert!(settle_change(&before(story.own), id(921), false).is_err());
}

#[test]
fn a_suggestion_changes_nothing_until_a_yes() {
    let mut story = story();
    let mut idea = same(20, OSRIC, MARTA, OwnKind::Character, None);
    idea.state = OwnState::Waits;
    let writes = add_own(&before(Vec::new()), vec![idea]).unwrap();
    story.own = writes.save;
    assert!(pieces_here(&story).same.is_empty());

    let yes = settle_change(&before(story.own.clone()), id(920), true).unwrap();
    story.own = yes.save;
    assert_eq!(pieces_here(&story).same.len(), 1);

    // It cannot be true any more if the other turned out to be somebody too.
    let mut late = same(20, OSRIC, MARTA, OwnKind::Character, None);
    late.state = OwnState::Waits;
    let other = same(21, MARTA, HARBOUR, OwnKind::Character, None);
    let part = StoryPart::Own;
    let refused = settle_change(&before(vec![late, other]), id(920), true);
    assert_eq!(refused.err(), Some(StoryProblem::Repeated { part }));

    let mut theirs = own(22, piece(OSRIC, "Osric"), OwnKind::Character, None);
    theirs.state = OwnState::Undone;
    assert!(theirs.check().is_err(), "only an AI's");
}

#[test]
fn what_is_the_same_in_every_story_stands_only_on_the_original() {
    let mut story = story();
    let print = print_of(&story.characters[0]);
    with_wishes(&mut story.characters[0], "a letter");
    story.characters[0].for_story = true;
    story.characters[0].shipped = true;
    story.characters[0].made = Some(4_242_424_242);
    let original = story.characters[0].clone();
    // A change to them says nothing about the story's own version.
    assert_eq!(print_of(&original), print);

    let mut here = original.clone();
    here.name = "Captain Sam".to_owned().into();
    with_wishes(&mut here, "something else");
    let edit = OwnEdit {
        piece: here.clone(),
        what: OwnKind::Persona,
        book: None,
        own_picture: false,
        original: Some(original.clone()),
        id: id(40),
        change: id(41),
        now: 5,
    };
    let edited = edit_own(&story.branch, &[], edit).unwrap();
    let saved = add_own(&before(Vec::new()), vec![edited]).unwrap().save;
    let bare = |version: &OwnPiece| {
        let piece = version.piece_now().unwrap();
        piece.limits.is_empty() && piece.wishes.is_empty() && !piece.for_story
    };
    assert!(bare(&saved[0]));

    let persona = |story: &WithOwn| {
        let here = pieces_here(story).characters;
        here.into_iter().find(|one| one.id == id(PERSONA)).unwrap()
    };
    // Also if a version holds some, whoever wrote it.
    for now in [saved[0].clone(), own(20, here, OwnKind::Persona, None)] {
        story.own = vec![now];
        let sam = persona(&story);
        assert_eq!(sam.name.expose(), "Captain Sam");
        assert!(!sam.limits.is_empty() && !sam.wishes.is_empty());
        assert_eq!(
            (&sam.limits, &sam.wishes),
            (&original.limits, &original.wishes)
        );
        assert!(sam.for_story);
    }
}

#[test]
fn the_limits_of_a_deleted_persona_stay_and_its_wishes_go() {
    let mut story = story();
    with_wishes(&mut story.characters[0], "a letter");
    let mut original = story.characters.remove(0);
    let limits = original.limits.clone();
    let persona = |own: &[OwnPiece]| {
        let mut story = story.clone();
        story.own = own.to_vec();
        let here = pieces_here(&story).characters;
        here.into_iter().find(|one| one.id == id(PERSONA)).unwrap()
    };
    let leave = |own: &[OwnPiece], piece: &Piece, number| {
        let leaving = Leaving {
            piece: piece.clone(),
            what: OwnKind::Persona,
            book: None,
            look_back: None,
            id: id(number),
        };
        keep_originals(&before(own.to_vec()), vec![leaving], 6).unwrap()
    };
    let changed = |own: &[OwnPiece], name: &str| {
        let mut piece = persona(own);
        piece.name = name.to_owned().into();
        // What comes in does not count.
        with_wishes(&mut piece, "something else");
        let edit = OwnEdit {
            piece,
            what: OwnKind::Persona,
            book: None,
            own_picture: false,
            original: None,
            id: id(50),
            change: id(51),
            now: 7,
        };
        let version = edit_own(&story.branch, own, edit).unwrap();
        add_own(&before(own.to_vec()), vec![version]).unwrap().save
    };

    let kept = leave(&[], &original, 40).save;
    assert!(kept[0].piece_now().unwrap().wishes.is_empty());
    let sam = persona(&kept);
    assert!(!sam.limits.is_empty() && sam.limits == limits && sam.wishes.is_empty());

    // Changed in the story afterwards, and once more.
    let once = changed(&kept, "Captain Sam");
    let twice = changed(&once, "Old Sam");
    assert_eq!((twice.len(), twice[0].id), (1, id(40)));
    let sam = persona(&twice);
    assert_eq!(
        (sam.name.expose().as_str(), &sam.limits),
        ("Old Sam", &limits)
    );
    assert!(sam.wishes.is_empty());

    // Changed there before it was deleted: the story's version stands above.
    let mine = own(20, piece(PERSONA, "Captain Sam"), OwnKind::Persona, None);
    let mut both = vec![mine];
    both.extend(leave(&both, &original, 40).save);
    let sam = persona(&both);
    assert_eq!(
        (sam.name.expose().as_str(), &sam.limits),
        ("Captain Sam", &limits)
    );
    let again = changed(&both, "Old Sam");
    assert!(again[0].id == id(20) && again[0].piece_now().unwrap().limits.is_empty());

    // No other version says what they are.
    let mut other = piece(PERSONA, "Sam");
    with_wishes(&mut other, "something else");
    let other = own(21, other, OwnKind::Persona, None);
    assert!(persona(std::slice::from_ref(&other)).limits.is_empty());
    assert_eq!(persona(&[other, kept[0].clone()]).limits, limits);

    // A first try could not delete it, and its limits have changed since.
    original.limits[0].text = "a new limit".to_owned().into();
    for tried in [&kept, &twice] {
        let second = leave(tried, &original, 41);
        assert!(second.remove.is_empty());
        assert_eq!((second.save.len(), second.save[0].id), (1, id(40)));
        assert_eq!(persona(&second.save).limits, original.limits);
        assert_eq!(persona(&second.save).name, persona(tried).name);
        assert!(leave(&second.save, &original, 42).save.is_empty());
    }
}

#[test]
fn an_event_that_brings_out_a_secret_says_what_that_is_now() {
    let mut story = story();
    let mut osric = piece(OSRIC, "Osric");
    osric.sections = vec![section(
        41,
        "x",
        "{{char}} is a duke. {{// Mine.}}",
        Reader::Character,
    )];
    story.characters[2] = osric;
    let event = &mut story.books[0].pieces[0];
    event.name = "He is a baker".to_owned().into();
    event.summary = "He is a baker.".to_owned().into();
    event.sections = vec![section(61, "x", "He is a baker.", Reader::Narrator)];
    event.plan = Some(Plan {
        starts: Vec::new(),
        lasts: None,
        outcomes: Vec::new(),
        again: Again::Never,
        reveals: Some(Reveals {
            piece: id(OSRIC),
            section: id(41),
        }),
    });

    let said = |story: &WithOwn| {
        let here = pieces_here(story);
        let event = &here.books[0].pieces[0];
        assert!(!format!("{:?}", serde_json::to_string(event)).contains("baker"));
        assert_eq!(event.name.expose(), "A secret");
        let texts = event.sections.iter();
        let texts = texts.map(|one| (one.reader, one.text.expose().clone()));
        (!has_no_secret(event), texts.collect::<Vec<_>>())
    };
    let told = |text: &str| (true, vec![(Reader::Narrator, text.to_owned())]);
    let nothing = (false, Vec::new());
    assert_eq!(said(&story), told("Osric is a duke."));

    story.characters[2].sections[0].text = "He is a spy.".to_owned().into();
    assert_eq!(said(&story), told("He is a spy."));
    story.characters[2].sections[0].reader = Reader::Nobody;
    assert_eq!(said(&story), nothing);
    story.characters[2].sections[0] = section(41, "x", " {{// Mine.}} ", Reader::Character);
    assert_eq!(said(&story), nothing);
    story.characters[2].sections.clear();
    assert_eq!(said(&story), nothing);
}
