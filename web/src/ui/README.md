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
| `Segments` | Choosing one of a few |
| `SearchField` | Searching a list |
| `Notice` | Something to know, a warning or a problem |
| `Dialog` | A question or short form. Comes up from the bottom on a phone |
| `Icon` | Our own drawings, listed in `icons.ts` |

A new part goes on the gallery page (`e2e/gallery`), which `e2e/gallery.spec.ts`
checks for contrast, labels and keyboard use in light and dark, on a computer and
a phone.

Fonts: Grenze and Hanken Grotesk, both under the SIL Open Font License, kept
beside them in `fonts/`.
