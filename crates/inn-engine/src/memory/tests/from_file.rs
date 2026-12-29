//! A chat that was brought in from a file says nothing of who was there.

use super::*;

/// The user, Mara and Teodor talk in turns. Nobody noted who was there.
fn from_file(count: usize) -> Vec<Message> {
    let mut chat = talk("a", count);
    for (at, message) in chat.iter_mut().enumerate() {
        message.speaker = Some(["user", "mara", "teo"][at % 3].into());
        message.present.clear();
        message.everybody = true;
    }
    chat
}

/// The same as it was read until beta 7.
fn as_before(chat: &[Message]) -> Vec<Message> {
    let mut chat = chat.to_vec();
    for message in &mut chat {
        message.everybody = false;
    }
    chat
}

fn ids(run: &str) -> impl FnMut() -> String {
    let (run, mut id) = (run.to_owned(), 0);
    move || {
        id += 1;
        format!("{run}-{id}")
    }
}

fn reads(keeper: &mut Keeper, run: &str, due: std::ops::Range<usize>, said: &Value) -> String {
    let asked = keeper.ask(run.into(), due, &cast(), 12_000, 0).unwrap();
    keeper
        .answer(run, &said.to_string(), &cast(), ids(run))
        .unwrap();
    asked.request.user
}

/// The titles, and "scene" for a summary, of what somebody is told.
fn knows(keeper: &Keeper, who: &str) -> Vec<String> {
    let shown = keeper.shown();
    let known = shown.iter().filter(|memory| {
        let version = memory.versions.last().unwrap();
        version.wording.known_by.include(who)
    });
    let mut known: Vec<String> = known
        .map(|memory| match &memory.versions.last().unwrap().wording {
            one if one.title.is_empty() => "scene".to_owned(),
            one => one.title.clone(),
        })
        .collect();
    known.sort();
    known
}

fn found() -> Value {
    let item = |title: &str, known_by: Value| {
        let mut item = fact(title, &format!("About the {title}."));
        item["known_by"] = known_by;
        item["messages"] = json!([1, 2, 3]);
        item
    };
    answer(vec![
        item("Boat", json!(["Mara Venn", "Teodor", "Ilse"])),
        item("Gate", json!([])),
        item("Lantern", json!(["everyone"])),
        item("Oath", json!(["Mara Venn"])),
    ])
}

fn stored(keeper: &Keeper, ids: &[&str]) -> Vec<Record> {
    ids.iter().map(|id| keeper.record(id).unwrap()).collect()
}

#[test]
fn everybody_who_speaks_in_it_knows_what_it_tells() {
    let mut keeper = Keeper::default();
    keeper.set_chat(0, from_file(20), vec!["user".into()]);
    let request = reads(&mut keeper, "r1", 0..20, &found());
    assert_eq!(request.matches("(Present: ").count(), 1, "{request}");
    assert_eq!(knows(&keeper, "mara"), ["Boat", "Lantern", "Oath", "scene"]);
    assert_eq!(knows(&keeper, "teo"), ["Boat", "Lantern", "scene"]);
    // She joined later, and is only named in it.
    assert_eq!(knows(&keeper, "ilse"), [""; 0]);
}

#[test]
fn whoever_joins_later_is_not_told_of_it() {
    let mut keeper = Keeper::default();
    let mut chat = from_file(20);
    chat.extend(talk("b", 10));
    for message in &mut chat[20..] {
        message.present = vec!["user".into(), "mara".into(), "ilse".into()];
    }
    chat[24].speaker = Some("ilse".into());
    keeper.set_chat(0, chat, vec!["user".into()]);
    // The first round ends in the file, and the second one begins in it.
    reads(&mut keeper, "r1", 0..15, &found());
    reads(&mut keeper, "r2", 15..25, &answer(Vec::new()));
    reads(&mut keeper, "r3", 25..30, &answer(Vec::new()));
    let scenes = |who: &str| {
        let known = knows(&keeper, who).into_iter();
        known.filter(|title| title == "scene").count()
    };
    assert_eq!(["mara", "teo", "ilse"].map(scenes), [3, 1, 1]);
}

#[test]
fn what_was_read_before_is_known_to_them_without_another_reading() {
    let chat = from_file(20);
    let mut before = Keeper::default();
    before.set_chat(0, as_before(&chat), Vec::new());
    reads(&mut before, "r1", 0..20, &found());
    assert_eq!(knows(&before, "mara"), [""; 0]);
    // The user said that Teodor does not know of the boat.
    let no =
        json!({"type": "set_knows", "memory": "r1-2", "run": "r1", "who": "teo", "knows": false});
    before.act(serde_json::from_value(no).unwrap(), ids("new"));

    let records = stored(&before, &["r1", "r1-2"]);
    let mut late = Keeper::default();
    late.set_chat(0, chat.clone(), Vec::new());
    for record in records.clone() {
        late.put(record);
    }
    let mut keeper = Keeper::new(records);
    keeper.set_chat(0, chat.clone(), Vec::new());
    for keeper in [&late, &keeper] {
        // Of the gate and the lantern it can't be told whether nobody was meant.
        assert_eq!(knows(keeper, "mara"), ["Boat", "Oath", "scene"]);
        assert_eq!(knows(keeper, "teo"), ["scene"]);
        assert_eq!(knows(keeper, "ilse"), [""; 0]);
    }
    // No is still no after the next time.
    let again = Keeper::new(stored(&keeper, &["r1", "r1-2"]));
    let mut again = again;
    again.set_chat(0, chat, Vec::new());
    assert_eq!(knows(&again, "teo"), ["scene"]);
}

