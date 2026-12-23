//! Browser bindings. Keep these thin: logic belongs in the crates they wrap.

mod engine;
mod ledger;
mod library;
mod map;
mod memory;
mod own;
mod picture;
mod providers;
mod saved;
mod story;
mod together;
mod vault;

use wasm_bindgen::prelude::wasm_bindgen;

/// Version of the shared core, so the page can tell it loaded.
#[wasm_bindgen(js_name = coreVersion)]
pub fn core_version() -> String {
    env!("CARGO_PKG_VERSION").to_owned()
}
