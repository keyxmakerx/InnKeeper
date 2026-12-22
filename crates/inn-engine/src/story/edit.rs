use std::fmt;

use inn_protocol::{Piece, Section, StoryProblem};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

/// A new text for one section, as the assistant proposes it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct SectionEdit {
    pub section: Uuid,
    /// The text that the change was made for.
    pub before: String,
    pub after: String,
}

crate::private_debug!(SectionEdit);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum EditError {
    /// The section is gone.
    NoSection,
    Locked,
    /// The section is a note that no AI may read.
    ForNoAi,
    /// The section has changed since, so the user would lose something.
    Changed,
    Refused(StoryProblem),
}

impl fmt::Display for EditError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::NoSection => "no such section",
            Self::Locked => "the section is locked",
            Self::ForNoAi => "no AI may read the section",
            Self::Changed => "the section has changed since",
            Self::Refused(_) => "the result is not valid",
        })
    }
}

impl std::error::Error for EditError {}

/// Changes the text of one section and nothing else. A failed edit changes
/// nothing. For a scene, call `check` on it afterwards.
pub fn edit_section(sections: &mut [Section], edit: &SectionEdit) -> Result<(), EditError> {
    let section = sections
        .iter_mut()
        .find(|section| section.id == edit.section)
        .ok_or(EditError::NoSection)?;
    if section.locked {
        return Err(EditError::Locked);
    }
    if *section.text.expose() != edit.before {
        return Err(EditError::Changed);
    }
    section.text = edit.after.clone().into();
    Ok(())
}

pub fn edit_piece(piece: &Piece, edit: &SectionEdit) -> Result<Piece, EditError> {
    let mut changed = piece.clone();
    edit_section(&mut changed.sections, edit)?;
    changed.check().map_err(EditError::Refused)?;
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use inn_protocol::Reader;

    use super::super::testing::{id, piece, section};
    use super::*;

    #[test]
    fn only_the_named_section_changes() {
        let mut wren = piece(1, "Wren");
        wren.sections = vec![
            section(11, "Looks", "Tall.", Reader::Everyone),
            section(12, "Past", "Sea.", Reader::Character),
        ];
        let edit = |number, before: &str, after: &str| SectionEdit {
            section: id(number),
            before: before.to_owned(),
            after: after.to_owned(),
        };
        let changed = edit_piece(&wren, &edit(11, "Tall.", "Short.")).unwrap();
        let mut expected = wren.clone();
        expected.sections[0].text = "Short.".to_owned().into();
        assert_eq!(changed, expected);

        assert_eq!(
            edit_piece(&wren, &edit(13, "", "")),
            Err(EditError::NoSection)
        );
        assert_eq!(
            edit_piece(&wren, &edit(12, "River.", "")),
            Err(EditError::Changed)
        );
        let long = "a".repeat(100_001);
        assert!(matches!(
            edit_piece(&wren, &edit(12, "Sea.", &long)),
            Err(EditError::Refused(_))
        ));
        wren.sections[1].locked = true;
        assert_eq!(
            edit_piece(&wren, &edit(12, "Sea.", "River.")),
            Err(EditError::Locked)
        );
    }
}
