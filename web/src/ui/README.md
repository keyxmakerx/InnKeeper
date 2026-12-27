# Shared parts

For the app and for /admin. `npm run gallery` shows every part on one page at
http://localhost:5176.

- There are three looks, Velvet, Block and Ink, and people choose one in Settings.
  Each is one file in `looks/` with values for the names below. A look may change
  colours, letters, corners, edges, movement and how a line is set. It never
  changes where something stands, what it is called or whether it is there, and no
  part or screen asks which look is on. What values cannot say is a rule at the
  end of the look's own file.
- Parts take plain values and report changes. Nothing here imports from
  `src/app`, `src/admin` or `src/protocol`.
- Colours come from variables, never written into a screen. `--line` only
  divides. `--edge` outlines something you can use. `--fill` with `--onfill` is
  the main button, `--knob` with `--onknob` any other: always give both, since a
  button can be dark on a light page.
- The page follows the picture of the story that is open. `picture.ts` takes two
  hues and a strength from it, and the look decides how light each colour is, so
  that `theme.test.ts` can check every pair of colours on every picture. Those
  colours say something about a private picture: they stay on the page and are
  never stored. What somebody picks by hand instead (`SavedRoleplay.colours`)
  is part of their story, so it is encrypted with it, and left out when shared. Without a picture, or in a browser that does not let a page read
  one, it has the colours of the inn.
- Give anything about one character a voice class (`voiceClass`), and use `--voice`.
- What stands on a picture stays dark in the light theme: give it the class
  `darkroom`, not only `color-scheme`.
- Where a picture will be and there is none, the class `unlit` draws a dark room
  with one lamp lit. A flat block of colour reads as something that failed to load.
- Corners take `--r` (`--r-tag` for a word on a colour, `--r-big` for a panel,
  `--r-pill`, `--r-face`, `--r-pic`, and `--r-round` for what is round where a look
  has round things). A dividing line is `border-image: var(--rule) 1`, or
  `--rule-down` for an upright one. A box to type in has `--box` around it and
  `--box-foot` under it.
- `melts` on the box around a picture ends it the way of the look: it fades, is
  torn, or stops at an edge. Text stands on a solid colour or on the picture's own
  shade, never on the part that ends.
- Torn paper and brush strokes are drawings used as masks (`looks/ink`), and no
  filter lies on anything that scrolls: that is slow on a phone.
- What appears on a page wears `comes`, and a list of cards `comes-each`, so that
  they settle one after another. `--quick` is for what is under a finger and
  `--calm` for what comes and goes, both with `--ease`. What has to fade or fold
  before it leaves uses `unfold` or `dissolve` from `motion.ts`.
- Nothing lifts under the pointer, nothing moves for ever beside text that is
  read, and nobody waits for a movement before they can type or tap. All of it
  stands still for people whose device asks for less motion, or who switched it off.
- Below 640px wide is a phone.
- A phone's address bar comes and goes, and `dvh` changes at every step of that, so
  nothing is as high as so many `dvh`. `Frame` fills the window by being fixed, and
  sheets and boxes count in `svh`. The page itself then has nothing to scroll.
  The keyboard makes the window smaller, because the pages ask for it with
  `interactive-widget`, and the rules for low windows are for that. An iPhone before
  iOS 27.3 doesn't know that word, and there the keyboard still lies over the page.
  `holdEnd` in `end.ts` keeps the last lines of a box in view meanwhile, as a `StoryLog` does.
- A character's model is always visible beside its name.

