# InnKeeper sign-off

What a change passes before it merges. Belongs in the repository as `docs/SIGNOFF.md`.

## The gates, in order

1. **Automatic checks pass.** Build, tests, `cargo fmt --check`, `cargo clippy -D warnings`,
   the same for any web code, a dependency audit and a secret scan. The first code PR adds these.
2. **Privacy review**, when a change touches message content, sign-in or sessions, keys or
   encryption, logging, `/admin`, outbound AI connections, or how user data is stored. A reviewer
   who did not write the change does it. CI must keep tests showing that the admin cannot read
   messages and that logs carry no content.
3. **The director approves**, naming the commit that was approved.
4. **The owner signs off**, only for: a new or changed look (mockup first; the signed mockup is
   the contract), what a feature does, and anything that can't be undone. Each is a card on the
   sign-off page. Other technical choices are the director's.
5. **Merge** by the PR, merge and issue tracking thread: squash, only the approved commit with
   checks green. No direct pushes or force-pushes to `main` (the commit that first creates `main`
   is the one exception).

**Git access (the owner, 2026-12-21).** The director and the PR, merge and issue tracking thread
have full git access. Approved work merges without a card. Gate 4 still applies.

**Workflows.** Where a session cannot do a git action itself, a GitHub Actions workflow does it.
This never skips a gate or redoes something the owner has refused. The repository is public, so a
workflow with write permission runs only from `main` or a manual start by someone with write access,
never on code from an outside pull request (no `pull_request_target` that runs that code), and asks
for only the permissions its job needs.

**What GitHub holds to (since 2026-12-22).** `main` takes changes only through a pull request on
which "Web", "Rust and dependency audit" and "Secret scan" pass, and it cannot be force-pushed or
deleted. A check that is skipped counts as passed, which is how a change to documents alone gets in.
Tags `v*` can be made, moved and deleted only with the owner's rights. The gates above that GitHub
cannot check are still ours to keep.

## Rules for every change

- The repository is public. Screenshots, fixtures and examples use made-up, safe-for-work
  content, never a real chat.
- An unfixed security weakness never goes in a public issue or PR. Tell the tracking thread.
- GitHub Issues is the list of open work and bugs.
- A PR says what and why, how it was checked, and whether it touches private data.

## The sign-off page

https://claude.ai/artifact/JVnTjmbPjCvmechWWKPecD (artifact slug
`8db032f8-e07c-4246-bf0f-0b73c1c3321e`, private to the owner). New cards are database writes;
the page never needs republishing for them.

| Collection | Written by | Fields |
|---|---|---|
| `cards/<id>` | Claude | `order`, `version`, `kind` (Look, What it does, Can't be undone, Permission), `from`, `title`, `why`, `truths[]`, `opts[]` of `{l, name, c, pic, rec}`, optional `hint`, `yes`, `status` (`archived` hides it) |
| `decisions/<id>` | the page | `choice` (`approve`, `change`, `draft`), `answers.pick`, `note`, `version`, `at` |
| `log/<id>` | Claude | `at` (YYYY-MM-DD), `order`, `who`, `what`, `why` |

**Pictures on a card.** Give the card `pics`: a list of `{src, alt, caption}`. Each `src` is a file of the
page, `pics/<name>.png` (or jpg, webp; letters, digits, - and _ in the name). Add the file first by publishing
it to the page as `pics/<name>.png` with the page's newest version as the base and nothing else changed, then
write the card. Every picture opens large on a tap, zooms with a second tap or a pinch, and closes with
"Close", a tap beside it or a swipe down. A card without `opts` shows only the two buttons.

Writing a card: plain words, no code names. One question a card. Two to four options, each with
`pic` (a small HTML mockup, no scripts) and a one-line consequence. Mark your pick with
`rec: true`, except on a card that grants a standing permission. Raise `version` when an answered
card changes meaning. Read the answer from `decisions/<id>` before acting; the page does not
notify anyone. After an answer, add a line to `log`.
