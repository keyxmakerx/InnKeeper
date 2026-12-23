//! The group splits up: Robin and Mara Venn are at the harbour, Teodor and Ilse at the
//! inn. Robin and Teodor are the personas.

use super::*;

const ALL: [&str; 4] = ["user", "mara", "teo", "ilse"];
const HARBOUR: [&str; 2] = ["user", "mara"];
const INN: [&str; 2] = ["teo", "ilse"];

fn say(id: &str, speaker: &str, present: &[&str]) -> Message {
    let mut message = message(id, speaker, present);
    // So that a prompt has a reason to look for things.
    message.text += " Mara Venn has the lantern.";
    // So that a round is full.
    message.text += &" Rain falls on the roof.".repeat(10);
    message
}

fn personas() -> Vec<String> {
    vec!["user".into(), "teo".into()]
}

/// `before` messages with everybody, and then `apart` more at the two places in turns:
/// h for the harbour, i for the inn.
fn split(before: usize, apart: usize) -> Vec<Message> {
    let mut chat: Vec<Message> = (0..before)
        .map(|n| say(&format!("a{n}"), "mara", &ALL))
        .collect();
    chat.extend((0..apart).map(|n| match n % 2 {
        0 => say(&format!("h{n}"), "mara", &HARBOUR),
        _ => say(&format!("i{n}"), "ilse", &INN),
    }));
    chat
}

fn ids(chat: &[Message], place: char) -> Vec<String> {
    let ids = chat.iter().map(|message| message.at.id.clone());
    ids.filter(|id| id.starts_with(place)).collect()
}

fn keeper(chat: &[Message]) -> Keeper {
    let mut keeper = Keeper::default();
    assert!(keeper.set_chat(0, chat.to_vec(), personas()));
    keeper
}

fn every(every: usize) -> Settings {
    Settings {
        every,
        leave: 0,
        ..Settings::default()
    }
}

/// Reads what is due. The request, and the ids of the messages in it.
fn round(keeper: &mut Keeper, run: &str, settings: &Settings) -> Option<(String, Vec<String>)> {
    let due = keeper.due(settings, 0)?;
    let asked = keeper.ask(run.into(), due, &cast(), 12_000, 0).unwrap();
    let new = asked.request.user.split("# New messages").nth(1).unwrap();
    let sent = numbered(new);
    let memories = sent.iter().map(|(number, id)| {
        json!({"kind": "item", "title": format!("Thing {id}"), "messages": [number],
            "text": format!("Fact {id}."), "about": ["Mara Venn"]})
    });
    let memories: Vec<Value> = memories.collect();
    let answer = json!({"scenes": [{"text": format!("Scene {run}.")}], "memories": memories});
    let mut n = 0;
    let new_id = || {
        n += 1;
        format!("{run}-{n}")
    };
    keeper
        .answer(run, &answer.to_string(), &cast(), new_id)
        .unwrap();
    Some((
        asked.request.user,
        sent.into_iter().map(|(_, id)| id).collect(),
    ))
}

/// The numbers and ids of the messages in a request.
fn numbered(new: &str) -> Vec<(usize, String)> {
    let lines = new.lines().filter_map(|line| {
        let (number, rest) = line.strip_prefix('[')?.split_once("] ")?;
        let (_, words) = rest.split_once("Words of ")?;
        Some((number.parse().ok()?, words.split('.').next()?.to_owned()))
    });
    lines.collect()
}

fn wanted(reader: MemoryReader, stage: &[&str], left_out: Vec<String>) -> Remembering {
    Remembering {
        reader,
        pieces: cast(),
        stage: stage.iter().map(|id| (*id).to_owned()).collect(),
        history_from: usize::MAX,
        left_out,
    }
}

/// How close each text of the whole story is, from its place and its key.
fn alike(keeper: &Keeper, close: impl Fn(usize, &str) -> f64) -> Vec<Likeness> {
    let texts = keeper.comparable().into_iter().enumerate();
    let alike = texts.map(|(at, text)| Likeness {
        close: vec![vec![close(at, &text.key); text.pieces.len()]],
        key: text.key,
    });
    alike.collect()
}

