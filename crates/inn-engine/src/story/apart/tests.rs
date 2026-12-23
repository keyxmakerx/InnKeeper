use super::super::testing::id;
use super::*;

const WREN: u128 = 1;
const TEODOR: u128 = 2;
const TOM: u128 = 4;
const LENA: u128 = 5;
/// Another of the user's own.
const ADA: u128 = 8;
const SAM: u128 = 9;

/// Everybody on stage, and the user plays Sam.
fn story() -> SavedRoleplay {
    let cast: Vec<_> = [WREN, TEODOR, TOM, LENA, ADA]
        .map(|n| serde_json::json!({ "piece": id(n), "place": "stage" }))
        .into();
    let persona = |n, kind| serde_json::json!({ "id": id(n), "kind": kind });
    serde_json::from_value(serde_json::json!({
        "id": id(50), "name": "The ferry", "playing": id(SAM), "seed": 7, "cast": cast,
        "personas": [
            persona(SAM, "persona"), persona(ADA, "persona"),
            persona(TOM, "player"), persona(LENA, "player"),
        ],
    }))
    .unwrap()
}

fn message(n: u128, present: &[u128]) -> SavedMessage {
    let present: Vec<_> = present.iter().map(|n| id(*n)).collect();
    serde_json::from_value(serde_json::json!({
        "id": id(n), "after": null, "written": 0, "from": "narrator", "text": "Rain.",
        "hidden": false, "out_of_character": null, "present": { "known": present },
    }))
    .unwrap()
}

fn stage(roleplay: &SavedRoleplay) -> Vec<u128> {
    let mut all: Vec<u128> = on_stage(roleplay).map(|id| id.as_u128()).collect();
    all.sort_unstable();
    all.dedup();
    all
}

/// By id, each group in the order of its people's ids.
fn elsewhere(roleplay: &SavedRoleplay) -> Vec<(u128, Vec<u128>)> {
    roleplay.check().unwrap();
    let groups = roleplay.elsewhere.iter().map(|group| {
        let mut people: Vec<u128> = group.people.iter().map(|id| id.as_u128()).collect();
        people.sort_unstable();
        (group.id.as_u128(), people)
    });
    groups.collect()
}

#[test]
fn a_story_that_never_split_stays_as_it_is() {
    let story = story();
    let branch = [message(60, &[SAM, WREN]), message(61, &[TOM])];
    let view = as_group(&story, &branch, None).unwrap();
    assert_eq!((view.roleplay, view.branch), (story.clone(), branch.into()));
    assert_eq!(view.user, None);
    assert!(as_group(&story, &[], Some(id(40))).is_none());
}

#[test]
fn people_go_and_meet_again() {
    let all = story();
    let apart = split(&all, &[TOM, TEODOR].map(id), id(40));
    assert_eq!(stage(&apart), [WREN, LENA, ADA, SAM]);
    assert_eq!(elsewhere(&apart), [(40, vec![TEODOR, TOM])]);
    // From there one goes on alone, and who is not with them stays.
    let three = split(&apart, &[TOM, LENA].map(id), id(41));
    assert_eq!(stage(&three), [WREN, LENA, ADA, SAM]);
    // Teodor is alone then, and no group.
    assert_eq!(elsewhere(&three), [(40, vec![TOM])]);
    // The user goes: the screen goes along.
    let away = split(&apart, &[id(SAM)], id(41));
    assert_eq!(stage(&away), [SAM]);
    assert_eq!(
        elsewhere(&away),
        [(40, vec![TEODOR, TOM]), (41, vec![WREN, LENA, ADA])]
    );
    // All of a group is still one group, and so are characters who go alone.
    assert_eq!(split(&apart, &[TOM, TEODOR].map(id), id(41)), apart);
    let alone = split(&all, &[id(WREN)], id(41));
    assert!(elsewhere(&alone).is_empty() && !stage(&alone).contains(&WREN));
    assert_eq!(split(&all, &[id(77)], id(41)), all);

    let met = join(&away, Some(id(40)), Some(id(41)));
    assert_eq!(stage(&met), [SAM]);
    assert_eq!(elsewhere(&met), [(40, vec![WREN, TEODOR, TOM, LENA, ADA])]);
    for back in [
        join(&met, None, Some(id(40))),
        join(&met, Some(id(40)), None),
    ] {
        assert_eq!(stage(&back), stage(&all));
        assert!(elsewhere(&back).is_empty());
    }
    assert_eq!(join(&met, None, Some(id(77))), met);
}

