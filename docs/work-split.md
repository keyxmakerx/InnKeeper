# Who owns which part

Status: 0.1.0, 2026-12-23. Everything planned for the first version is built. Read
`architecture.md` and `SIGNOFF.md` first.

Each part owns its paths. Changing a path that another part owns, or anything in
`inn-protocol`, goes through the director. One part is one branch at a time and small
pull requests, each reported to the tracking thread.

| Part | Owns |
|---|---|
| A. Vault | `crates/inn-vault`, the vault part of `crates/inn-wasm`, `web/src/app/vault`, `docs/vault-format.md` |
| B. Accounts and admin | `server/src/{auth,mail,admin}`, `web/src/admin`, `web/src/app/account` |
| C. Record store | `server/src/{records,shares,together}`, `web/src/app/{data,backup}` |
| D. AI connections | `server/src/relay`, `crates/inn-providers`, `web/src/app/ai`, `docs/ai-services.md` |
| E. Engine | `crates/inn-engine` except for what is named below, `crates/inn-protocol/src/roleplay.rs` |
| F. Look and feel | `web/src/ui` |
| G. Playing | `web/src/app/{chat,files,suggest}` |
| K. Library | `server/src/library`, `web/src/app/library`, `crates/inn-engine/src/{library.rs,map/public.rs}` |
| L. Assistant | `web/src/app/assistant` |
| M. Memory and the Ledger | `crates/inn-engine/src/{memory,ledger,map.rs}`, `web/src/app/memory` |
| P. Characters, lore, events, scenes | `crates/inn-protocol/src/story.rs`, `crates/inn-engine/src/story`, `web/src/app/{characters,share}` |
| Q. Installing | `Dockerfile`, `compose.yaml`, `scripts/`, `.github/workflows/`, `docs/{install,releasing}.md`, `server/src/{backup,copies,locked,restore}.rs` |
| S. Search | `web/src/app/search` |
| T. Several people in one story | `web/src/app/together`, `crates/inn-engine/src/story/together.rs` |
| U. Reading aloud | `web/src/app/aloud`, `voice/`, `server/src/relay/speak.rs`, `crates/inn-providers/src/speech.rs` |
| W. The map | `web/src/app/map`, `crates/inn-engine/src/map/` |

The app's shell (`web/src/app/shell`) belongs to F and G together. The database's
migrations belong to whoever needs one.

## Later

Not planned in detail, in no order: following creators, ratings and comments in the
library, saved messages, full themes, a timeline of the story, thinking templates,
DreamJourney card import, slash commands, several authors of one lorebook, changing
backgrounds with music, visual novel mode, expressions, translation, and notifications
that carry no content. A packaged app would close the gap that a changed server leaves
(architecture section 1).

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
- Password managers: the account's own password gets `current-password` or
  `new-password`, with the address in the same form (`AccountName` where it does
  not show). Any other secret, such as a code or an AI key, is marked to be left
  alone (`notLogin` on `TextField`). An AI key gets `type="key"`, which does that
  too. If it can do without `type="password"`, it gets `autocomplete="off"`. If it
  cannot, it gets `new-password`, because browsers ignore `off` there and fill in
  the saved password. Nothing calls a passkey's `toJSON`: use `passkeyFields`.
- Every field that is typed into has an `autocomplete`, `off` for whatever a person
  writes. `npm run check` refuses one without it.
- No new dependency for something small. Name new ones in the pull request.
- Privacy-related changes need a reviewer who did not write them (SIGNOFF gate
  2).
- Dev questions go to the director. The owner is asked only about goals, product
  and look, in plain words.
