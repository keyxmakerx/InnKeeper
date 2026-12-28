//! Places of a story that turned out to be one.

use std::collections::{HashMap, HashSet};

use inn_protocol::{MapHome, MapPlace, StoryMap};
use uuid::Uuid;

use super::rooms::renamed;
use crate::story::Same;

/// The maps, and where people usually are, as if each place had always been the one
/// it is. What the user drew at a place that is another now stays with that one.
///
/// Where the other one has a spot, a map or a home of its own, that counts. Then the
/// first keeps its id here, so it is not drawn, and is back if the story takes the
/// joining back.
pub fn maps_here(maps: &mut [StoryMap], homes: &mut Vec<MapHome>, same: &[Same]) {
    if same.is_empty() {
        return;
    }
    let same: HashMap<Uuid, Uuid> = same.iter().map(|one| (one.piece, one.is)).collect();
    let now = |place: &MapPlace| match place {
        MapPlace::Piece(id) => same.get(id).map(|id| MapPlace::Piece(*id)),
        // A room of it, by the id that it has from its house.
        MapPlace::Loose(_) => same
            .iter()
            .find_map(|(id, is)| renamed(place, &MapPlace::Piece(*id), &MapPlace::Piece(*is))),
    };
    let rename = |place: &mut MapPlace, taken: &mut HashSet<MapPlace>| {
        if let Some(other) = now(place).filter(|other| taken.insert(other.clone())) {
            *place = other;
        }
    };
    let always = |place: &mut MapPlace| {
        if let Some(other) = now(place) {
            *place = other;
        }
    };

    // A place does not lie inside itself.
    let end = |place: &MapPlace| now(place).unwrap_or_else(|| place.clone());
    for map in maps.iter_mut() {
        map.within.retain(|one| end(&one.place) != end(&one.inside));
    }
    let mut maps: Vec<&mut StoryMap> = maps.iter_mut().collect();
    // Whatever order the app loaded them in.
    maps.sort_unstable_by_key(|map| map.id);
    let mut placed: HashSet<MapPlace> = HashSet::new();
    let mut mapped: HashSet<MapPlace> = HashSet::new();
    for map in &maps {
        placed.extend(map.spots.iter().map(|one| one.place.clone()));
        placed.extend(map.within.iter().map(|one| one.place.clone()));
        placed.extend(map.left_off.iter().cloned());
        mapped.extend(map.inside.clone());
    }
    for map in maps {
        if let Some(inside) = &mut map.inside {
            rename(inside, &mut mapped);
        }
        for spot in &mut map.spots {
            rename(&mut spot.place, &mut placed);
        }
        for one in &mut map.within {
            rename(&mut one.place, &mut placed);
            always(&mut one.inside);
        }
        let ends = |from: &MapPlace, to: &MapPlace| {
            let mut ends = [from, to].map(|place| String::from(place.clone()));
            ends.sort_unstable();
            ends
        };
        let ways = map.ways.iter();
        let mut known: HashSet<_> = ways.map(|way| ends(&way.from, &way.to)).collect();
        for way in &mut map.ways {
            let (from, to) = (end(&way.from), end(&way.to));
            if from != to && known.insert(ends(&from, &to)) {
                (way.from, way.to) = (from, to);
            }
        }
        let stairs = map.stairs.iter_mut().map(|one| &mut one.belongs);
        let shapes = map.shapes.iter_mut().map(|one| &mut one.belongs);
        let things = map.things.iter_mut().map(|one| &mut one.belongs);
        let sown = map.sown.iter_mut().map(|one| &mut one.belongs);
        let markers = map.markers.iter_mut().map(|one| &mut one.belongs);
        let belongs = stairs.chain(shapes).chain(things).chain(sown);
        belongs.chain(markers).flatten().for_each(always);
    }

    // Whoever is meant keeps their own.
    homes.sort_by_key(|home| same.contains_key(&home.who));
    let mut housed = HashSet::new();
    homes.retain_mut(|home| {
        home.who = same.get(&home.who).copied().unwrap_or(home.who);
        always(&mut home.place);
        housed.insert(home.who)
    });
}

#[cfg(test)]
mod tests {
    use inn_protocol::{MapSpot, MapWay, MapWithin, first_map};

    use super::*;

    fn on(number: u128) -> MapPlace {
        MapPlace::Piece(Uuid::from_u128(number))
    }

    fn spot(number: u128) -> MapSpot {
        serde_json::from_value(serde_json::json!({
            "place": on(number), "floor": Uuid::nil(), "at": [number, number],
        }))
        .unwrap()
    }

    fn way(from: u128, to: u128) -> MapWay {
        MapWay {
            from: on(from),
            to: on(to),
            bends: Vec::new(),
            gone: false,
        }
    }

    #[test]
    fn what_was_drawn_at_a_joined_place_stays_with_the_other() {
        let mut map = StoryMap::new(first_map(Uuid::nil()), String::new().into());
        map.spots = vec![spot(1), spot(2), spot(3)];
        map.ways = vec![way(1, 3), way(2, 1), way(3, 2)];
        map.within = vec![MapWithin {
            place: on(5),
            inside: on(1),
        }];
        let mut inner = StoryMap::new(Uuid::from_u128(9), String::new().into());
        inner.inside = Some(on(1));
        let mut maps = [inner, map];
        let home = |who, place| MapHome {
            who: Uuid::from_u128(who),
            place: on(place),
        };
        let mut homes = vec![home(21, 3), home(22, 1)];
        let same = |piece, is| Same {
            piece: Uuid::from_u128(piece),
            is: Uuid::from_u128(is),
        };

        let mut other = maps.clone();
        maps_here(&mut other, &mut homes, &[same(1, 4), same(21, 22)]);
        let places = |map: &StoryMap| {
            map.spots
                .iter()
                .map(|s| s.place.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(places(&other[1]), [on(4), on(2), on(3)]);
        assert_eq!(other[0].inside, Some(on(4)));
        assert_eq!(other[1].within[0].inside, on(4));
        assert_eq!(homes, [home(22, 4)]);

        // Of a place and one inside of it, the spot is left.
        for (piece, is) in [(5, 1), (1, 5)] {
            let mut one = maps.clone();
            maps_here(&mut one, &mut homes, &[same(piece, is)]);
            assert_eq!(places(&one[1]), [on(is), on(2), on(3)]);
            assert!(one[1].within.is_empty());
        }

        // One that has its own spot keeps it, and no way is there twice or leads back.
        maps_here(&mut maps, &mut homes, &[same(1, 2)]);
        assert_eq!(places(&maps[1]), [on(1), on(2), on(3)]);
        assert_eq!(maps[1].ways, [way(1, 3), way(2, 1), way(3, 2)]);
        assert_eq!(maps[0].inside, Some(on(2)));
        for map in &maps {
            map.check().unwrap();
        }
    }
}
