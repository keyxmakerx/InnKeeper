//! Records that are stored and cannot be read. One can say that somebody does not know a
//! memory, so it hides that memory and is never written over.

use super::*;

/// The first is the summary, so the lantern is "r1-2" and the boat "r1-3".
fn told_twice() -> (Book, Vec<Message>, Value) {
    let item = |title: &str, message: usize| {
        let mut item = fact(title, &format!("About the {title}."));
        item["messages"] = json!([message]);
        item
    };
    let said = answer(vec![item("Lantern", 3), item("Boat", 5)]);
    let chat = talk("a", 10);
    let mut book = Book::default();
    read(&mut book, "r1", &chat, 0, &said);
    book.set_knows("r1-2", Some("r1"), "teo", false);
    (book, chat, said)
}

fn knows(book: &Book, chat: &[Message], who: &str, title: &str) -> bool {
    let told = told(book, chat, who);
    told.iter().any(|line| line.starts_with(title))
}

#[test]
fn a_note_refuses_what_it_does_not_know() {
    let (book, ..) = told_twice();
    let note = serde_json::to_value(book.record("r1-2").unwrap()).unwrap();
    let opens = |note: &Value| serde_json::from_value::<Record>(note.clone()).is_ok();
    assert!(opens(&note));
    let mut field = note.clone();
    field["from_later"] = json!(1);
    assert!(!opens(&field));
    let mut word = note.clone();
    let link = |is: &str| {
        let link =
            json!({"memory": "r1-2", "other": "r1-3", "is": is, "by": "user", "state": "waits"});
        json!([link])
    };
    word["links"] = link("the_same");
    assert!(opens(&word));
    word["links"] = link("a_later_word");
    assert!(!opens(&word));
    let mut edit = note.clone();
    let wording = serde_json::to_value(wording("Lit.")).unwrap();
    edit["edits"] = json!([{"run": "r1", "wording": wording}]);
    assert!(opens(&edit));
    edit["edits"][0]["from_later"] = json!(1);
    assert!(!opens(&edit));
}

#[test]
fn a_memory_with_an_unreadable_note_is_told_to_the_narrator_only() {
    let (mut book, chat, _) = told_twice();
    let note = book.record("r1-2").unwrap();
    book.set_unreadable("r1-2".into(), true);
    for who in ["mara", "teo", "user"] {
        assert!(!knows(&book, &chat, who, "Lantern"), "{who}");
        assert!(knows(&book, &chat, who, "Boat"), "{who}");
    }
    assert!(knows(&book, &chat, "narrator", "Lantern"));

    // Nothing changes it, so nothing is written over the record.
    let runs = [book.record("r1")];
    let nothing = Touched::default();
    let memory = "r1-2";
    let run = Some("r1");
    assert_eq!(book.pin(memory, true), nothing);
    assert_eq!(book.lock(memory, true), nothing);
    assert_eq!(book.edit(memory, run, wording("Out.")), nothing);
    assert_eq!(book.drop_edit(memory, "r1"), nothing);
    assert_eq!(book.set_knows(memory, run, "teo", true), nothing);
    assert_eq!(book.tell(memory, "r1", "teo", true), nothing);
    assert_eq!(book.undo(memory, "r1", true), nothing);
    assert_eq!(book.undo_run("r1", true), nothing);
    assert_eq!(book.read_again("r1"), nothing);
    assert_eq!(book.accept_held("r1", memory), nothing);
    assert_eq!(book.dismiss_held("r1", memory), nothing);
    assert_eq!(book.record(memory), None);
    assert_eq!([book.record("r1")], runs);

    // An AI's change waits, as for one that is locked.
    let chat = [chat, talk("b", 10)].concat();
    let later = answer(vec![fact("Lantern", "It is out.")]);
    let outcome = read(&mut book, "r2", &chat, 10, &later);
    assert_eq!((outcome.updated, outcome.held), (0, 1));

    // Once it can be read, it counts again.
    book.put(note);
    assert!(knows(&book, &chat, "mara", "Lantern") && !knows(&book, &chat, "teo", "Lantern"));

    // The user can always delete it, and the record goes with it.
    book.set_unreadable("r1-2".into(), true);
    assert!(book.delete("r1-2").deleted.contains(&"r1-2".into()));
    assert!(!knows(&book, &chat, "narrator", "Lantern"));
}

#[test]
fn what_an_unreadable_round_said_is_not_told_again_to_whoever_was_taken_off() {
    let (mut book, chat, said) = told_twice();
    let (run, note) = (book.record("r1").unwrap(), book.record("r1-2").unwrap());
    book.set_unreadable("r1".into(), false);
    let mut one = book.clone();
    read(&mut one, "r2", &chat, 0, &said);
    assert!(knows(&one, &chat, "mara", "Lantern"));
    assert!(!knows(&one, &chat, "teo", "Lantern"));
    // Until the user says so.
    one.set_knows("r2-2", Some("r2"), "teo", true);
    assert!(knows(&one, &chat, "teo", "Lantern"));

    // With its note gone as well, nobody can say who was taken off. So the user is asked.
    for is_note in [true, false] {
        let mut both = book.clone();
        both.set_unreadable("r1-2".into(), is_note);
        let outcome = read(&mut both, "r2", &chat, 0, &said);
        assert!(outcome.claimed > 0);
        for who in ["mara", "teo", "user"] {
            assert!(!knows(&both, &chat, who, "Lantern"), "{who}");
        }
        both.tell("r2-2", "r2", "mara", true);
        assert!(knows(&both, &chat, "mara", "Lantern"));
        assert!(!knows(&both, &chat, "teo", "Lantern"));
    }

    // With all of it back, both say it only to those who may know.
    one = book;
    read(&mut one, "r2", &chat, 0, &said);
    one.put(run);
    one.put(note);
    assert!(!knows(&one, &chat, "teo", "Lantern"));
}

#[test]
fn a_wish_that_could_not_be_read_holds_once_it_can() {
    let (mut book, mut chat, said) = told_twice();
    let note = book.record("r1-2").unwrap();
    book.set_unreadable("r1-2".into(), true);
    // A message of the round is edited, so it is read again.
    chat[7].at.revision += 1;
    let outcome = read(&mut book, "r2", &chat, 0, &said);
    assert!(outcome.claimed > 0);
    for who in ["mara", "teo"] {
        assert!(!knows(&book, &chat, who, "Lantern"), "{who}");
        assert!(knows(&book, &chat, who, "Boat"), "{who}");
    }
    book.put(note);
    chat[8].at.revision += 1;
    read(&mut book, "r3", &chat, 0, &said);
    assert!(knows(&book, &chat, "mara", "Lantern"));
    assert!(!knows(&book, &chat, "teo", "Lantern"));
}