/// All that a prompt gets from memory. The messages from `from` on are in it anyway.
fn told_by(keeper: &Keeper, from: usize, wanted: &Remembering) -> String {
    let chosen = keeper.choose(wanted, 12_000).into_iter();
    let mut told: Vec<String> = chosen.map(|chosen| chosen.text).collect();
    let old = Remembering {
        history_from: from,
        ..wanted.clone()
    };
    // As if a model found all of it close, some more and some less.
    let old = keeper.recall(
        &old,
        &alike(keeper, |at, _| (at * 7 % 10) as f64 / 10.0),
        12_000,
    );
    told.extend(old.into_iter().map(|passage| passage.text));
    told.join("\n")
}

#[test]
fn each_place_is_read_by_itself_and_as_often_as_one() {
    let chat = split(4, 60);
    let mut keeper = keeper(&chat);
    let mut read: Vec<Vec<String>> = Vec::new();
    while let Some((request, sent)) = round(&mut keeper, &format!("r{}", read.len()), &every(10)) {
        let others = match sent.last().unwrap().starts_with('h') {
            true => 'i',
            false => 'h',
        };
        for id in ids(&chat, others) {
            assert!(!request.contains(&format!(" {id}.")), "{id} in {request}");
        }
        read.push(sent);
        assert!(read.len() < 12);
    }
    // Four and thirty messages at the one place, thirty at the other.
    assert!(read.len() <= 7, "{read:?}");
    let mut all: Vec<String> = read.concat();
    let sent = all.len();
    all.sort_unstable();
    all.dedup();
    assert_eq!(all.len(), sent, "one was read twice");
    // Less than a round waits at each place.
    assert!(sent > chat.len() - 20, "{read:?}");
}

#[test]
fn a_story_that_never_split_is_read_as_before() {
    // Who is there changes, and the persona stays.
    let mut chat = Vec::new();
    for n in 0..90 {
        let with = ["mara", "teo", "ilse"][n / 7 % 3];
        chat.push(say(&format!("a{n}"), with, &["user", with]));
    }
    let mut now = Keeper::default();
    now.set_chat(0, chat.clone(), vec!["user".into()]);
    let mut before = Keeper::default();
    before.set_chat(0, chat, Vec::new());
    for n in 0..8 {
        let run = format!("r{n}");
        let both = [&mut now, &mut before].map(|keeper| round(keeper, &run, &every(10)));
        assert!(both[0].is_some() && both[0] == both[1], "round {n}");
    }
}

#[test]
fn the_narrator_at_one_place_is_told_nothing_of_the_other() {
    let chat = split(10, 40);
    let mut keeper = keeper(&chat);
    let mut n = 0;
    while round(&mut keeper, &format!("r{n}"), &every(10)).is_some() {
        n += 1;
    }
    let places = [("h", "i", HARBOUR), ("i", "h", INN)];
    for (own, other, stage) in places {
        let out = ids(&chat, other.chars().next().unwrap());
        for reader in [
            MemoryReader::Narrator,
            MemoryReader::Character(stage[1].into()),
        ] {
            let told = told_by(
                &keeper,
                chat.len() - 2,
                &wanted(reader, &stage, out.clone()),
            );
            let has = |prefix: &str| {
                let mut words = told.split([' ', '.']);
                words.any(|word| {
                    let number = word.strip_prefix(prefix);
                    number.is_some_and(|rest| rest.parse::<usize>().is_ok())
                })
            };
            assert!(has("a") && has(own) && !has(other), "{told}");
        }
    }
    // They have met.
    let told = told_by(
        &keeper,
        chat.len() - 2,
        &wanted(MemoryReader::Narrator, &ALL, Vec::new()),
    );
    assert!(told.contains(" h") && told.contains(" i"), "{told}");
}

