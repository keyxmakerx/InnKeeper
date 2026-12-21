# Shared parts

The Hearthlight look, for the app and for /admin. `npm run gallery` shows every
part on one page at http://localhost:5176.

- Parts take plain values and report changes. Nothing here imports from
  `src/app`, `src/admin` or `src/protocol`.
- Colours come from the variables in `theme.css`, never written into a screen.
  `--line` only divides. `--edge` outlines something you can use.
- Give the part of a page that belongs to a scene a tint class (`tintClass`), and
  anything about one character a voice class (`voiceClass`). Then use `--acc` and
  `--voice`.
- Below 640px wide is a phone.
- Characters are shown in arches and scenes in rectangles. A character's model is
  always visible beside its name.

| Part | For |
|---|---|
| `Frame` | The app: navigation at the side, or along the bottom of a phone |
| `TopFrame` | /admin, and pages before sign-in: a bar along the top |
| `Button`, `IconButton` | Doing something. `href` makes a `Button` a link |
| `TextField`, `TextArea`, `Select`, `Slider` | Fields, with label, hint and error |
| `Field` | The label, hint and error around a control of your own |
| `Switch` | On or off at once, or with `look="box"` a box to tick in a form |
| `Segments`, `OptionCards` | Choosing one of a few. Cards when each needs a sentence |
| `Choice` | A drop-down without a label of its own, for the middle of a line |
| `NumberField`, `WordsField` | A number in a sentence, a list of words |
| `SearchField` | Searching a list |
| `Notice` | Something to know, a warning or a problem |
| `Dialog` | A question or short form. Comes up from the bottom on a phone |
| `Toasts`, `toast()` | A short word about what just happened |
| `Helper` | The assistant: a button on a computer, pulled up on a phone |
| `Icon` | Our own drawings, listed in `icons.ts` |

Characters, lore, events and rules are all pieces:

| Part | For |
|---|---|
| `CharacterCard`, `SceneCard` | Leading to one, in a collection |
| `Portrait`, `ModelTag`, `KindBadge`, `ImportanceMarks` | Showing one thing about a piece |
| `ModelPicker`, `ImportancePicker`, `UsageField`, `LinkPicker` | Changing it |
| `SectionEditor` | Its sections. `adjust` asks the assistant for one of them |
| `PlanEditor` | When an event starts and how it can end |
| `SettingsForm` | Temperature and the like, from a table of rows |
| `LongList` | Thousands of cards, drawing only those near the screen |

## The page of one story

Everything is changed where it stands: no tabs, no second screen, no Save button.
`e2e/gallery/Whole.svelte` (`#stories` in the gallery) puts it all together.

- `OnePage` is the frame, with links, search and scrolling. It fills a `Frame`
  that is `slim` and `bare`. Each `PagePart` inside has the id of its link.
- `StoryFront` and `WaysIn` come first.
- `PieceList` holds the rows, in a `Fold` when there are many. `open` is one id
  for the whole page, and that row unfolds as an `OpenPiece` with a `SideBlock`
  for each thing at the side. Rows out of sight stay on the page but are not
  drawn, so that the browser's own search finds them.
- Keep one `History` for the page. Call `add` before each change, with a name for
  the place, and put an `UndoButton` with that name there. Only the one beside
  the last change shows.
- `SavedNote` says when a change has not reached the server. `SharedNote` says
  that other stories use a piece too.

A new part goes on the gallery page (`e2e/gallery`), which the browser tests
check for contrast, labels and keyboard use in light and dark, on a computer and
a phone.

Fonts: Grenze and Hanken Grotesk, both under the SIL Open Font License, kept
beside them in `fonts/`.
