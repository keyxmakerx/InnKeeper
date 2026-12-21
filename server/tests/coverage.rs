//! Fails when a route exists that the privacy test never calls.

use std::{fs, path::Path};

fn sources(folder: &Path, all: &mut String) {
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            sources(&path, all);
        } else {
            all.push_str(&fs::read_to_string(path).unwrap());
        }
    }
}

#[test]
fn the_privacy_test_calls_every_route() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut code = String::new();
    sources(&root.join("src"), &mut code);
    // Without spaces, so it does not matter how a long call is wrapped.
    let code: String = code.split_whitespace().collect();
    let test = fs::read_to_string(root.join("tests/privacy.rs")).unwrap();

    let mut routes = 0;
    for call in code.split(".route(").skip(1) {
        let path = call
            .strip_prefix('"')
            .and_then(|rest| rest.split('"').next())
            .expect("write each route's address in the call, so this test can read it");
        // The catch-all answers and the hidden /admin hold no feature.
        if path.contains("{*") || path.starts_with("/admin") {
            continue;
        }
        routes += 1;
        let fixed = path.split('{').next().unwrap();
        assert!(test.contains(fixed), "add {path} to tests/privacy.rs");
    }
    assert!(routes > 0, "no routes were found");
}