#[test]
fn the_user_can_play_in_another_group() {
    let apart = split(&story(), &[ADA, WREN].map(id), id(40));
    let there = play_elsewhere(&apart, id(ADA), id(41));
    assert_eq!(there.playing, id(ADA));
    assert_eq!(stage(&there), [WREN, ADA]);
    assert_eq!(elsewhere(&there), [(41, vec![TEODOR, TOM, LENA, SAM])]);
    // Never as somebody else's, and not where they are already.
    let apart = split(&story(), &[id(TOM)], id(40));
    assert_eq!(play_elsewhere(&apart, id(TOM), id(41)), apart);
    assert_eq!(play_elsewhere(&apart, id(ADA), id(41)), apart);
}

#[test]
fn going_back_finds_the_groups() {
    let all = [WREN, TEODOR, TOM, LENA, ADA, SAM];
    let branch = [
        message(60, &all),
        message(61, &[TOM, TEODOR]),
        message(62, &[WREN, LENA, ADA, SAM]),
        message(63, &[TOM, TEODOR]),
        message(64, &all),
        message(65, &[SAM, WREN, TOM, LENA]),
    ];
    let now = story();
    let at = |n: usize| groups_at(&now, &branch[..n]);
    for n in [1, 5] {
        assert_eq!(stage(&at(n)), all);
        assert!(elsewhere(&at(n)).is_empty());
    }
    assert_eq!(elsewhere(&at(2)), [(61, vec![TEODOR, TOM])]);
    assert_eq!(elsewhere(&at(4)), [(63, vec![TEODOR, TOM])]);
    assert_eq!(stage(&at(4)), [WREN, LENA, ADA, SAM]);
    // Forward again from there, and from a story that is apart now.
    let apart = at(4);
    assert_eq!(stage(&groups_at(&apart, &branch[..5])), all);

    // Without a split it is as before: whoever was not there is away.
    let mut never = now.clone();
    never.may_split = false;
    let last = groups_at(&never, &branch);
    assert_eq!(stage(&last), [WREN, TOM, LENA, SAM]);
    assert!(elsewhere(&last).is_empty());
    // Only another person has been heard, or a persona whom the user played before.
    let tom = groups_at(&now, &[message(60, &[TOM, TEODOR])]);
    assert_eq!(elsewhere(&tom), [(60, vec![TEODOR, TOM])]);
    assert!(stage(&tom).contains(&SAM) && stage(&tom).contains(&WREN));
    let ada = groups_at(&now, &[message(60, &[ADA, TEODOR])]);
    assert_eq!(stage(&ada), [TEODOR, ADA, SAM]);
    // Somebody whom another person played until they left counts as they did before.
    let mut left = now.clone();
    left.personas[2].kind = PersonaKind::Left;
    let tom = groups_at(&left, &[message(60, &[TOM, TEODOR])]);
    assert_eq!(elsewhere(&tom), [(60, vec![TEODOR, TOM])]);
    assert!(stage(&tom).contains(&SAM) && !stage(&tom).contains(&TOM));
    // Nobody knows who was there.
    let mut unknown = branch.clone();
    unknown[5].present = Present::Unknown;
    assert_eq!(groups_at(&now, &unknown), now);
    assert_eq!(groups_at(&now, &[]), now);
}

#[test]
fn whoever_is_elsewhere_is_not_here_whatever_the_cast_says() {
    let mut apart = split(&story(), &[TOM, TEODOR].map(id), id(40));
    for member in &mut apart.cast {
        member.place = Presence::Stage;
    }
    apart.elsewhere[0].people.push(id(77));
    let here = as_group(&apart, &[], None).unwrap().roleplay;
    assert_eq!(stage(&here), [WREN, LENA, ADA, SAM]);
    let there = as_group(&apart, &[], Some(id(40))).unwrap().roleplay;
    assert_eq!(stage(&there), [TEODOR, TOM]);
}

