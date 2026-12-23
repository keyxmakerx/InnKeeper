# InnKeeper

A self-hosted, multi-user roleplay app for your own characters and your own AI
services, designed so that the person running the server cannot read what its
users write.

**The first version, 0.1.0, is not out yet.** Until then an update can lose stories.

- **Several characters in one story**, each with a voice, a model and secrets of their
  own, and a narrator. They answer each other, remember, and know only what they heard.
- **The Ledger** keeps where everybody is, what they do and what they wear.
- **Maps** that you draw, let the assistant draw, or watch people walk on.
- **Playing together** with up to five others, in one place or split up.
- **A library** on your server for characters, scenes, lore and maps.
- **Your own AI services**, at home or online, beside those that the server offers.
- Reading aloud, pictures by AI, search, and SillyTavern cards and chats.

Read on:

- [How to install it, back it up and update it](docs/install.md)
- [What to expect, and what nobody has tried yet](docs/limits.md)
- [How it is built, and what "cannot read" does and does not cover](docs/architecture.md)
- [Who owns which part](docs/work-split.md) and [what a change must pass](docs/SIGNOFF.md)

To try it on your own computer, run
`docker compose -f compose.yaml -f compose.build.yaml up --build`, then open
<http://localhost:8080>.

## Licence

Copyright (C) 2026 keyxmakerx. InnKeeper is free software under the
[GNU Affero General Public License](LICENSE), version 3 only. You may use,
change and share it. If you let others use a changed InnKeeper, also over
a network, you must offer them its source code under the same licence:
[how to set the link](docs/install.md#licence). It comes without any warranty.

What others made keeps its own licence. The image lists all of it in
`/usr/share/doc/innkeeper/licences.txt`.