#[test]
fn a_joined_summary_from_before_is_known_to_them_too() {
    let chat = from_file(80);
    let mut before = Keeper::default();
    before.set_chat(0, as_before(&chat), Vec::new());
    for n in 0..40 {
        reads(
            &mut before,
            &format!("r{n:02}"),
            2 * n..2 * n + 2,
            &answer(Vec::new()),
        );
    }
    let asked = before.ask_to_condense("all".into(), &[], &[], 2_000, 8_000);
    assert!(asked.is_some());
    let said = json!({"scenes": [{"text": "From all."}]}).to_string();
    before.answer("all", &said, &cast(), ids("all")).unwrap();
    assert!(knows(&before, "teo").is_empty());

    let mut runs: Vec<String> = (0..40).map(|n| format!("r{n:02}")).collect();
    runs.push("all".into());
    let runs: Vec<&str> = runs.iter().map(String::as_str).collect();
    let mut keeper = Keeper::new(stored(&before, &runs));
    keeper.set_chat(0, chat, Vec::new());
    for who in ["user", "mara", "teo"] {
        assert_eq!(knows(&keeper, who).len(), 41, "{who}");
    }
    assert!(knows(&keeper, "ilse").is_empty());
}

#[test]
fn nothing_changes_where_it_was_noted_who_was_there() {
    let mut keeper = Keeper::default();
    let mut chat = from_file(6);
    chat.extend(talk("b", 20));
    keeper.set_chat(0, as_before(&chat), Vec::new());
    reads(&mut keeper, "r1", 6..26, &found());
    let record = stored(&keeper, &["r1"]);
    let mut again = Keeper::new(record.clone());
    again.set_chat(0, chat, Vec::new());
    assert!(stored(&again, &["r1"]) == record);
}

/// Teodor was taken off the first of ten summaries before they were joined. Gives what
/// was stored: the ten, the joined one, and the note that says so.
fn joined_without_teodor(chat: &[Message]) -> (Vec<Record>, Record) {
    let mut keeper = Keeper::default();
    keeper.set_chat(0, as_before(chat), Vec::new());
    for n in 0..40 {
        let due = 2 * n..2 * n + 2;
        reads(&mut keeper, &format!("r{n:02}"), due, &answer(Vec::new()));
    }
    let no =
        json!({"type": "set_knows", "memory": "r00-1", "run": "r00", "who": "teo", "knows": false});
    keeper.act(serde_json::from_value(no).unwrap(), ids("new"));
    let asked = keeper.ask_to_condense("all".into(), &[], &[], 2_000, 8_000);
    assert!(asked.is_some());
    let said = json!({"scenes": [{"text": "From all."}]}).to_string();
    keeper.answer("all", &said, &cast(), ids("all")).unwrap();
    let runs: Vec<String> = (0..40).map(|n| format!("r{n:02}")).collect();
    let mut runs: Vec<&str> = runs.iter().map(String::as_str).collect();
    runs.push("all");
    let records = stored(&keeper, &runs);
    let note = keeper.record("r00-1").unwrap();
    (records, note)
}

fn is_told(keeper: &Keeper, who: &str, memory: &str) -> bool {
    let shown = keeper.shown();
    let memory = shown.iter().find(|one| one.id == memory).unwrap();
    let version = memory.versions.last().unwrap();
    version.wording.known_by.include(who)
}

#[test]
fn a_no_that_arrives_after_the_joined_summary_counts_for_it() {
    let chat = from_file(80);
    let (records, note) = joined_without_teodor(&chat);
    // Another tab has the story open while they come, one by one.
    let mut keeper = Keeper::default();
    keeper.set_chat(0, chat, Vec::new());
    for record in records.into_iter().chain([note]) {
        keeper.put(record);
    }
    assert!(!is_told(&keeper, "teo", "r00-1"));
    assert!(!is_told(&keeper, "teo", "all-1"));
    assert!(is_told(&keeper, "teo", "r01-1"));
    assert!(is_told(&keeper, "mara", "all-1"));
}

#[test]
fn a_no_that_cannot_be_read_keeps_the_joined_summary_closed() {
    let chat = from_file(80);
    let (records, _) = joined_without_teodor(&chat);
    let mut keeper = Keeper::new(records.clone());
    keeper.set_unreadable("r00-1".into(), true);
    keeper.set_chat(0, chat.clone(), Vec::new());
    assert!(!is_told(&keeper, "teo", "all-1"));
    // Also if it breaks while the story is open.
    let mut keeper = Keeper::new(records);
    keeper.set_chat(0, chat, Vec::new());
    keeper.set_unreadable("r00-1".into(), true);
    assert!(!is_told(&keeper, "teo", "all-1"));
}

#[test]
fn whoever_speaks_only_on_another_branch_is_not_told_on_this_one() {
    let mut long = from_file(20);
    for (at, message) in long.iter_mut().enumerate() {
        message.speaker = Some(if at == 19 { "teo" } else { "mara" }.into());
    }
    let mut before = Keeper::default();
    before.set_chat(0, as_before(&long), Vec::new());
    reads(&mut before, "r1", 0..6, &found());
    let record = stored(&before, &["r1"]);
    let mut keeper = Keeper::new(record.clone());
    keeper.set_chat(0, long.clone(), Vec::new());
    assert_eq!(knows(&keeper, "teo"), ["Boat", "scene"]);
    keeper.set_chat(0, long[..10].to_vec(), Vec::new());
    assert_eq!(knows(&keeper, "teo"), [""; 0]);
    keeper.set_chat(0, as_before(&long), Vec::new());
    assert!(stored(&keeper, &["r1"]) == record);
}
