//! Stand-in until the map's thread hands over the layout.

use std::collections::{HashMap, VecDeque};

use inn_protocol::{MapPlace, MapPoint, StoryMap};

pub struct Ground {
    places: Vec<MapPlace>,
    ways: Vec<[MapPlace; 2]>,
}

pub struct Route {
    pub points: Vec<MapPoint>,
    pub messages: u32,
}

pub fn draw(_: &StoryMap, places: &[MapPlace], ways: &[[MapPlace; 2]]) -> Ground {
    Ground {
        places: places.to_vec(),
        ways: ways.to_vec(),
    }
}

impl Ground {
    pub fn route(&self, from: &MapPlace, to: &MapPlace) -> Option<Route> {
        if ![from, to].iter().all(|place| self.places.contains(place)) {
            return None;
        }
        let mut far = HashMap::from([(from, 0)]);
        let mut next = VecDeque::from([from]);
        while let Some(at) = next.pop_front() {
            for [a, b] in &self.ways {
                let to = if a == at {
                    b
                } else if b == at {
                    a
                } else {
                    continue;
                };
                if !far.contains_key(to) {
                    far.insert(to, far[at] + 1);
                    next.push_back(to);
                }
            }
        }
        Some(Route {
            points: Vec::new(),
            messages: far.get(to).copied().unwrap_or(2).clamp(1, 4),
        })
    }
}