#[test]
fn what_is_close_in_meaning_at_one_place_leads_nobody_at_the_other() {
    let mut chat = split(20, 40);
    let last = chat.len() - 1;
    chat[last - 1].text = "Who sank the boat at the harbour?".into();
    chat[last].text = "Who drank the wine at the inn?".into();
    let mut keeper = keeper(&chat);
    let mut runs = Vec::new();
    while let Some((_, sent)) = round(&mut keeper, &format!("r{}-", runs.len()), &every(10)) {
        runs.push((format!("r{}-", runs.len()), sent[0].clone()));
    }
    for (other, stage, own) in [('h', INN, "wine"), ('i', HARBOUR, "boat")] {
        // Messages of the other place, and the summaries of what happened there.
        let theirs = runs.iter().filter(|(_, first)| first.starts_with(other));
        let theirs: Vec<&str> = theirs.map(|(run, _)| run.as_str()).collect();
        assert!(!theirs.is_empty());
        let is_theirs =
            |key: &str| key.starts_with(other) || theirs.iter().any(|run| key.starts_with(run));
        let close = |at: usize, key: &str| match is_theirs(key) {
            true => 0.9,
            false => (at * 7 % 10) as f64 / 20.0,
        };
        let alike = alike(&keeper, close);
        let without: Vec<Likeness> = alike
            .iter()
            .filter(|one| !is_theirs(&one.key))
            .cloned()
            .collect();
        assert!(without.len() < alike.len());
        let out = ids(&chat, other);
        for reader in [
            MemoryReader::Narrator,
            MemoryReader::Character(stage[1].into()),
        ] {
            let asks = keeper.asks(&reader, &out);
            assert!(asks.len() == 1 && asks[0].contains(own), "{asks:?}");
            let wanted = Remembering {
                history_from: last - 1,
                ..wanted(reader, &stage, out.clone())
            };
            let given = keeper.recall(&wanted, &alike, 800);
            assert!(!given.is_empty() && given.len() < 20);
            assert!(given.iter().all(|passage| !passage.id.starts_with(other)));
            // It does not even change what else is found.
            assert!(given == keeper.recall(&wanted, &without, 800));
        }
    }
}

/// A round over the messages from `from` on that notes one thing.
fn note(keeper: &mut Keeper, run: &str, from: usize, to: usize, text: &str, at: usize) {
    let asked = keeper.ask(run.into(), from..to, &cast(), 12_000, 0);
    assert!(asked.is_some());
    let fact = json!({"kind": "item", "title": "Lantern", "text": text, "messages": [at]});
    let answer = json!({"scenes": [{"text": format!("Scene {run}.")}], "memories": [fact]});
    let mut n = 0;
    let new_id = || {
        n += 1;
        format!("{run}-{n}")
    };
    keeper
        .answer(run, &answer.to_string(), &cast(), new_id)
        .unwrap();
}

#[test]
fn what_changed_elsewhere_is_still_the_old_for_the_others() {
    let chat = split(4, 8);
    let mut keeper = keeper(&chat);
    note(&mut keeper, "r1", 0, 4, "The lantern is lit.", 1);
    // Mara puts it out at the harbour.
    note(&mut keeper, "r2", 4, 12, "The lantern is out.", 1);
    let harbour = wanted(MemoryReader::Narrator, &HARBOUR, ids(&chat, 'i'));
    let told = told_by(&keeper, chat.len() - 2, &harbour);
    assert!(
        told.contains("is out") && !told.contains("is lit"),
        "{told}"
    );
    let inn = wanted(MemoryReader::Narrator, &INN, ids(&chat, 'h'));
    let told = told_by(&keeper, chat.len() - 2, &inn);
    assert!(
        told.contains("is lit") && !told.contains("is out"),
        "{told}"
    );
    assert!(!told.contains("Scene r2"), "{told}");
}

#[test]
fn a_round_ends_where_groups_part_or_meet() {
    let settings = every(20);
    // Everybody, then the two places, and everybody again.
    let mut chat = split(6, 12);
    chat.extend((0..20).map(|n| say(&format!("b{n}"), "mara", &ALL)));
    let mut keeper = keeper(&chat);
    let mut read = Vec::new();
    while let Some((_, sent)) = round(&mut keeper, &format!("r{}", read.len()), &settings) {
        read.push(sent);
    }
    // Nothing from after the meeting comes before the last of either place.
    let at = |one: &str| read.iter().position(|sent| sent.iter().any(|id| id == one));
    for place in ["h10", "i11"] {
        assert!(at(place).unwrap() < at("b0").unwrap(), "{read:?}");
    }
    for sent in &read {
        let places = ['a', 'h', 'i', 'b'].map(|p| sent.iter().any(|id| id.starts_with(p)));
        let count = places.iter().filter(|there| **there).count();
        assert_eq!(count, 1, "{read:?}");
    }
}

#[test]
fn an_edit_has_only_its_own_place_read_again() {
    let mut chat = split(0, 20);
    let mut keeper = keeper(&chat);
    let first = round(&mut keeper, "harbour", &every(10)).unwrap().1;
    assert_eq!(first, ids(&chat, 'h'));
    let second = round(&mut keeper, "inn", &every(10)).unwrap().1;
    assert_eq!(second, ids(&chat, 'i'));
    assert!(keeper.due(&every(10), 0).is_none());

    // The one from the inn lies between those of the harbour.
    chat[5].at.revision = 1;
    chat[5].text = "Words of i5 anew.".into();
    keeper.set_chat(0, chat.clone(), personas());
    let all = |keeper: &Keeper| told_by(keeper, 18, &wanted(MemoryReader::Narrator, &ALL, vec![]));
    let told = all(&keeper);
    assert!(
        told.contains("Fact h4.") && !told.contains("Fact i3."),
        "{told}"
    );
    let again = round(&mut keeper, "again", &every(10)).unwrap().1;
    assert!(again.len() == 10 && again.iter().all(|id| id.starts_with('i')));
    assert!(keeper.due(&every(10), 0).is_none());
    assert!(all(&keeper).contains("Fact i3."));
}

