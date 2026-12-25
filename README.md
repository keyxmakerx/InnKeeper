# InnKeeper

A roleplay app for you and your friends, on your own server. You bring the
characters and the AI services. InnKeeper is designed so that even the person who
runs the server cannot read what its users write.

![A story in InnKeeper: four characters stand in front of an inn at night, and one of them speaks](docs/pictures/stage.webp)

> **The first version, 0.1.0, is not out yet.** You can already
> [try a test version](#try-the-test-version). Its stories should still open in
> 0.1.0, but that is not promised, so write nothing in it that you would miss.

## What you can do

**Play a story**

- Put several characters in one scene, each with a voice, an AI model and secrets of
  their own. They answer you and each other, and are given only what they saw or were told.
- Let a narrator describe the world, step out of character, or lean back and let the
  characters talk among themselves.
- Go back, change a message, or try another reply without losing the first one.
- Have replies read aloud, with a voice for each character, or a picture made of the
  moment.

**Keep track of it**

- **Memory** sums up what happened and finds old messages again when they matter.
- **The Ledger** notes where everybody is, what they do and what they wear.
- **Maps** show what your character knows of the world, flat or in 3D. Draw them
  yourself, or let the assistant suggest changes.

| The Ledger | A map |
|---|---|
| ![The Ledger, with a list of people and what one of them wears](docs/pictures/ledger.webp) | ![A drawn map of a small town with named places and the people in them](docs/pictures/map.webp) |

**Play together**

- Invite up to five others into one story. The group can split up and meet again.
- Share a story privately, or publish characters, scenes, lore and maps in your
  server's library.

**Make it yours**

- Write characters, lore, events and rules, with an assistant that helps when you ask.
- Bring character cards, lorebooks and chats from SillyTavern.
- Start with one of three stories that come with the app.

It runs in the browser, on computers and phones. The pictures here show made-up
stories and models.

## Who can read what

What you write is locked in your browser before it is saved, and the server never gets
the key. Four things are good to know:

- **An AI has to read a story to answer.** An AI service of your own is called straight
  from your browser. One that the server offers gets your text through the server, which
  passes it on and neither stores nor logs it.
- **What you publish or report can be read.** That is a copy which you send yourself, and
  the app shows it to you first.
- **Whoever runs the server could change the program.** Use a server of somebody you
  trust.
- **Nobody can restore your stories for you.** If you lose your password, your passkeys
  and your recovery code, they stay locked.

The server also sees some things around your stories, such as how many there are and
who plays with whom.
[All of it is written down here](docs/architecture.md#1-the-rule-everything-else-follows).

## Try the test version

You need a Linux machine with Docker and 2 GB of free memory, a name such as
`inn.example` with a reverse proxy that gives it https, and an AI service, online or
at home. With a program such as [Arcane](https://getarcane.app) or Portainer there is
nothing to type into a terminal.

1. Make a new project named `innkeeper` and paste in all of [compose.yaml](compose.yaml).
2. Add this line to the project's settings, the file named `.env`. **Without it nothing
   can be downloaded,** because only the test version is out:

   ```
   INNKEEPER_VERSION=0.1.0-beta.2
   ```

3. Follow [the guide](docs/install.md#first-start) from its step 3. It leads you through
   the proxy, the start and the setup in your browser.

The guide also covers [connecting an AI](docs/install.md#connect-an-ai),
[backups](docs/install.md#back-up) and [updates](docs/install.md#update). To update from
one test version to the next, change the number in that line.

**To look at it on your own computer first,** get this repository, run the following in
its folder, and open <http://localhost:8080>. Building takes 5 to 20 minutes.

```
docker compose -f compose.yaml -f compose.build.yaml up --build
```

## Before you begin

- How good a story gets depends on the model. With the smallest ones that run at home,
  characters begin to sound alike after a while.
- It has not been tried on a real phone yet, nor in Safari or Firefox, and most AI
  services have only been tried with a stand-in.

[What else to expect, and what nobody has tried yet](docs/limits.md)

If something goes wrong, please [say so](https://github.com/keyxmakerx/InnKeeper/issues),
without anything private in it, because everybody can read it. If you found a way to
read what somebody else wrote, or to get into an account, write only that you found one,
and not how.

## For developers

The server is written in Rust, the pages in Svelte. The roleplay engine is Rust too and
runs in the browser as WebAssembly.

- [How it is built](docs/architecture.md), and [how stories are locked](docs/vault-format.md)
- [Commands and conventions](CLAUDE.md)
- [Who owns which part](docs/work-split.md), and [what a change must pass](docs/SIGNOFF.md)
- [How a version is released](docs/releasing.md)

## Licence

Copyright (C) 2026 keyxmakerx. InnKeeper is free software under the
[GNU Affero General Public License](LICENSE), version 3 only. You may use,
change and share it. If you let others use a changed InnKeeper, also over
a network, you must offer them its source code under the same licence:
[how to set the link](docs/install.md#licence). It comes without any warranty.

The painted scenes and faces in the app were made for InnKeeper with an AI,
Google's Gemini.

What others made keeps its own licence. The image lists all of it in
`/usr/share/doc/innkeeper/licences.txt`.
