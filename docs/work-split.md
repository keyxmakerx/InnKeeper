# Work split

Status: draft 4, 2026-12-21. Read `architecture.md` and `SIGNOFF.md` first.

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
| E. Engine | `crates/inn-engine` | Reads V1, V2 and V3 cards, lorebooks and SillyTavern chats from real sample files. Builds a prompt within a token budget. Picks the next speaker and the model for the turn. All three narrator settings work. Settings are resolved in the plan's order, and every prompt can say what it holds and why |
| K. Library, server side | `server/src/library`, its migrations | Publish with revisions, pen names, tags, a catalogue the browser downloads and searches, public pictures, withdraw, report and take down. Unknown fields and extra picture data are refused |
| M. Memory | `crates/inn-engine/src/memory` | Requests, answers, branches, who knows what, locks and undo all work on made-up long roleplays. Agrees its place in the prompt with E |
| P. Pieces | `crates/inn-protocol/src/story.rs`, `crates/inn-engine/src/story` | Pieces, kinds, sections, importance, events and scenes exist as shared types with size limits. Cards and World Info turn into them and back without loss. Events start, end, rewind and branch correctly. Section readers are enforced by one function that E and M use |
| F. Look and feel | `web/src/ui` | The owner has signed a direction. Shared parts exist for phone and desktop, light and dark |

A and B agree on the wrapped-key format first. A leads. C, D and E do not depend
on them: tests put a `CurrentUser` on the request directly.

## Stage 2: the first usable version

| Piece | Owns | Needs |
|---|---|---|
| G. Chat: cast and narrator, stream, stop, edit, regenerate and flip, continue, branch, rewind, model per character or roleplay | `web/src/app/chat` | A, C, D, E, F |
| H. Characters: collection, editor, personas, lorebooks, import, export | `web/src/app/characters` | A, C, D, E, F |
| L. Assistant: floating button and pull-up sheet, tools, drafts | `web/src/app/assistant` | C, D, E, F |
| N. Library screens: browse, search, publish, creator page, copy and update | `web/src/app/library` | C, F, K |
| O. Memory screens: view, edit, pin, lock, undo | `web/src/app/memory` | C, D, F, M |
| I. Admin: users, invites, global services, allowances, email, library reports | `server/src/admin`, `web/src/admin` | B, D, F |
| J. Account: sign-up, unlock, recovery, security settings, encrypted backup. Remembers the current vault id and warns if a sign-in opens another (`vault-format.md`). "Start fresh" asks for a new password | `web/src/app/account` | A, B, F |

## Stage 3: before anyone else is invited

Independent security review of vault, accounts, relay and admin. Passkey tests on
real phones and Windows. Install guide, backup and restore, upgrade test, signed
images.

## Later

Second version: subscribing to creators, director buttons, suggested replies,
chat search, image generation, read aloud, private share links, full themes. Third: semantic recall, several people in one chat, changing
backgrounds, visual novel mode, expressions, translation.

## Rules for every piece

- Tests come with the code. A security rule gets a test that fails without it.
- Every new route gets a call that succeeds in `server/tests/privacy.rs`, with a
  marked body. The test fails until it has one.
- No content in logs (architecture section 9).
- No inline scripts, inline styles or outside files in the web code. The content
  policy blocks them.
- No new dependency for something small. Name new ones in the pull request.
- Privacy-related changes need a reviewer who did not write them (SIGNOFF gate 2).
- Dev questions go to the director. The owner is asked only about goals, product
  and look, in plain words.
