//! The Ledger of one open roleplay. Values cross as JSON text, and
//! `web/src/engine/ledger.ts` gives them types.

use inn_engine::estimate_tokens;
use inn_engine::ledger::{Ledger, LedgerPerson};
use inn_engine::memory::Limits;
use inn_protocol::Worn;
use uuid::Uuid;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::engine::{Answer, failed, read, write};

/// Keeps the messages and the request that is out inside WebAssembly.
#[wasm_bindgen]
pub struct LedgerKeeper(Ledger);

fn room(tokens: usize) -> Limits<'static> {
    Limits {
        tokens,
        count: &estimate_tokens,
    }
}

#[wasm_bindgen]
impl LedgerKeeper {
    #[wasm_bindgen(constructor)]
    pub fn new(settings: &str) -> Result<Self, String> {
        Ok(Self(Ledger::new(read(settings)?)))
    }

    #[wasm_bindgen(js_name = setSettings)]
    pub fn set_settings(&mut self, settings: &str) -> Result<(), String> {
        self.0.set_settings(read(settings)?);
        Ok(())
    }

    #[wasm_bindgen(js_name = setMap)]
    pub fn set_map(&mut self, map: &str) -> Result<(), String> {
        self.0.set_map(read(map)?);
        Ok(())
    }

    #[wasm_bindgen(js_name = setChat)]
    pub fn set_chat(&mut self, from: usize, messages: &str) -> Result<(), String> {
        self.0.set_chat(from, read(messages)?);
        Ok(())
    }

    pub fn page(&self, whose: &str, reader: &str) -> Answer {
        write(&self.0.page(read(whose)?, read(reader)?))
    }

    #[wasm_bindgen(js_name = seenNow)]
    pub fn seen_now(&self) -> Answer {
        write(&self.0.seen_now())
    }

    pub fn due(&self, from: usize, at_least: usize) -> Answer {
        write(&self.0.due(from, at_least))
    }

    #[wasm_bindgen(js_name = hasMoved)]
    pub fn has_moved(&self, from: usize) -> bool {
        self.0.has_moved(from)
    }

    pub fn ask(&mut self, due: &str, people: &str, tokens: usize) -> Answer {
        let people: Vec<LedgerPerson> = read(people)?;
        write(&self.0.ask(read(due)?, &people, room(tokens)))
    }

    pub fn answer(&mut self, answer: &str) -> Answer {
        write(&self.0.answer(answer).map_err(failed)?)
    }

    pub fn write(&mut self, whose: &str, line: &str, now: &str, secret: Option<bool>) -> Answer {
        let noted = self.0.write(read(whose)?, &read(line)?, read(now)?, secret);
        write(&noted.map_err(failed)?)
    }

    pub fn wear(&mut self, whose: &str, outfit: &str) -> Answer {
        let outfit: Vec<Worn> = read(outfit)?;
        write(&self.0.wear(read(whose)?, &outfit).map_err(failed)?)
    }

    pub fn moods(&self, people: &str, left_out: &str) -> Answer {
        let (people, left_out): (Vec<Uuid>, Vec<Uuid>) = (read(people)?, read(left_out)?);
        write(&self.0.moods(&people, &left_out))
    }

    pub fn tell(
        &self,
        reader: &str,
        stage: &str,
        people: &str,
        left_out: &str,
        tokens: usize,
    ) -> Answer {
        let left_out: Vec<Uuid> = read(left_out)?;
        let stage: Vec<Uuid> = read(stage)?;
        let people: Vec<LedgerPerson> = read(people)?;
        write(
            &self
                .0
                .tell(read(reader)?, &stage, &people, &left_out, room(tokens)),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_are_codes_and_never_quote_the_input() {
        assert_eq!(
            LedgerKeeper::new("MARKER").err(),
            Some("\"bad_input\"".into())
        );
        let mut keeper = LedgerKeeper::new("{}").unwrap();
        let bad = Err("\"bad_input\"".to_owned());
        assert_eq!(
            keeper.set_chat(0, "[{\"MARKER\": 1}]"),
            Err("\"bad_input\"".into())
        );
        assert_eq!(keeper.page("\"MARKER\"", "\"narrator\""), bad);
        assert_eq!(keeper.answer("MARKER"), Err("\"outdated\"".into()));
        assert_eq!(keeper.due(0, 1), Ok("null".into()));
    }
}
