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
