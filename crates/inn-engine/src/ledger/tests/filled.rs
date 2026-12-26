//! What the forms that an AI fills in change.

use super::*;

/// Adds one message for each text and reads the forms about them.
fn fill(ledger: &mut Ledger, present: &[Uuid], texts: &[&str], forms: &Value) -> String {
    let from = ledger.messages.len();
    let messages = texts.iter().enumerate().map(|(at, text)| LedgerMessage {
        text: (*text).to_owned(),
        ..message((from + at) as u128, present)
    });
    ledger.set_chat(from, messages.collect());
    let due = ledger.due(from, 1).unwrap();
    let request = ledger.ask(due, &people(), PLENTY).unwrap();
    ledger.answer(&forms.to_string()).unwrap();
    request.user
}

fn mara(ledger: &Ledger) -> Vec<String> {
    let mut lines = shown(ledger, MARA, NARRATOR);
    lines.sort();
    lines
}

fn dressed() -> Ledger {
    let mut ledger = Ledger::default();
    let forms = json!({"Mara Venn": {
        "doing": "waiting", "heading": "", "wears": ["a coat (torn)", "boots"],
        "carries": ["lamp (in her hand)", "rope"], "hidden": ["knife (in the left boot)"],
        "hurt": "", "more": {"Rank": "captain"},
    }});
    let texts = ["Mara waits in a torn coat and boots, with a lamp, a rope and a knife."];
    fill(&mut ledger, &ALL, &texts, &forms);
    ledger
}

const DRESSED: [&str; 6] = [
    "Carries: lamp (in her hand), rope",
    "Doing: waiting",
    "Hidden: knife (in the left boot)",
    "Rank: captain",
    "boots: worn",
    "coat: torn",
];

#[test]
fn a_form_fills_a_page_and_the_next_one_changes_only_what_differs() {
    let mut ledger = dressed();
    assert_eq!(mara(&ledger), DRESSED);
    // Only she and the narrator know what is hidden.
    let teo = shown(&ledger, MARA, eyes(TEO));
    assert!(!teo.iter().any(|line| line.contains("knife")), "{teo:?}");

    // The same in other words is no change.
    let same = json!({"Mara Venn": {
        "doing": "Waiting.", "wears": ["torn coat", "the boots"], "carries": ["a rope", "lamp"],
        "hidden": ["knife"], "hurt": "none", "more": {},
    }});
    let user = fill(&mut ledger, &ALL, &["\"Hm.\""], &same);
    assert!(
        user.contains(
            "Mara Venn: doing: waiting; wears: boots, coat (torn); \
         carries: lamp (in her hand), rope; more: Rank: captain\n"
        ),
        "{user}"
    );
    assert!(user.contains(
        "fill in the form for Mara Venn, Robin, Teodor, as things stand after message 1, "
    ));
    assert_eq!(mara(&ledger), DRESSED);
}

#[test]
fn what_a_form_forgets_stays_unless_the_messages_name_it() {
    let mut ledger = dressed();
    let short = json!({"Mara Venn": {"doing": "singing", "wears": ["coat"], "carries": []}});
    fill(&mut ledger, &ALL, &["Mara sings."], &short);
    let mut expected = DRESSED;
    expected[1] = "Doing: singing";
    assert_eq!(mara(&ledger), expected);

    let texts = [
        "Mara kicks off her boots.",
        "She drops the rope.",
        "She sings.",
    ];
    fill(&mut ledger, &ALL, &texts, &short);
    let expected = [
        "Carries: lamp (in her hand)",
        "Doing: singing",
        "Hidden: knife (in the left boot)",
        "Rank: captain",
        "boots: off",
        "coat: torn",
    ];
    assert_eq!(mara(&ledger), expected);
    // Each belongs to the message that names it.
    let lines = |at: usize| ledger.messages[at].notes.changes.len();
    assert_eq!([lines(2), lines(3), lines(4)], [1, 1, 0]);

    // What is off is not told as worn, and can come back.
    let on = json!({"Mara Venn": {"wears": ["coat", "boots"]}});
    let user = fill(&mut ledger, &ALL, &["Mara pulls her boots on."], &on);
    assert!(user.contains("wears: coat (torn); "));
    assert!(mara(&ledger).contains(&"boots: worn".to_owned()));
}

