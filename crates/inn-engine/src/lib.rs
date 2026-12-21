//! Character cards, lorebooks, prompt assembly and group turns. Runs in the
//! browser as WebAssembly.
//!
//! No network and no storage in this crate. Everything it reads is private to
//! the user, and imported files are untrusted: the types here never print
//! their contents, and errors never quote the input.

mod card;
mod decorators;
mod error;
mod lenient;
mod lorebook;
pub mod memory;
mod png;
pub mod story;

pub use card::{Card, DepthNote, ImportedCard, NoteRole, SourceFormat};
pub use error::ImportError;
pub use lorebook::{Entry, Lorebook};

/// Gives types that hold private text a `Debug` that shows only their name.
macro_rules! private_debug {
    ($($name:ty),+ $(,)?) => {$(
        impl std::fmt::Debug for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(concat!(stringify!($name), " [private]"))
            }
        }
    )+};
}
pub(crate) use private_debug;
