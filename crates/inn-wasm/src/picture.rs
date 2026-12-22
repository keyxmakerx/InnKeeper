//! Pictures for the public library.

use wasm_bindgen::prelude::wasm_bindgen;

/// Removes everything but the picture from a file the page has just redrawn.
/// Returns nothing if the server would still refuse it.
#[wasm_bindgen(js_name = cleanPicture)]
pub fn clean_picture(data: &[u8]) -> Option<Vec<u8>> {
    inn_picture::clean(data)
}
