//! Pictures, as files.

use wasm_bindgen::prelude::wasm_bindgen;

/// Removes everything but the picture from a file that the page has just redrawn
/// or an AI service has made.
/// Returns nothing if the server would still refuse it.
#[wasm_bindgen(js_name = cleanPicture)]
pub fn clean_picture(data: &[u8]) -> Option<Vec<u8>> {
    inn_picture::clean(data)
}
