# Work split

Status: draft 8, 2026-12-22. Read `architecture.md` and `SIGNOFF.md` first.

Each piece owns its paths. Changing a path another piece owns, or anything in
`inn-protocol`, goes through the director. One piece is one branch at a time and
small pull requests, each reported to the tracking thread.

## Stage 0: foundation (director)

Workspace, server, database, content-free logging, content policy, API contract,
wasm build, Docker image and CI.

## Stage 1: can run at the same time

| Piece | Owns | Done when |
|---|---|---|
| A. Vault | `crates/inn-vault`, vault part of `crates/inn-wasm`, `web/src/app/vault` | A vault key can be made, wrapped by password, passkey and recovery code, and opened again after a reload. Swapped, altered and relabelled records are refused. Fixed test vectors pass. A test proves the passkey secret is never sent |
| B. Accounts | `server/src/auth`, `server/src/mail`, their migrations | Invite, sign-up, sign-in, passkeys, authenticator codes, wrapped-key storage, emailed reset, sessions. `CurrentUser` works for every other piece. Admin accounts and the first-start code |
| C. Record store and sync | `server/src/records`, `web/src/app/data` | Two browsers stay in step, conflicts are reported, encrypted pictures work, and no user can reach another's records |
| D. AI connections | `server/src/relay`, `crates/inn-providers`, `web/src/app/ai` | Replies stream from a global service through the server, and from a user's own service and local Ollama without it, in all three formats. The settings table (`crates/inn-protocol/src/settings.rs`) says what each format and model accepts |
| E. Engine | `crates/inn-engine`, `crates/inn-protocol/src/roleplay.rs` (the stored roleplay) | Reads V1, V2 and V3 cards, lorebooks and SillyTavern chats from real sample files. Builds a prompt within a token budget. Picks the next speaker and the model for the turn. All three narrator settings work. Settings are resolved in the plan's order, and every prompt can say what it holds and why |
| K. Library, server side | `server/src/library`, its migrations | Publish with revisions, pen names, tags, a catalogue the browser downloads and searches, public pictures, withdraw, report and take down. Unknown fields and extra picture data are refused |
| M. Memory | `crates/inn-engine/src/memory` | Requests, answers, branches, who knows what, locks and undo all work on made-up long roleplays. Agrees its place in the prompt with E |
| P. Pieces | `crates/inn-protocol/src/story.rs`, `crates/inn-engine/src/story` | Pieces, kinds, sections, importance, events and scenes exist as shared types with size limits. Cards and World Info turn into them and back without loss. Events start, end, rewind and branch correctly. Section readers are enforced by one function that E and M use |
| F. Look and feel | `web/src/ui` | The owner has signed a direction. Shared parts exist for phone and desktop, light and dark |

A and B agree on the wrapped-key format first. A leads. C, D and E do not depend
on them: tests put a `CurrentUser` on the request directly.

## First try: what everything else stands on

It merges before the rest of stage 2, and everything in it is kept. The owner
decided on 2026-12-22 not to stop here: all of stage 2 is built, and then the
whole first version is handed over. With this part alone, the owner
sets up the server, invites a person, adds an AI service, opens an example story
and plays it. The start page says that this is a trial and that its stories may
be lost, because a vault format that turns out wrong would still be changed.

| Part | Piece |
|---|---|
| Admin pages: set-up, sign-in, making and cancelling an invite, the list of users, AI services with their models. Their routes too | I |
| Sign-up with a password and a recovery code, sign-in, unlock, sign out | J |
| The app's shell: navigation, the address of each screen, settings, and the start page with what a new person sees | J |
| A user's own AI service: add, key, test, models, the default model | D, in `web/src/app/ai` |
| Two or three example stories. They are published items that ship with the web code, copied with `copy_story` when somebody opens one | P |
| Personas. For the first try a name and a description, added where a story starts | P, in `web/src/app/characters` |
| The stored roleplay and message, and prompts from pieces and their sections | E |
| Chat: the list of stories, writing and streaming, then turns and "Let them talk" | G |
| The Ledger: its rules and its request by M, its page by F, run by G | M, F, G |

Not in it: automatic memory, authenticator codes and passkeys for users, email,
the story editor, import, pictures, the library, sharing, the assistant and the
scene director. A long story therefore loses its oldest messages from the
prompt, and the chat says so when that begins.

It is done when the prompts have been tried on a small free model
with made-up scenes, a refusal or a silent service never ends up as story, and
one browser test goes the whole way from the first-start code to a second reply.

## Stage 2: the first usable version

The owner approved the look on 2026-12-21. Screens go to whoever built the part
below them: J to A, I to B, H to P, N to K and O to M. G and L are new pieces. G
starts when C, D, E and the first shared parts are merged.

The owner approved how a story is laid out on the same day: **one page** to
write it, changed in place, and **Stage** to play it, with "Read back" for
reading. F builds everything that can be seen as shared parts, which take plain
values and report changes. H and G fill them with records, the engine and AI
calls.