#[test]
fn a_group_is_told_from_the_side_of_the_users_own() {
    let mut story = split(&story(), &[TOM, LENA, ADA].map(id), id(40));
    // In this order: one whom another plays, one who has left, and the user's own.
    story.personas.reverse();
    story.personas[1].kind = PersonaKind::Left;
    let told = |story: &SavedRoleplay| {
        let view = as_group(story, &[], Some(id(40))).unwrap();
        (view.roleplay.playing, view.user)
    };
    assert_eq!(told(&story), (id(ADA), None));
    let without = split(&story, &[id(ADA)], id(41));
    assert_eq!(told(&without), (id(TOM), None));
    let without = split(&without, &[id(TOM)], id(42));
    assert_eq!(told(&without), (id(LENA), Some(id(SAM))));
}

#[test]
fn a_group_has_its_own_time_and_place() {
    let stamped = |mut message: SavedMessage, place: &str| {
        message.stamp = Some(MessageStamp {
            stamp: Stamp {
                time: "Dusk".to_owned().into(),
                place: place.to_owned().into(),
            },
            by_hand: false,
        });
        message
    };
    let apart = split(&story(), &[id(TOM)], id(40));
    let branch = [
        stamped(message(60, &[SAM, TOM]), "The inn"),
        stamped(message(61, &[TOM]), "The harbour"),
        stamped(message(62, &[SAM]), "The cellar"),
    ];
    let at = |group: Option<u128>| {
        let view = as_group(&apart, &branch, group.map(id)).unwrap();
        stamp_of(&view.branch).unwrap().place.expose().clone()
    };
    assert_eq!([at(None), at(Some(40))], ["The cellar", "The harbour"]);
}

#[test]
fn what_a_group_is_not_given_is_what_as_group_empties() {
    let all = story();
    let branch = [
        message(60, &[SAM, TOM, WREN]),
        message(61, &[SAM, WREN]),
        message(62, &[TOM, TEODOR]),
    ];
    assert!(left_out(&all, &branch, Audience::Narrator).is_empty());
    assert!(left_out_of_each(&all, &branch).is_empty());

    let apart = split(&all, &[TOM, TEODOR].map(id), id(40));
    let mut each = Vec::new();
    for (group, gone) in [(None, 62), (Some(id(40)), 61)] {
        let view = as_group(&apart, &branch, group).unwrap();
        let empty = view
            .branch
            .iter()
            .filter(|one| one.text.expose().is_empty());
        let empty: Vec<Uuid> = empty.map(|one| one.id).collect();
        assert_eq!(empty, [id(gone)]);
        assert_eq!(left_out(&view.roleplay, &branch, Audience::Narrator), empty);
        each.push(empty);
    }
    assert_eq!(left_out_of_each(&apart, &branch), each);

    // A question of Tom's is answered with what his group knows.
    let mut asked = branch.to_vec();
    let mut question = message(63, &[]);
    question.from = Speaker::Persona(id(TOM));
    question.out_of_character = Some(OutOfCharacter {
        reader: MessageReader::Everyone,
        standing: false,
    });
    asked.push(question);
    assert_eq!(left_out(&apart, &asked, Audience::Outside), [id(61)]);
}

#[test]
fn whoever_stays_here_has_not_heard_it_and_did_nothing_in_it() {
    let line = |whose, by_hand| LedgerChange {
        whose: id(whose),
        line: LedgerLine::Doing,
        now: Some("walking".into()),
        secret: false,
        by_hand,
    };
    let mut heard = message(60, &[SAM, TOM, WREN]);
    heard.ledger.changes = vec![line(TOM, false), line(WREN, false), line(TOM, true)];
    let now = unheard(&heard, id(TOM));
    assert_eq!(now.present, Present::Known(vec![id(SAM), id(WREN)]));
    assert_eq!(now.ledger.changes, [line(WREN, false), line(TOM, true)]);
    // What they said themselves, and an imported chat.
    heard.from = Speaker::Persona(id(TOM));
    assert_eq!(unheard(&heard, id(TOM)), heard);
    heard.from = Speaker::Narrator;
    heard.present = Present::Unknown;
    assert_eq!(unheard(&heard, id(TOM)), heard);
}
