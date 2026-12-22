# InnKeeper

A self-hosted, multi-user roleplay app for your own characters and your own AI
services, designed so that the person running the server cannot read what its
users write.

Early development. Nothing here is ready to use yet.

- [How it is built, and what "cannot read" does and does not cover](docs/architecture.md)
- [Who is building what](docs/work-split.md)
- [What a change must pass](docs/SIGNOFF.md)
- [How to install it, back it up and update it](docs/install.md)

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