#[test]
fn summaries_of_two_places_are_never_condensed_into_one() {
    let chat = split(0, 80);
    let mut keeper = keeper(&chat);
    let mut n = 0;
    while round(&mut keeper, &format!("r{n:02}"), &every(2)).is_some() {
        n += 1;
    }
    assert_eq!(n, 40);
    let apart = vec![ids(&chat, 'i'), ids(&chat, 'h')];
    let mut condensed = 0;
    while let Some(asked) = {
        let run = format!("c{condensed}");
        keeper.ask_to_condense(run, &[], &apart, 12_000, 12_000)
    } {
        let run = format!("c{condensed}");
        let answer = json!({"scenes": [{"text": format!("All of {run}.")}]}).to_string();
        let new_id = || format!("{run}-text");
        keeper.answer(&run, &answer, &cast(), new_id).unwrap();
        assert!(!asked.request.user.is_empty());
        condensed += 1;
        assert!(condensed < 9);
    }
    assert_eq!(condensed, 2);
    // So each place has its own, and nothing of the other's.
    let told = [('i', HARBOUR), ('h', INN)].map(|(other, stage)| {
        told_by(
            &keeper,
            78,
            &wanted(MemoryReader::Narrator, &stage, ids(&chat, other)),
        )
    });
    let has = |told: &str| ["All of c0.", "All of c1."].map(|text| told.contains(text));
    let [harbour, inn] = [has(&told[0]), has(&told[1])];
    assert!(harbour != inn && harbour[0] != harbour[1] && inn[0] != inn[1]);
}

#[test]
fn whoever_stays_behind_forgets_what_was_said_on_the_way() {
    let mut chat = split(4, 0);
    chat.extend((0..4).map(|n| say(&format!("h{n}"), "mara", &ALL)));
    // Teodor said one of them himself.
    chat.push(say("h4", "teo", &ALL));
    let mut keeper = keeper(&chat);
    note(&mut keeper, "r1", 0, 4, "The lantern is lit.", 1);
    note(&mut keeper, "r2", 4, 9, "The lantern is out.", 2);
    let teo = |keeper: &Keeper| {
        let reader = MemoryReader::Character("teo".into());
        let mut told = keeper
            .choose(&wanted(reader, &ALL, vec![]), 12_000)
            .into_iter();
        told.any(|one| one.text.contains("is out"))
    };
    assert!(teo(&keeper));
    // Another round is out while he says so.
    chat.extend((5..9).map(|n| say(&format!("h{n}"), "mara", &ALL)));
    keeper.set_chat(0, chat.clone(), personas());
    keeper.ask("r3".into(), 9..13, &cast(), 12_000, 0).unwrap();

    let messages: Vec<String> = ids(&chat, 'h');
    let gone = Action::Unheard {
        who: "teo".into(),
        messages: messages.clone(),
    };
    assert_eq!(keeper.act(gone, || unreachable!()).saved, ["r2"]);
    assert!(!teo(&keeper));
    let reader = MemoryReader::Character("teo".into());
    let told = keeper.choose(&wanted(reader, &ALL, vec![]), 12_000);
    assert!(told.iter().any(|one| one.text.contains("is lit")));
    let answer = json!({"scenes": [{"text": "Late."}], "memories": [
        {"kind": "item", "title": "Rope", "text": "A rope.", "messages": [1]}]});
    let mut n = 0;
    let new_id = || {
        n += 1;
        format!("r3-{n}")
    };
    keeper
        .answer("r3", &answer.to_string(), &cast(), new_id)
        .unwrap();
    let knows = |who: &str| keeper.known_to(who).iter().any(|one| one.text == "A rope.");
    assert!(knows("mara") && !knows("teo"));
    // Another device sees the same from the record.
    assert!(
        !serde_json::to_string(&keeper.record("r2").unwrap())
            .unwrap()
            .contains("\"teo\"]")
    );
}