#[test]
fn nothing_on_at_all_is_no_oversight() {
    let mut ledger = dressed();
    let bare = json!({"Mara Venn": {"wears": []}});
    fill(&mut ledger, &ALL, &["Mara strips and dives in."], &bare);
    let lines = mara(&ledger);
    assert!(lines.contains(&"coat: off".to_owned()) && lines.contains(&"boots: off".to_owned()));
}

#[test]
fn what_somebody_gives_away_is_gone_from_their_page() {
    let mut ledger = dressed();
    let forms = json!({
        "Mara Venn": {"wears": ["boots"], "carries": ["rope"]},
        "Teodor": {"wears": ["coat (torn)"], "carries": ["lamp"], "hidden": []},
    });
    let texts = ["Mara hands Teodor her coat and the lamp."];
    fill(&mut ledger, &ALL, &texts, &forms);
    let lines = mara(&ledger);
    assert!(
        !lines.iter().any(|line| line.starts_with("coat")),
        "{lines:?}"
    );
    assert!(lines.contains(&"Carries: rope".to_owned()));
    let teo = shown(&ledger, TEO, NARRATOR);
    assert_eq!(teo, ["coat: torn", "Carries: lamp"]);

    // Out in the open, it is not hidden any more, although nobody was told of it.
    let open = json!({"Mara Venn": {"carries": ["rope", "knife"], "hidden": []}});
    fill(
        &mut ledger,
        &ALL,
        &["Mara cuts the rope with a knife."],
        &open,
    );
    let lines = mara(&ledger);
    assert!(
        lines.contains(&"Carries: rope, knife".to_owned()),
        "{lines:?}"
    );
    assert!(!lines.iter().any(|line| line.starts_with("Hidden")));
}

#[test]
fn who_comes_later_does_not_learn_what_somebody_carries() {
    let mut ledger = Ledger::default();
    let ring = json!({"Mara Venn": {"carries": ["silver ring"]}});
    let texts = ["Robin gives Mara a silver ring."];
    fill(&mut ledger, &[ROBIN, MARA], &texts, &ring);
    let lamp = json!({"Mara Venn": {"carries": ["lamp"]}});
    let user = fill(&mut ledger, &ALL, &["Mara takes the lamp."], &lamp);
    assert!(!user.contains("ring"));
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["Also carries: lamp"]);
    let all = ["Also carries: lamp", "Carries: silver ring"];
    assert_eq!(mara(&ledger), all);

    // Alone with somebody who knows both, each thing stays on its line.
    let both = json!({"Mara Venn": {"carries": ["silver ring", "lamp", "map"]}});
    let user = fill(&mut ledger, &[ROBIN, MARA], &["Mara finds a map."], &both);
    assert!(user.contains("silver ring") && user.contains("lamp"));
    let all = ["Also carries: lamp", "Carries: silver ring, map"];
    assert_eq!(mara(&ledger), all);
    let teo = shown(&ledger, MARA, eyes(TEO));
    assert_eq!(teo, ["Also carries: lamp (last seen)"]);
}

#[test]
fn a_change_does_not_tell_a_newcomer_what_only_others_know() {
    let mut ledger = Ledger::default();
    let two = [ROBIN, MARA];
    let forms = json!({"Mara Venn": {"wears": ["stolen guard cloak"], "carries": ["ring"]}});
    let texts = ["Mara has a stolen guard cloak on, and a ring."];
    fill(&mut ledger, &two, &texts, &forms);
    let forms = json!({"Mara Venn": {"wears": ["cloak"], "carries": ["lamp"]}});
    fill(
        &mut ledger,
        &[MARA, TEO],
        &["Mara, in a cloak, lights a lamp."],
        &forms,
    );
    // Teodor saw the lamp, and Robin did not.
    let forms = json!({"Mara Venn": {"wears": ["cloak (wet)"], "carries": ["rope"]}});
    fill(
        &mut ledger,
        &two,
        &["Mara's cloak is wet, and she has a rope."],
        &forms,
    );
    let robin = shown(&ledger, MARA, eyes(ROBIN)).join("; ");
    assert!(robin.contains("rope") && !robin.contains("lamp"), "{robin}");
    let forms = json!({"Mara Venn": {"wears": ["cloak"], "carries": ["map"], "hidden": ["key"]}});
    fill(
        &mut ledger,
        &ALL,
        &["Mara unfolds a map and hides a key in her cloak."],
        &forms,
    );
    for (who, unknown) in [(TEO, ["stolen", "ring", "rope"]), (ROBIN, ["lamp"; 3])] {
        let known = shown(&ledger, MARA, eyes(who)).join("; ");
        assert!(known.contains("map") && !known.contains("key"), "{known}");
        assert!(!unknown.iter().any(|one| known.contains(one)), "{known}");
    }
}