| Piece | Owns | Needs |
|---|---|---|
| G. Chat: the list of stories, Stage and Read back, cast and narrator, stream, stop, edit, regenerate and flip, continue, branch, rewind, model per character or roleplay | `web/src/app/chat` | A, C, D, E, F |
| H. Characters: the page of one story, the collection, personas, lorebooks, import, export | `web/src/app/characters` | A, C, D, E, F |
| L. Assistant: floating button and pull-up sheet, tools, drafts | `web/src/app/assistant` | C, D, E, F |
| N. Library screens: browse, search, publish, creator page, copy and update | `web/src/app/library` | C, F, K |
| O. Memory screens: view, edit, pin, lock, undo | `web/src/app/memory` | C, D, F, M |
| I. Admin: users, invites, global services, allowances, email, library reports | `server/src/admin`, `web/src/admin` | B, D, F |
| T. Several people in one story (architecture section 11) | `web/src/app/together`. Its formats: A. `server/src/together`: C. What may leave the host's records: E | A, C, E, F, G |
| U. Reading aloud: the voices, what is said by whom, the helper (architecture section 7) | `web/src/app/aloud`, `voice/`, `server/src/relay/speak.rs`, `crates/inn-providers/src/speech.rs`. Its format: A | D, G, Q |
| S. Sharing: make, open, stop and report a share (architecture section 13) | Format: A. `server/src/shares`: C. Its type and `web/src/app/share`: P. Reports: B | The published types, H |
| Q. Installing: backup command, guide, upgrade test, ready image, licences | `Dockerfile`, `compose.yaml`, `scripts/`, `.github/workflows/`, `docs/install.md`, `server/src/{backup,copies,locked,restore}.rs` | |
| R. The scene director's container and its download step | `compose.director.yaml` | D |
| J. Account and the app's shell: navigation, settings and the start page, sign-up, unlock, recovery, security settings, encrypted backup. Remembers the current vault id and warns if a sign-in opens another (`vault-format.md`). "Start fresh" asks for a new password | `web/src/app/account`, `web/src/app/App.svelte` | A, B, F |

What the plan leaves to a screen:

- **G.** With every message, store who was present, a revision number, the
  stamp, the out-of-character mark with its readers, and what events did.
  Whoever a message brings on stage counts as present at it. When the user hides
  a message, say that pinned, locked or edited memories from it are still used,
  and offer to delete them.
  Pause, Continue, Keep going and choosing who is next work as in "Talking among
  themselves" (architecture section 11). Test that nothing goes out during a
  pause, also while the page is hidden.
- **O.** Deleting a memory says that the messages it came from can still be
  found, and offers to hide them.
- **H.** Changes save by themselves. "Saved" shows only when the server has
  them. Undo works for as long as the page is open. A piece used in several
  roleplays says so, and can be copied for this one only. Its name, line,
  sections, trigger words and links are the piece's own. Importance, when it is
  used, whether it is used at all, model and group can be set for one roleplay.
- **I.** Routes for library reports, taking an item down, raising its level or
  adding a theme, the highest level the library accepts, and stopping an account
  from publishing. If a gateway picks the AI company by the path, the admin
  enters each path as its own service. Say that OpenRouter's Safety Retention is
  set in the OpenRouter account.
- **J.** Before signing out, check for changes that never reached the server and
  warn, because signing out erases them.
- **N.** Upload pictures only after the user confirms. Ask for the level, with
  none chosen, and ask the creator to confirm that everyone in an NSFW or Edge
  item is 18 or over. Say what section 13 of the
  architecture asks for. The code that turns private records into a published
  item, and the code that copies one, each get a privacy review before
  publishing opens.
- **H, L and N.** When publishing, copying or accepting a draft, show any
  invisible characters in it.

## Stage 3: before anyone else is invited

Independent security review of vault, accounts, relay and admin. Passkey tests
on real phones and Windows. One browser test goes the whole way, from the
first-start code to a published item and a second device. The guide says that a
proxy must not remove or change the security headers (`vault-format.md`), and
the image holds a list of third-party licences that says where to get the source
of the MPL-2.0 crates. Then the vault's format is final, and the notice that
stories may be lost goes.

## Later

The owner wants basically everything FictionLab and DreamJourney have. The first
usable version also gets pinning, renaming and archiving chats, folders and
favourites (H and G), a mark on what memory changed since the last look (O), and
out-of-character messages and the time and place stamp (E and G). Pictures by AI
are in it too: D connects the services, E writes the descriptions, and H and G
have the buttons (architecture section 7).

So is a small AI as the scene's director, with nudges that the user can also
press (E builds the request, D the "one of a list" answers, G the screen, R the
container), and several personas in one story (E, G, F).

Second version: subscribing to creators, suggested replies,
chat search, saved messages,
full themes, ratings and comments in the library, a timeline of the story, a map
of it that shows only what the persona knows (architecture section 11), thinking
templates, DreamJourney card import.

Third: semantic recall, slash commands, co-authors for lorebooks and scenes,
changing backgrounds with music and a location
banner, visual novel mode, expressions, translation, notifications that carry no
content.

Left out on purpose: credits, subscriptions, leaderboards and gifts, and replies
written while the user is away, because only an open browser can read the chat.

## Rules for every piece

- Tests come with the code. A security rule gets a test that fails without it.
- Every new route gets a call that succeeds in `server/tests/privacy.rs`, with a
  marked body. The test fails until it has one.
- No content in logs (architecture section 9).
- A route that takes more than 64 KB reads its body through
  `server/src/uploads.rs`. One with a large answer sends it through
  `server/src/answers.rs`.
- The number of a migration is the real date and time to the second. Git does
  not notice when two pull requests choose the same one, and the server then
  cannot start, so compare it with main and with the open ones before a merge.
- No inline scripts, inline styles or outside files in the web code. The content
  policy blocks them.
- A secret field that is not the password of the account gets
  `autocomplete="new-password"`, never `off`. Browsers ignore `off` and fill in
  the saved password.
- No new dependency for something small. Name new ones in the pull request.
- Privacy-related changes need a reviewer who did not write them (SIGNOFF gate
  2).
- Dev questions go to the director. The owner is asked only about goals, product
  and look, in plain words.