| Part | For |
|---|---|
| `Frame` | The app: navigation at the side, or along the bottom of a phone |
| `Strip` | In a `Frame`, above the navigation of a phone: one tap back to the story somebody is in |
| `WayBack` | First on a page that lies behind another one. On a phone the tabs go away then, and the assistant becomes a round button at the end of its line. `onclick` in place of `href` for a step back that stays on the page |
| `TopFrame` | /admin, and pages before sign-in: a bar along the top |
| `SceneShow` | Beside or above the form, before sign-in: painted scenes that move and take turns. `scenes.ts` says what moves in each. `calm` leaves only the picture on a phone |
| `Button`, `IconButton` | Doing something. `href` makes a `Button` a link |
| `TextField`, `TextArea`, `Select`, `Slider` | Fields, with label, hint and error. `type="key"` for a secret that is not the person's password |
| `Field` | The label, hint and error around a control of your own |
| `Switch` | On or off at once, or with `look="box"` a box to tick in a form |
| `Segments`, `OptionCards` | Choosing one of a few. Cards when each needs a sentence |
| `Choice` | A drop-down without a label of its own, for the middle of a line |
| `NumberField`, `WordsField` | A number in a sentence, a list of words |
| `SearchField` | Searching a list |
| `Notice` | Something to know, a warning or a problem |
| `Panel` | Things that belong together, on a surface of their own with a title and an icon. A form page is a few of these |
| `Empty` | Where a list will be, while it has nothing: what is missing, and the buttons that put something there |
| `Banner` | The top of a page about one story or scene: its picture with its name on it |
| `Front` | The top of a page: a picture as wide as the page, the name at its foot, and what to do below. First in the page, since it reaches out over the page's padding |
| `Steps` | How far somebody is, on something that takes a few pages |
| `Dialog` | A question or short form. Comes up from the bottom on a phone |
| `Toasts`, `toast()` | A short word about what just happened, also above an open window |
| `Helper` | The assistant: a button on a computer, pulled up on a phone |
| `Icon` | Our own drawings, listed in `icons.ts` |

Characters, lore, events and rules are all pieces:

| Part | For |
|---|---|
| `CharacterCard`, `SceneCard` | Leading to one, in a collection |
| `Tile` | A story among others, two beside each other on a phone |
| `Faces` | People or places in one row that scrolls sideways, to go to or to choose one from |
| `Portrait`, `ModelTag`, `KindBadge`, `ImportanceMarks` | Showing one thing about a piece |
| `ModelPicker`, `ImportancePicker`, `UsageField`, `LinkPicker`, `Suggest` | Changing it. `Suggest` takes one of a long list or words of one's own |
| `SectionEditor` | Its sections. `adjust` asks the assistant for one of them, and `asks` says there which AI will read it. Throw `NotAdjusted` to say why it did not work. `hint` is what an empty one asks for, and `more` a line below the text of those that `has` names. `below` draws something right below each text. `readers` and `start` say who may read them, since "Only this character" fits no place or rule |
| `PlanEditor` | When an event starts and how it can end |
| `SettingsForm` | Temperature and the like, from a table of rows |
| `Pick`, `PickBar` | Choosing several of a list: the first goes around each card, the second stays in sight and says what can be done with them |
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
  drawn, so that the browser's own search finds them. `onnear` says when a row
  is about to come on screen: decrypt its picture then, not all at once.
- Keep one `History` for the page. Call `add` before each change, with a name for
  the place, and put an `UndoButton` with that name there. Only the one beside
  the last change shows.
- `SavedNote` says when a change has not reached the server.

## Playing a story

`Room` holds it all together. `e2e/gallery/Playing.svelte` does so for every page
of the gallery that shows a story being played: `#play`, `#play-12` with a dozen
people and `#play-long` with 10,000 messages. What the characters do there is
pretended. It fills a `Frame` that is `slim`, `bare` and `alone`, with a `Helper`
that is `unseen`, because the story's menu opens it.