#[test]
fn wounds_heal_and_ways_end_only_with_a_word() {
    let mut ledger = Ledger::default();
    let hurt = json!({"Mara Venn": {"heading": "the mill", "hurt": "cut on the left arm"}});
    let texts = ["Mara, her arm cut, sets out for the mill."];
    fill(&mut ledger, &ALL, &texts, &hurt);
    let both = ["Heading to: the mill", "Wound: cut on the left arm"];
    assert_eq!(mara(&ledger), both);
    let forgotten = json!({"Mara Venn": {"doing": "", "hurt": ""}});
    fill(&mut ledger, &ALL, &["It rains."], &forgotten);
    let unsure = json!({"Mara Venn": {"heading": "Not specified", "hurt": "unknown"}});
    fill(&mut ledger, &ALL, &["Mara rubs her arm."], &unsure);
    assert_eq!(mara(&ledger), both);
    let healed = json!({"Mara Venn": {"heading": "", "hurt": ""}});
    fill(
        &mut ledger,
        &ALL,
        &["At the mill, her arm is whole again."],
        &healed,
    );
    assert!(mara(&ledger).is_empty());
}

#[test]
fn other_lines_and_numbers_come_with_more() {
    for more in [
        json!({"Curse": "turns to stone", "": 1, "Health": -10}),
        json!(["Curse: turns to stone", "Rank", ": 1", "Health: -10"]),
    ] {
        let mut ledger = Ledger::default();
        ledger.set_chat(0, vec![message(0, &ALL)]);
        let health = LedgerValue::Number(LedgerNumber { now: 50, most: 50 });
        let noted = ledger.write(MARA, &other("Health"), Some(health), None);
        assert!(noted.is_ok());
        let forms = json!({"Mara Venn": {"doing": "resting", "more": more}});
        fill(&mut ledger, &ALL, &["Mara rests."], &forms);
        let all = [
            "Curse: turns to stone",
            "Doing: resting",
            "Health: 40 of 50",
        ];
        assert_eq!(mara(&ledger), all);
    }
}

#[test]
fn placeholders_and_a_form_that_breaks_off_change_nothing() {
    let mut ledger = Ledger::default();
    let copied = json!({"Mara Venn": {
        "doing": "...", "heading": "...", "wears": ["...", "NAME", "(open)"],
        "carries": ["none", "not specified"],
        "hidden": ["..."], "hurt": "...", "more": {"...": "..."},
    }});
    fill(&mut ledger, &ALL, &["Mara waits."], &copied);
    assert!(mara(&ledger).is_empty(), "{:?}", mara(&ledger));

    let at = ledger.messages.len();
    ledger.set_chat(at, vec![message(at as u128, &ALL)]);
    let due = ledger.due(at, 1).unwrap();
    ledger.ask(due, &people(), PLENTY).unwrap();
    let broken = r#"{"Robin": {"doing": "reading"}, "Mara Venn": {"wears": ["coat"#;
    ledger.answer(broken).unwrap();
    assert_eq!(shown(&ledger, ROBIN, NARRATOR), ["Doing: reading"]);
    assert!(mara(&ledger).is_empty());
}

#[test]
fn in_a_crowd_only_those_who_matter_are_asked_about() {
    let cast: Vec<LedgerPerson> = (1..=8)
        .map(|n| LedgerPerson {
            id: Uuid::from_u128(n),
            name: format!("Guest{n} Ash"),
            ..people()[1].clone()
        })
        .collect();
    let ids: Vec<Uuid> = cast.iter().map(|one| one.id).collect();
    let mut ledger = Ledger::default();
    let mut said = message(0, &ids);
    said.text = "Guest3 nods to Guest5.".into();
    ledger.set_chat(0, vec![said]);
    let due = ledger.due(0, 1).unwrap();
    let user = ledger.ask(due, &cast, PLENTY).unwrap().user;
    assert!(
        user.contains("for Guest3 Ash, Guest5 Ash, Guest8 Ash, as"),
        "{user}"
    );
    assert!(!user.contains("Guest1"));
}

