//! Automatic memory of one open roleplay. Values cross as JSON text, and
//! `web/src/engine/memory.ts` gives them types.

use inn_engine::memory::{Action, Keeper, Likeness, Message, PieceRef, Record};
use js_sys::Function;
use wasm_bindgen::prelude::wasm_bindgen;
use wasm_bindgen::{JsError, JsValue};

use crate::engine::{Answer, failed, read, write};

/// Holds the decrypted memory and messages until the page frees it.
#[wasm_bindgen]
#[derive(Default)]
pub struct MemoryKeeper(Keeper);

/// Asks the page for a fresh record id.
fn fresh(new_id: &Function) -> String {
    let id = new_id.call0(&JsValue::NULL).ok();
    match id.and_then(|id| id.as_string()) {
        Some(id) => id,
        None => wasm_bindgen::throw_val(JsError::new("no record id").into()),
    }
}

#[wasm_bindgen]
impl MemoryKeeper {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// Takes in a stored record. An error means that this one cannot be read.
    pub fn put(&mut self, record: &str) -> Result<(), String> {
        self.0.put(read::<Record>(record)?);
        Ok(())
    }

    #[wasm_bindgen(js_name = setUnreadable)]
    pub fn set_unreadable(&mut self, id: String, is_note: bool) {
        self.0.set_unreadable(id, is_note);
    }

    #[wasm_bindgen(js_name = takeOut)]
    pub fn take_out(&mut self, id: &str) {
        self.0.take_out(id);
    }

    pub fn record(&self, id: &str) -> Result<Option<String>, String> {
        self.0.record(id).map(|record| write(&record)).transpose()
    }

    #[wasm_bindgen(js_name = setChat)]
    pub fn set_chat(&mut self, from: usize, messages: &str, personas: &str) -> Result<(), String> {
        let messages: Vec<Message> = read(messages)?;
        let fits = self.0.set_chat(from, messages, read(personas)?);
        fits.then_some(()).ok_or_else(|| "\"bad_input\"".to_owned())
    }

    pub fn due(&self, settings: &str, left_out: usize) -> Answer {
        let due = self.0.due(&read(settings)?, left_out);
        write(&due.map(|due| [due.start, due.end]))
    }

    pub fn ask(
        &mut self,
        run: String,
        from: usize,
        to: usize,
        pieces: &str,
        tokens: usize,
        tries: usize,
    ) -> Answer {
        let pieces: Vec<PieceRef> = read(pieces)?;
        write(&self.0.ask(run, from..to, &pieces, tokens, tries))
    }

    #[wasm_bindgen(js_name = setQuestions)]
    pub fn set_questions(&mut self, questions: &str) -> Result<(), String> {
        self.0.set_questions(read(questions)?);
        Ok(())
    }

    #[wasm_bindgen(js_name = askToCondense)]
    pub fn ask_to_condense(
        &mut self,
        run: String,
        stage: &str,
        apart: &str,
        memories: usize,
        tokens: usize,
    ) -> Answer {
        let stage: Vec<String> = read(stage)?;
        let apart: Vec<Vec<String>> = read(apart)?;
        write(
            &self
                .0
                .ask_to_condense(run, &stage, &apart, memories, tokens),
        )
    }

    /// JavaScript counts time in floating point numbers.
    #[wasm_bindgen(js_name = setTime)]
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    pub fn set_time(&mut self, now: f64) {
        self.0.set_time(now as u64);
    }

    pub fn answer(&mut self, run: &str, answer: &str, pieces: &str, new_id: &Function) -> Answer {
        let pieces: Vec<PieceRef> = read(pieces)?;
        let outcome = self.0.answer(run, answer, &pieces, || fresh(new_id));
        write(&outcome.map_err(failed)?)
    }

    pub fn skip(&mut self, run: &str, by: &str) -> Answer {
        write(&self.0.skip(run, by))
    }

    #[wasm_bindgen(js_name = worthAnotherLook)]
    pub fn worth_another_look(&self, by: Option<String>) -> Answer {
        write(&self.0.worth_another_look(by.as_deref()))
    }

    #[wasm_bindgen(js_name = askAgain)]
    pub fn ask_again(&mut self, run: String, old: &str, pieces: &str, tokens: usize) -> Answer {
        let pieces: Vec<PieceRef> = read(pieces)?;
        write(&self.0.ask_again(run, old, &pieces, tokens))
    }

    pub fn looked(&mut self, run: &str, by: &str) -> Answer {
        write(&self.0.looked(run, by))
    }

    pub fn skipped(&self) -> Answer {
        write(&self.0.skipped())
    }

    pub fn choose(&self, wanted: &str, tokens: usize) -> Answer {
        write(&self.0.choose(&read(wanted)?, tokens))
    }

    pub fn recall(&self, wanted: &str, alike: &str, tokens: usize) -> Answer {
        let alike: Vec<Likeness> = read(alike)?;
        write(&self.0.recall(&read(wanted)?, &alike, tokens))
    }

    pub fn asks(&self, reader: &str, left_out: &str) -> Answer {
        let left_out: Vec<String> = read(left_out)?;
        write(&self.0.asks(&read(reader)?, &left_out))
    }

    pub fn comparable(&self) -> Answer {
        write(&self.0.comparable())
    }

    pub fn shown(&self) -> Answer {
        write(&self.0.shown())
    }

    #[wasm_bindgen(js_name = knownTo)]
    pub fn known_to(&self, who: &str) -> Answer {
        write(&self.0.known_to(who))
    }

    pub fn act(&mut self, action: &str, new_id: &Function) -> Answer {
        let action: Action = read(action)?;
        write(&self.0.act(action, || fresh(new_id)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_never_quote_the_input() {
        let mut keeper = MemoryKeeper::new();
        let bad = Err("\"bad_input\"".to_owned());
        assert_eq!(keeper.put(r#"{"MARKER":1}"#), bad);
        assert_eq!(keeper.set_chat(0, "MARKER", "[]"), bad);
        assert_eq!(keeper.set_questions(r#"[{"MARKER":1}]"#), bad);
        assert_eq!(keeper.set_chat(3, "[]", "[]"), bad);
        assert_eq!(keeper.choose("MARKER", 10), Err("\"bad_input\"".into()));
    }

    #[test]
    fn an_empty_roleplay_has_nothing_due() {
        let mut keeper = MemoryKeeper::new();
        assert_eq!(keeper.due("{}", 0), Ok("null".into()));
        let about = r#"{"other": {"text": "Is the bridge whole?", "known_by": "everyone"}}"#;
        let question = format!(r#"[{{"id": "q", "about": {about}}}]"#);
        assert_eq!(keeper.set_questions(&question), Ok(()));
        assert_eq!(
            keeper.ask("r".into(), 0, 5, "[]", 100, 0),
            Ok("null".into())
        );
        assert_eq!(
            keeper.ask("r".into(), 5, 2, "[]", 100, 0),
            Ok("null".into())
        );
        assert_eq!(
            keeper.ask_to_condense("r".into(), "[]", "[]", 100, 100),
            Ok("null".into())
        );
        assert_eq!(keeper.shown(), Ok("[]".into()));
    }
}