| Part | For |
|---|---|
| `Room` | Playing a story: the picture, the lines, what is written and the bar. The same in every look, and `looks/playing.css` has what differs. It takes a `StoryLog`, `Answers`, a `PlayBar` and, on a computer, `People` |
| `Company` | In a `Room` without `People` beside it: everybody's face. A finger's first press says who it is, the second has them answer next. A mouse shows the name by resting on it |
| `Answers` | Three numbered ways to go on: a suggestion, the narrator, and the message box. `aside` is out of character, and says who else reads it: `outside` in `cast.ts` answers it, never someone in the story. `talk` counts while they talk among themselves, and `mine` asks for the person's turn |
| `PlayBar` | Below them: who is here, the newest reply once more, let them talk, a nudge, and the map. `second` takes the place of the reply once more where nobody may ask for one |
| `People` | Who is here, what they do and wear, and the AI of each. `onout` sends somebody out, `away` and `onbring` are for whoever is not in the scene. Beside the story on a computer, in a sheet on a phone |
| `BesideBox` | The dashed box one writes in beside the story |
| `WriteTabs` | Above the message box: into the story, or beside it. A soft dot says that something new was said beside it, and `WhereToWrite` explains both |
| `Agreed` | Beside the story: the few lines that go along, who hears them, and whether they last. Who hears them is one press on a face with a check mark, unlike the faces in the scene |
| `WishLine` | A line like that, changed where it stands. For those that last, with a way to take each away |
| `StoryLog` | In a `Room`: the messages. Holds 120 at most on the page, keeps the place while more are brought in, and stays at the newest only if you are there. A story with one text in it begins at its top. `at` takes it to one message |
| `Message`, `StoryNote` | One message, and a quiet line that nobody says. `onpick` opens what can be done with it, by a tap or by keyboard: the app has a sheet for that. `onall` shows all of a reply that is still appearing. Whether it stands as text, as a card or as a bubble is the reader's choice, `data-lines` on the page, and only `Message` knows about it. The words of a story take `--told`, `--told-size` and `--told-high` |
| `NextUp` | Who writes next, while there is time to cut in. Pass `held` while something is in the box, and wait with it. `ongo` lets them speak now, and `thinking` says that they have begun and have no words yet. `wait` says how long that usually takes |
| `TurnOrder` | Who speaks after whom, and the order for turn by turn. `People` numbers them with it, as `order` |
| `TalkSettings` | How many replies follow a message, the pause between them, and the limit when they talk by themselves |
| `Ledger` | What everyone is doing, wearing and feeling, in a wide `Dialog`. Give it `LedgerPage`s from `ledger.ts`, those who are here first. Whoever has `seen` is away. Every line can be corrected, locked, removed and allowed again. Clear `fresh` when it closes. With `onoutfit` it can put on the `outfits` of a page and save what is worn under a name |
| `Wardrobe` | On a character's page: their outfits by name. `LedgerSheet` with `begins`, under it, is what they start a new story with |
| `LedgerNews` | After a round: what the Ledger took from it. Opens it. With the Scribe's changes among its `news`, give it `label="Written down"` and open a `Dialog` with `WrittenDown` instead |
| `WrittenDown` | What the Ledger and the Scribe wrote down by themselves, each with Undo. One `Written` (`written.ts`) for each change |
| `MarkPicker` | In the sheet of a message: worth remembering, and why |
| `Stamp` | Time and place, which people can correct |
| `Speech` | A message's words. Colours what is said aloud, also for whoever has no colour of their own, and never makes a link or HTML |

## Screens around the stories

`e2e/gallery/screens` draws each of these screens with made-up content, so that
whoever builds the real one can see how the parts sit together: `/?screens` in the
gallery, or `/?screens#memory` for one of them.