#[test]
fn a_new_place_or_somebody_new_is_read_at_once() {
    let at = |n: u128, present: &[Uuid], place: &str| LedgerMessage {
        stamp: Some(Stamp {
            time: format!("Hour {n}").into(),
            place: place.to_owned().into(),
        }),
        ..message(n, present)
    };
    let mut ledger = Ledger::default();
    ledger.set_chat(0, vec![at(0, &ALL, "The mill")]);
    assert!(ledger.has_moved(0));
    let read = |ledger: &mut Ledger, from| {
        let due = ledger.due(from, 1).unwrap();
        ledger.ask(due, &people(), PLENTY).unwrap();
        ledger.answer(r#"{"changes": []}"#).unwrap();
    };
    read(&mut ledger, 0);
    ledger.set_chat(1, vec![at(1, &ALL, "The mill"), at(2, &ALL, "")]);
    assert!(!ledger.has_moved(0));
    ledger.set_chat(3, vec![at(3, &ALL, "The pier")]);
    assert!(ledger.has_moved(0));
    read(&mut ledger, 0);
    ledger.set_chat(4, vec![at(4, &ALL, "The pier")]);
    assert!(!ledger.has_moved(0));
    ledger.set_chat(5, vec![at(5, &[MARA], "The pier")]);
    assert!(ledger.has_moved(0));
}

#[test]
fn a_list_that_is_copied_to_the_next_person_does_not_count() {
    let mut ledger = dressed();
    let hers = ["coat (torn)", "boots"];
    let copied = json!({
        "Robin": {"doing": "reading", "wears": hers, "carries": ["lamp"]},
        "Mara Venn": {"wears": hers, "carries": ["lamp", "rope"]},
        "Teodor": {"wears": ["shoes (tied) (muddy)"], "carries": []},
    });
    let texts = ["Teodor ties his muddy shoes."];
    fill(&mut ledger, &ALL, &texts, &copied);
    assert_eq!(shown(&ledger, ROBIN, NARRATOR), ["Doing: reading"]);
    assert_eq!(shown(&ledger, TEO, NARRATOR), ["shoes: tied, muddy"]);
}

#[test]
fn what_nobody_noticed_is_marked_as_secret() {
    let mut ledger = Ledger::default();
    let forms = json!({"Mara Venn": {
        "doing": "slipping out", "unnoticed": ["Slipping out"], "heading": "the chapel", "wears": ["cloak"],
        "more": {"Oath": "sworn to the queen (secret)", "Rank": "captain (of the guard)"},
    }});
    fill(&mut ledger, &ALL, &["Mara slips out unseen."], &forms);
    let all = [
        "Doing: slipping out",
        "Heading to: the chapel",
        "Oath: sworn to the queen",
        "Rank: captain (of the guard)",
        "cloak: worn",
    ];
    assert_eq!(mara(&ledger), all);
    let mut teo = shown(&ledger, MARA, eyes(TEO));
    teo.sort();
    assert_eq!(teo, ["Rank: captain (of the guard)", "cloak: worn"]);
}

#[test]
fn another_line_ends_once_the_messages_say_so_and_the_form_leaves_it_out() {
    let mut ledger = Ledger::default();
    let more = |lines: &[&str]| json!({"Mara Venn": {"doing": "waiting", "more": lines}});
    let both = ["Curse: turned to stone", "Rank: captain"];
    let texts = ["Mara, the captain, is cursed and turns to stone."];
    fill(&mut ledger, &ALL, &texts, &more(&both));
    let oath = LedgerValue::Words("sworn to the queen".to_owned().into());
    assert!(ledger.write(MARA, &other("Oath"), Some(oath), None).is_ok());
    let all = [
        "Curse: turned to stone",
        "Doing: waiting",
        "Oath: sworn to the queen",
        "Rank: captain",
    ];
    // Forgotten, copied from the example or left empty.
    let copied = ["TOPIC: ...", "Curse: none", "Feeling: empty"];
    fill(&mut ledger, &ALL, &["It rains."], &more(&copied));
    assert_eq!(mara(&ledger), all);
    // What the user wrote stays.
    let texts = ["The curse is broken, and Mara forgets the queen."];
    fill(&mut ledger, &ALL, &texts, &more(&["Rank: captain"]));
    let rest = [
        "Doing: waiting",
        "Oath: sworn to the queen",
        "Rank: captain",
    ];
    assert_eq!(mara(&ledger), rest);
}

#[test]
fn a_wound_heals_in_other_words_only_for_whom_they_are_about() {
    let mut ledger = Ledger::default();
    let hurt = json!({
        "Mara Venn": {"hurt": "cut on the left arm"}, "Robin": {"hurt": "broken toe"},
    });
    let texts = ["Mara cut her left arm. Robin broke a toe."];
    fill(&mut ledger, &ALL, &texts, &hurt);
    let healed = json!({"Mara Venn": {"hurt": ""}, "Robin": {"hurt": ""}});
    let texts = ["The healer closes Mara's wound without a trace."];
    fill(&mut ledger, &ALL, &texts, &healed);
    assert!(mara(&ledger).is_empty());
    assert_eq!(shown(&ledger, ROBIN, NARRATOR), ["Wound: broken toe"]);
}

#[test]
fn a_new_wound_leaves_one_that_not_everybody_knows() {
    let mut ledger = Ledger::default();
    let hurt = |text: &str| json!({"Mara Venn": {"hurt": text}});
    let texts = ["Mara hides that she is poisoned."];
    fill(
        &mut ledger,
        &ALL,
        &texts,
        &hurt("poisoned by the queen (secret)"),
    );
    let user = fill(
        &mut ledger,
        &ALL,
        &["Mara scrapes her knee."],
        &hurt("scraped knee"),
    );
    assert!(!user.contains("poisoned by"));
    let both = ["Injury: scraped knee", "Wound: poisoned by the queen"];
    assert_eq!(mara(&ledger), both);
    assert_eq!(shown(&ledger, MARA, eyes(TEO)), ["Injury: scraped knee"]);
    // Alone she knows both, and the same again is no change.
    let same = hurt("scraped knee, poisoned by the queen");
    let user = fill(&mut ledger, &[MARA], &["Mara sits."], &same);
    assert!(
        user.contains("hurt: scraped knee, poisoned by the queen"),
        "{user}"
    );
    assert_eq!(mara(&ledger), both);
    fill(
        &mut ledger,
        &ALL,
        &["The scrape on her knee is gone."],
        &hurt(""),
    );
    assert_eq!(mara(&ledger), ["Wound: poisoned by the queen"]);
}

#[test]
fn a_broken_curse_is_gone_and_a_broken_arm_is_not() {
    let mut ledger = Ledger::default();
    let form = |curse: &str| {
        let more = [format!("Curse: {curse}"), "Left arm: broken".to_owned()];
        json!({"Mara Venn": {"doing": "waiting", "more": more}})
    };
    let texts = ["Mara, her arm broken, must rhyme."];
    fill(&mut ledger, &ALL, &texts, &form("must rhyme"));
    fill(
        &mut ledger,
        &ALL,
        &["The curse is broken."],
        &form("Broken"),
    );
    assert_eq!(mara(&ledger), ["Doing: waiting", "Left arm: broken"]);
}

#[test]
fn a_thing_that_changed_hands_is_with_one_person_although_both_forms_have_it() {
    let has = |text: &str, forms: Value| {
        let mut ledger = dressed();
        fill(&mut ledger, &ALL, &[text], &forms);
        let teo = shown(&ledger, TEO, NARRATOR);
        assert!(!teo.is_empty());
        let things = |line: &String| line.starts_with("Carries") || line.starts_with("coat");
        let lines = mara(&ledger).into_iter().filter(things);
        lines.collect::<Vec<_>>()
    };
    let lamp = json!({
        "Mara Venn": {"wears": ["coat (torn)", "boots"], "carries": ["lamp (in her hand)", "rope"]},
        "Teodor": {"carries": ["lamp"]},
    });
    let given = ["Carries: rope", "coat: torn"];
    let kept = ["Carries: lamp (in her hand), rope", "coat: torn"];
    assert_eq!(has("Mara hands Teodor the lamp.", lamp.clone()), given);
    // He has one of his own.
    assert_eq!(has("Teodor lights a lamp.", lamp), kept);
    // A part of many things may be given away.
    let two = json!({
        "Mara Venn": {"carries": ["lamp (in her hand)", "rope"]},
        "Teodor": {"carries": ["two lamps"]},
    });
    assert_eq!(has("Mara sees Teodor with two lamps.", two), kept);
    // Two people can wear the same kind of coat.
    let coats = json!({
        "Mara Venn": {"wears": ["coat (torn)", "boots"], "carries": ["lamp", "rope"]},
        "Teodor": {"wears": ["coat"]},
    });
    assert_eq!(has("Teodor puts on a coat and joins Mara.", coats), kept);
}

#[test]
fn words_of_the_example_and_things_on_two_lists_are_put_right() {
    let mut ledger = Ledger::default();
    let forms = json!({"Teodor": {
        "wears": ["cap (STATE)", "Teodor (open)", "knife", "NAME (STATE)"],
        "carries": ["knife (folded)"],
        "more": ["TOPIC: watchful", "Rank: mate"],
    }});
    let texts = ["Teodor, the mate, has a cap and a knife."];
    fill(&mut ledger, &ALL, &texts, &forms);
    let teo = shown(&ledger, TEO, NARRATOR);
    assert_eq!(teo, ["cap: worn", "Carries: knife (folded)", "Rank: mate"]);
}

#[test]
fn a_label_that_only_says_what_kind_of_line_it_is_is_not_told() {
    let mut ledger = Ledger::default();
    let forms = json!({"Teodor": {"wears": ["cap"], "more": ["ROLE: mate of the ship", "HP: 3", "Rank: mate"]}});
    fill(&mut ledger, &ALL, &["Teodor, the mate, has a cap."], &forms);
    let teo = shown(&ledger, TEO, NARRATOR);
    assert_eq!(
        teo,
        ["cap: worn", "HP: 3", "Rank: mate", "Role: mate of the ship"]
    );
    let told = ledger
        .tell(NARRATOR, &ALL, &people(), &[], PLENTY)
        .join("\n");
    assert!(
        told.contains("HP: 3; Rank: mate; mate of the ship"),
        "{told}"
    );
    assert!(!told.to_lowercase().contains("role"));
}

#[test]
fn a_wound_that_has_healed_in_brackets_is_gone() {
    let wound = |hurt: &str| {
        let mut ledger = Ledger::default();
        let cut = json!({"Teodor": {"hurt": "cut on the arm, sprained ankle"}});
        fill(
            &mut ledger,
            &ALL,
            &["Teodor has a cut and a sprained ankle."],
            &cut,
        );
        let now = json!({"Teodor": {"hurt": hurt}});
        fill(
            &mut ledger,
            &ALL,
            &["The cut and the ankle of Teodor."],
            &now,
        );
        shown(&ledger, TEO, NARRATOR)
    };
    let none: [&str; 0] = [];
    assert_eq!(
        wound("cut on the arm (healed), sprained ankle (healed)"),
        none
    );
    assert_eq!(
        wound("cut on the arm (healed), sprained ankle"),
        ["Wound: sprained ankle"]
    );
    assert_eq!(
        wound("cut on the arm (half healed)"),
        ["Wound: cut on the arm (half healed)"]
    );
}

#[test]
fn only_one_who_gave_a_thing_away_loses_it() {
    let after = |start: Value, text: &str, forms: Value| {
        let mut ledger = Ledger::default();
        let begin = ["Teodor, Mara and Robin are here with a black coat, a lamp and a ring."];
        fill(&mut ledger, &ALL, &begin, &start);
        fill(&mut ledger, &ALL, &[text], &forms);
        [MARA, TEO].map(|who| shown(&ledger, who, NARRATOR))
    };
    // Both have worn the same kind of coat from the beginning.
    let coats = json!({
        "Mara Venn": {"wears": ["black coat"]}, "Teodor": {"wears": ["black coat"]},
    });
    for text in [
        "Teodor gives the black coat back to Mara and shivers.",
        "Teodor takes off his black coat and gives it to Mara.",
        "Mara buttons her black coat. Teodor does the same.",
    ] {
        let now = after(coats.clone(), text, coats.clone());
        assert_eq!(now, [["black coat: worn"], ["black coat: worn"]], "{text}");
    }
    // Lent, and back again.
    let one = json!({"Teodor": {"wears": ["black coat"]}});
    let text = "Teodor takes off his black coat and puts it on Mara.";
    assert_eq!(after(one, text, coats).concat(), ["black coat: worn"]);
    // Back and forth in one round: the last one who gave it away is without it.
    let mut ledger = Ledger::default();
    let texts = [
        "Mara gives the grey coat back to Teodor.",
        "Teodor puts on the grey coat, takes it off again and gives it back to her.",
    ];
    let both = json!({
        "Mara Venn": {"wears": ["grey coat"]}, "Teodor": {"wears": ["grey coat"]},
    });
    fill(&mut ledger, &ALL, &texts, &both);
    assert_eq!(shown(&ledger, MARA, NARRATOR), ["grey coat: worn"]);
    assert_eq!(shown(&ledger, TEO, NARRATOR), [""; 0]);
    // Nobody else has it by the forms, so it may have been given to a stranger or not.
    let ring = json!({"Mara Venn": {"carries": ["ring"]}, "Teodor": {"carries": []}});
    let now = after(ring.clone(), "Mara gives the ring to Teodor.", ring);
    assert_eq!(now.concat(), ["Carries: ring"]);
}

/// Robin is not there while Mara is dressed and given a tray.
fn before_robin(carries: &[&str]) -> Ledger {
    let mut ledger = Ledger::default();
    let forms = json!({"Mara Venn": {
        "wears": ["brown apron (stained with wine)", "green dress"], "carries": carries,
    }});
    let texts = ["Mara, in a green dress and a wine-stained brown apron, lifts the tray of buns."];
    fill(&mut ledger, &[MARA, TEO], &texts, &forms);
    ledger
}

#[test]
fn what_was_noted_before_somebody_came_can_still_be_taken_off() {
    let mut ledger = before_robin(&["tray of buns (in both hands)"]);
    let forms = json!({"Mara Venn": {"doing": "folding her apron", "wears": [], "carries": []}});
    let texts = ["Mara puts down the tray, takes the apron off and folds it."];
    // An empty list is said of the clothes that it was asked about.
    let user = fill(&mut ledger, &ALL, &texts, &forms);
    // Only the words of the messages go out.
    assert!(
        user.contains("Mara Venn: wears: apron; carries: tray\n"),
        "{user}"
    );
    for one in ["brown", "wine", "buns", "hands", "dress"] {
        assert!(!user.contains(one), "{one}: {user}");
    }
    let all = [
        "Doing: folding her apron",
        "apron: off",
        "green dress: worn",
    ];
    assert_eq!(mara(&ledger), all);
    let teo = shown(&ledger, MARA, eyes(TEO));
    assert_eq!(
        teo,
        [
            "Doing: folding her apron",
            "apron: off",
            "green dress: worn"
        ]
    );
    // Robin saw it come off, and nothing else.
    let robin = shown(&ledger, MARA, eyes(ROBIN));
    assert_eq!(robin, ["Doing: folding her apron", "apron: off"]);
}

#[test]
fn what_is_only_named_is_not_told_to_whoever_came_later() {
    let mut ledger = before_robin(&["tray of buns (in both hands)", "stolen key"]);
    let before = mara(&ledger);
    let same = json!({"Mara Venn": {"wears": ["apron"], "carries": ["tray"]}});
    let texts = ["Mara wipes a hand on her apron and holds out the tray."];
    fill(&mut ledger, &ALL, &texts, &same);
    assert_eq!(mara(&ledger), before);
    assert!(shown(&ledger, MARA, eyes(ROBIN)).is_empty());

    // Something else of hers is still on the list, and to write that down would tell it.
    let gone = json!({"Mara Venn": {"wears": ["apron (torn)"], "carries": []}});
    let texts = ["Mara puts the tray away and tears her apron."];
    fill(&mut ledger, &ALL, &texts, &gone);
    assert_eq!(shown(&ledger, MARA, eyes(ROBIN)), ["apron: torn"]);
    let now = mara(&ledger);
    assert!(
        now.contains(&before[0]) && now.contains(&"apron: torn".to_owned()),
        "{now:?}"
    );
    assert!(!now.iter().any(|line| line.contains("brown")), "{now:?}");
}

#[test]
fn a_thing_handed_to_whoever_came_later_leaves_the_first_one() {
    let mut ledger = before_robin(&["tray of buns"]);
    let forms = json!({
        "Mara Venn": {"wears": ["apron"], "carries": ["tray"]},
        "Robin": {"carries": ["tray"]},
    });
    fill(&mut ledger, &ALL, &["Mara hands Robin the tray."], &forms);
    assert!(!mara(&ledger).iter().any(|line| line.contains("tray")));
    assert_eq!(shown(&ledger, ROBIN, NARRATOR), ["Carries: tray"]);
}

#[test]
fn only_what_the_story_says_of_a_thing_counts() {
    let said = |n, text: &str| LedgerMessage {
        text: text.to_owned(),
        by_ai: false,
        ..message(n, &ALL)
    };
    let hidden = LedgerMessage {
        hidden: true,
        ..said(1, "Mara takes off the apron.")
    };
    let outside = LedgerMessage {
        out_of_character: true,
        ..said(1, "Mara takes off the apron.")
    };
    let aside = said(1, "Mara smiles. ((Mara takes off the apron.))");
    let bare = json!({"Mara Venn": {"wears": []}}).to_string();
    for one in [hidden, outside, aside] {
        let mut ledger = before_robin(&[]);
        let before = mara(&ledger);
        ledger.set_chat(1, vec![one, said(2, "Mara sits down.")]);
        let due = ledger.due(1, 1).unwrap();
        let request = ledger.ask(due, &people(), PLENTY).unwrap();
        assert!(!request.user.contains("apron"), "{}", request.user);
        ledger.answer(&bare).unwrap();
        assert_eq!(mara(&ledger), before);
    }

    // It is noted with the message that says so, and not with a later aside.
    let mut ledger = before_robin(&[]);
    let aside = said(2, "Mara smiles. ((Nice, the apron of Mara.))");
    ledger.set_chat(1, vec![said(1, "Mara takes off the apron."), aside]);
    let due = ledger.due(1, 1).unwrap();
    ledger.ask(due, &people(), PLENTY).unwrap();
    ledger.answer(&bare).unwrap();
    assert_eq!(mara(&ledger), ["apron: off", "green dress: worn"]);
    assert!(!ledger.messages[1].notes.changes.is_empty());
    assert!(ledger.messages[2].notes.changes.is_empty());
}

#[test]
fn of_two_things_with_one_word_neither_is_asked_about() {
    let mut ledger = Ledger::default();
    let forms = json!({"Mara Venn": {"wears": ["red scarf", "blue scarf"]}});
    let texts = ["Mara ties a red scarf over a blue scarf."];
    fill(&mut ledger, &[MARA, TEO], &texts, &forms);
    let before = mara(&ledger);
    let bare = json!({"Mara Venn": {"wears": []}});
    let user = fill(&mut ledger, &ALL, &["Mara takes the scarf off."], &bare);
    assert!(user.contains("Mara Venn: -\n"), "{user}");
    assert_eq!(mara(&ledger), before);
}

#[test]
fn a_secret_or_locked_thing_or_that_of_another_is_not_asked_about() {
    let texts = ["Mara takes off the apron and the scarf."];
    let bare = json!({"Mara Venn": {"wears": []}, "Teodor": {"wears": []}});
    let apron = LedgerLine::Piece("brown apron".to_owned().into());
    // Secret since before, or locked.
    let mut secret = before_robin(&[]);
    let now = Some(LedgerValue::from("worn"));
    secret.write(MARA, &apron, now, Some(true)).unwrap();
    let mut locked = before_robin(&[]);
    keep(&mut locked, apron, Kept::Locked);
    for mut ledger in [secret, locked] {
        let before = mara(&ledger);
        let user = fill(&mut ledger, &ALL, &texts, &bare);
        assert!(user.contains("Mara Venn: -\n"), "{user}");
        assert_eq!(mara(&ledger), before);
    }

    // Teodor has one too, and the message is about hers.
    let mut ledger = Ledger::default();
    let forms = json!({"Teodor": {"wears": ["red scarf"]}});
    fill(
        &mut ledger,
        &[MARA, TEO],
        &["Teodor ties a red scarf."],
        &forms,
    );
    let hers = LedgerMessage {
        text: texts[0].to_owned(),
        speaker: Some(MARA),
        ..message(1, &ALL)
    };
    ledger.set_chat(1, vec![hers]);
    let request = ledger
        .ask(ledger.due(1, 1).unwrap(), &people(), PLENTY)
        .unwrap();
    assert!(request.user.contains("Teodor: -\n"), "{}", request.user);
    ledger.answer(&bare.to_string()).unwrap();
    assert_eq!(shown(&ledger, TEO, NARRATOR), ["red scarf: worn"]);
}
