//! A crash must not print what the code was working on. Runs alone, because the
//! crash report and the log belong to the whole process.

use std::{
    io::{self, Write},
    sync::{Arc, Mutex},
};

use innkeeper_server::logging;

#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl Write for Captured {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[test]
fn a_crash_is_logged_by_place_only() {
    let log = Captured::default();
    let writer = log.clone();
    logging::start(move || writer.clone());
    logging::install_panic_hook();

    let crash = std::panic::catch_unwind(|| panic!("zebra-marker-7731"));

    drop(std::panic::take_hook());
    assert!(crash.is_err());
    let logged = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
    assert!(logged.contains("crash.rs"), "{logged}");
    assert!(!logged.contains("zebra-marker-7731"));
}
