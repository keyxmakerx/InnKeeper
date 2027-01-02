//! Who might walk in, because the last message named them or came to their lore.

use inn_protocol::Piece;
use uuid::Uuid;

use super::reading::{Audience, book_owner};
use super::scene::{Story, scene_for, words_of};
use crate::lore::calls;
use crate::work::Work;
use crate::{Arrival, ArrivalReason, Presence, arrivals};

/// Members off stage whom the last message calls for, those named first. A
/// character's lore is what stands in a lorebook of their own, and pieces that
/// link to them, or that only they link to.
///
/// Trigger words are often everyday words, so that reason suits an offer better
/// than an automatic entrance. Whoever is a spoiler is not offered for it, or the
/// offer would tell.
///
/// For the user's screen only. No AI is asked, and none may be told.
pub fn arrivals_in(story: &Story) -> Vec<Arrival> {
    let Some(scene) = scene_for(story, Audience::Narrator) else {
        return Vec::new();
    };
    let Some((_, line)) = scene.story().next_back() else {
        return Vec::new();
    };
    let mut found = arrivals(&scene);
    // Nobody can call whom they do not know of, and who came would tell.
    let is_spoiler = |id| {
        story
            .characters
            .iter()
            .any(|one| one.id == id && one.spoiler)
    };
    for one in found.iter_mut().filter(|one| is_spoiler(one.id)) {
        if one.reason == ArrivalReason::SpokenTo {
            one.reason = ArrivalReason::Named;
        }
    }

    let saved = &story.roleplay;
    let in_cast = |piece: &&Piece| saved.cast.iter().any(|member| member.piece == piece.id);
    let cast: Vec<&Piece> = story.characters.iter().filter(in_cast).collect();
    let work = Work::new();
    let macros = scene.macros("");
    let called = |lore: &Piece, look_back: Option<u32>, char: &str| {
        let adjusted = saved.adjusted.iter().find(|a| a.piece == lore.id);
        let usage = adjusted.and_then(|a| a.usage.as_ref());
        let usage = usage.unwrap_or(&lore.usage);
        let mut words = words_of(lore, usage);
        words.look_back = words.look_back.or(look_back);
        let macros = crate::Macros {
            char: char.to_owned(),
            ..macros.clone()
        };
        usage.enabled && lore.plan.is_none() && calls(&words, &macros, &line.text, &work)
    };

    for member in &saved.cast {
        let persona = saved.personas.iter().any(|p| p.id == member.piece);
        let known = found.iter().any(|arrival| arrival.id == member.piece);
        if member.place == Presence::Stage || persona || known {
            continue;
        }
        let Some(piece) = cast.iter().find(|piece| piece.id == member.piece) else {
            continue;
        };
        if piece.spoiler {
            continue;
        }
        let name = piece.name.expose();
        let theirs = |lore: &Piece, book: Uuid| {
            let only_they_link = || {
                let mut linking = cast.iter().filter(|other| other.links.contains(&lore.id));
                linking.next().is_some_and(|other| other.id == piece.id) && linking.next().is_none()
            };
            lore.links.contains(&piece.id)
                || book_owner(book, cast.iter().copied()) == Some(piece.id)
                || only_they_link()
        };
        // Lorebooks of the roleplay, of theirs and of whoever is on stage.
        let lore = story.books.iter().any(|from| {
            let used = saved.books.contains(&from.book.id) || {
                let mut owners = cast.iter().filter_map(|piece| piece.voice.as_ref());
                owners.any(|voice| voice.books.contains(&from.book.id))
            };
            used && from
                .pieces
                .iter()
                .any(|lore| theirs(lore, from.book.id) && called(lore, from.book.look_back, name))
        });
        if lore || called(piece, None, name) {
            found.push(Arrival {
                id: piece.id,
                reason: ArrivalReason::Lore,
            });
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use inn_protocol::{
        PersonaKind, Private, RoleplayMember, RoleplayPersona, SavedMessage, Speaker, Voice,
        VoiceSettings,
    };
    use serde_json::json;

    use super::super::testing::{id, piece};
    use super::*;
    use crate::StoryBook;

    fn said(text: &str) -> SavedMessage {
        serde_json::from_value(json!({
            "id": id(60), "after": null, "written": 0, "from": Speaker::Persona(id(9)),
            "text": text, "hidden": false, "present": { "known": [] }, "out_of_character": null,
        }))
        .unwrap()
    }

    fn about(n: u128, word: &str) -> Piece {
        let mut lore = piece(n, "Lore");
        lore.usage.words.any = vec![word.to_owned().into()];
        lore
    }

    fn book(n: u128, pieces: Vec<Piece>) -> StoryBook {
        StoryBook {
            book: serde_json::from_value(json!({ "id": id(n), "name": "Lore" })).unwrap(),
            pieces,
        }
    }

    /// Wren (1) is on stage, Ilse (2) and Otto (3) are not. The user is Sam (9).
    fn story(text: &str) -> Story {
        let personas = vec![RoleplayPersona {
            id: id(9),
            kind: PersonaKind::Persona,
        }];
        let mut roleplay: inn_protocol::SavedRoleplay = serde_json::from_value(json!({
            "id": id(50), "name": "The ferry", "playing": id(9), "seed": 7, "personas": personas,
        }))
        .unwrap();
        roleplay.cast = (1..4)
            .map(|n| RoleplayMember {
                piece: id(n),
                place: if n == 1 {
                    Presence::Stage
                } else {
                    Presence::Away
                },
                muted: false,
                group: None,
                voice: VoiceSettings::default(),
            })
            .collect();
        roleplay.books = vec![id(20)];
        let character = |n, name| Piece {
            voice: Some(Voice::default()),
            ..piece(n, name)
        };
        let mut ilse = character(2, "Ilse");
        ilse.voice.as_mut().unwrap().books = vec![id(30)];
        ilse.links = vec![id(22), id(23)];
        let mut otto = character(3, "Otto");
        otto.links = vec![id(23)];
        let mut bell = about(21, "bell");
        bell.links = vec![id(3)];
        Story {
            roleplay,
            branch: vec![said(text)],
            characters: vec![character(1, "Wren"), ilse, otto, piece(9, "Sam")],
            books: vec![
                book(20, vec![bell, about(22, "lantern"), about(23, "river")]),
                book(30, vec![about(31, "{{char}}'s cat"), about(32, "harbour")]),
                // Not of this roleplay.
                book(40, vec![about(41, "cloud")]),
            ],
            chosen: None,
            short: Vec::new(),
            met: Vec::new(),
            user: None,
            changed: Vec::new(),
            ways: Vec::new(),
            beyond: Vec::new(),
            levels: None,
            close: None,
            turn_seed: 1,
        }
    }

    fn found(story: &Story) -> Vec<(Uuid, ArrivalReason)> {
        let found = arrivals_in(story).into_iter();
        found.map(|arrival| (arrival.id, arrival.reason)).collect()
    }

    #[test]
    fn lore_calls_for_whose_it_is() {
        use ArrivalReason::{Lore, Named};
        let (ilse, otto) = (id(2), id(3));
        for (text, expected) in [
            // In her own lorebook, though she is not on stage.
            ("To the harbour!", vec![(ilse, Lore)]),
            ("Is that Ilse's cat?", vec![(ilse, Named)]),
            // It links to him.
            ("The bell rings.", vec![(otto, Lore)]),
            // Only she links to it, but both to the river.
            ("Light the lantern.", vec![(ilse, Lore)]),
            ("The river is high.", vec![]),
            ("A cloud, Wren.", vec![]),
            ("Otto, the harbour!", vec![(otto, Named), (ilse, Lore)]),
        ] {
            assert_eq!(found(&story(text)), expected, "{text}");
        }
    }

    #[test]
    fn nobody_is_called_who_should_not_be() {
        let mut off = story("The harbour.");
        off.books[1].pieces[1].usage.enabled = false;
        assert!(found(&off).is_empty());

        let mut spoiler = story("The harbour.");
        spoiler.characters[1].spoiler = true;
        assert!(found(&spoiler).is_empty());

        let mut called = story("\"Ilse?\"");
        assert_eq!(found(&called), [(id(2), ArrivalReason::SpokenTo)]);
        called.characters[1].spoiler = true;
        assert_eq!(found(&called), [(id(2), ArrivalReason::Named)]);

        let mut hidden = story("The harbour.");
        hidden.branch[0].hidden = true;
        assert!(found(&hidden).is_empty());

        let mut persona = story("The harbour.");
        persona.roleplay.personas.push(RoleplayPersona {
            id: id(2),
            kind: PersonaKind::Character,
        });
        assert!(found(&persona).is_empty());

        let mut own = story("A feather falls.");
        own.characters[2].usage.words.any = vec![Private::from("feather".to_owned())];
        assert_eq!(found(&own), [(id(3), ArrivalReason::Lore)]);
    }
}