| Part | For |
|---|---|
| `Row` | One line that unfolds where it stands: a passkey, a memory, part of a prompt. With `href` it leads to a page instead, as in Settings |
| `LibraryWall` | What others published. `library.ts` has the levels, `isSeen` and `grown`, the ages an adult item needs |
| `LevelBadge` | SFW, NSFW or Edge. `LibraryWall` puts it on every card, `large` stands above the title of an item |
| `SeenPicker` | Which levels a person comes across, and the themes they never want to see |
| `AgesField` | How old everyone is, before something sexual is shared |
| `LinkTicket` | A link that works once: copy it, stop it, when it ends. `cast` shows who is in it when it has no picture |
| `Parcel` | The copy one person gets, as a ticket: what goes along, what stays behind. Give it new `lines` at every choice |
| `Draft` | What the assistant proposes, kept or thrown away part by part. `writing` holds "keep all" back while more may come, and `hint` says something about one field, and a field with `alone` is kept only by its own button. With more than four parts it is a list whose parts open, unless `folds` is false; a field with `look` never folds. Once all is decided, one line stands for it. `note` says what to know first. `words` draws every text, so that the app can reveal characters nobody can see |
| `Easel` | A picture by an AI: waiting, being made, choosing, and a file of your own. `now` is the picture it has, shown until another is made |
| `WhoseEyes`, `KnownBy` | Seeing a page as one person sees it, and who knows a thing |
| `Remembered` | One memory, with everything a person can do to it. Give it a `MemoryView` and handle the `MemoryChange`s, both in `memory.ts` |
| `StorySoFar`, `MemoryNews`, `WriteMemory` | The summaries along a line, what the AI wrote down lately, and a memory in your own words |
| `WrittenHistory` | On the memory page, in a `Fold`: every change of the Scribe by date, 50 at a time |
| `NotSure` | On the memory page, closed: what the Scribe would do but left alone. Keep it on the page when it is empty |
| `Differing` | A text with what changed in it marked |
| `Settle` | Two devices changed the same thing: choose for each part |
| `WhoYouPlay` | Which of your people you play, and what the others do meanwhile. `playing` of `Answers` opens it |
| `AsksYou` | A character spoke to another one of yours |
| `SourceLink` | Where the source code is, and the terms. The licence asks for the first: on the pages before signing in, in Settings and in the admin pages |
| `Terms`, `Agree` | The terms everybody agrees to, and the same with the two boxes: when joining, for each admin, and once for an account from before |
| `WillBeSent` | What the AI gets with the next reply, what was left out and why |

**The map, and playing together**

| Part | For |
|---|---|
| `GroundMap` | A stored map, given as the engine keeps it. `ground.ts` turns it into what `StoryMap` wants |
| `StoryMap` | The map itself: drawn, in 3D, over a picture, or as a list. Everything on it is a button, and the arrow keys move what is picked. Only the places in sight are in the page once there are more than 60 |
| `MapTools` | The row under a map: each tool a drawing with its word. `on` for one that stays on |
| `MapBar`, `MapBrush` | While a map is changed: its tools, the line to ask for a change in words, and what the brush holds. The `MapBrush` stands inside the `MapBar` |
| `solid.ts` | The three dimensions, without a library: equal things in one draw call, nothing drawn while nothing moves, and it comes back when the device took the drawing away. Only fetched once a map is looked at in 3D, so import it with `import("./solid")`; where something is on the screen is in `camera.ts` |
| `pace.ts` | Says when a device draws too slowly to follow the finger. `StoryMap` then leaves out the floor below, and after that calls `onslow` |
| `map-things.ts`, `map-themes.ts`, `MapThing` | What things are made of, for the drawn map and for 3D alike, and the colours of each theme. A new thing is one recipe and one line in `catalogue`, see `/?screens#map-shapes` |
| `ThingPicture` | One thing on the ground of its map, for choosing it |
| `GoingTo`, `Here`, `Lift` | Going somewhere with the next message and who comes along, what is near, and the floors of a building |
| `Covered` | What one's persona did not see. `count` for several messages in a row, which then say neither where nor who |
| `Players`, `PlayedBy`, `HereNow` | Who plays whom in a shared story, and who is here or writing |
| `Usage` | How much of an AI service is used, on one line that unfolds. What a service does not say is never shown as unused |

A new part goes on the gallery page (`e2e/gallery`), which the browser tests
check for contrast, labels and keyboard use in light and dark, on a computer and
a phone. `e2e/looks.spec.ts` goes over the main screens in each look, also for
words that are cut off.

Fonts, all under the SIL Open Font License, which is kept beside them in `fonts/`:
Alegreya Sans and Figtree for Velvet, Archivo for Block, Londrina Solid and Bitter
for Ink. A browser loads only those of the look it shows.

The lantern in `mark/` is the icon of the app and of `/admin`: `tab.svg` in a
browser tab, `home.png` on a phone's home screen. The second is the first at 180
by 180 without the round corners, which phones cut themselves. The three named
`app-` are for the app alone, when somebody adds it to a home screen
(`vite.home-screen.ts`): in `app-cut.png` the lantern is smaller, so that a phone
can cut a circle out of it. The development server does not show them, the built
pages do.
