# InnKeeper architecture

Status: draft 4, 2026-12-21. Adds the narrator beside a cast, pieces with
sections and kinds the user can shape, importance, events, scenes and settings.
Points marked **[default]** are recommendations the owner has not confirmed yet.
Everything else is settled unless someone finds a reason it cannot work.

InnKeeper is a self-hosted, multi-user roleplay app: characters, group chats
with several characters, a model per character or per roleplay, and an assistant
that helps write characters. It connects to local and external AI services.

## 1. The rule everything else follows

**The server never stores, logs or can later recover what a user writes.**

The one exception is something a user deliberately publishes to the library
(section 13).

Private content is encrypted in the user's browser with a key the server never
receives. This covers messages, characters, personas, lorebooks, prompts,
images, chat titles and the user's own API keys. The database holds encrypted
records. An admin with full access to the machine and its backups gets
ciphertext.

What this design does not hide, stated plainly so that nobody promises more:

| Exposure | Why | What limits it |
|---|---|---|
| Text of a request to a **global** AI service | The server adds the admin's key, so the request passes through its memory | Never written to disk or logs. Requests to a user's own service go straight from their browser and never touch the server |
| The AI provider sees the prompt | It has to answer it | The user picks the provider. The app shows where each model runs |
| A modified server | Whoever runs the server also serves the web page, and altered page code could capture a key | The owner accepted this for version one ("website first, app later", 2026-12-21). Reduced by a strict content security policy, no third-party scripts, signed images and published hashes. A packaged app closes it later, so all web files stay static and free of content, and the key code stays in its own module |
| Weak passwords | Someone with a copy of the database can guess passwords for as long as they like | A slow password hash, a 14 character minimum with a strength check, and passkeys and recovery codes, which cannot be guessed |
| Deletion and old copies | The server can delete or withhold records, or put back an older copy | It cannot alter or forge one unnoticed. Browsers keep their own encrypted copy and notice when the server has gone back in time |
| Counts, sizes and times | The server needs them to store and sync records | It sees how many characters and chats someone has, how many messages each chat holds, how many pictures a record has, rough sizes, the day of the last change, and which global model was used with how many tokens. Never names or titles |

Consequence for users: if someone loses every way to unlock (password, passkeys
and recovery code), nobody can restore their old messages. An emailed reset
returns the *account*, not the *content*. Sign-up must say so and must make the
user save a recovery code.

## 2. Overall shape

```
Browser                                        Server (one Rust program, one container)
+--------------------------------------+       +-----------------------------------+
| Svelte screens                       |       | sign-in, sessions, email          |
| Vault: WebCrypto keys, encrypt       |<----->| encrypted record store            |
| Rust core compiled to WebAssembly    | HTTPS | relay for global AI services only |
|  - vault: password hashing, formats  |       | /admin on its own port            |
|  - engine: prompts, turns, lore      |       +--------+------------------+-------+
|  - providers: AI request formats     |                |                  |
+--------+-----------------------------+                v                  v
         | direct, never through the server      SQLite + blobs      AI services the
         v                                       in one volume       admin offers
   the user's own AI services, and models
   on their own computer
```

Because content is readable only in the browser, prompt building, group turn
order, lorebook matching, memory, search and file import all run there. They are
still written in Rust, compiled to WebAssembly, and tested natively.

## 3. Technology

| Part | Choice | Reason |
|---|---|---|
| Server | Rust, axum 0.8, tokio | Mature, small, memory-safe |
| Database | SQLite in WAL mode through sqlx 0.9 | One container, one volume, simple backup. The server only stores opaque records, so it needs no search or vector features. The data directory must be on a local disk, not a network share |
| Shared core | Rust crates built for native and `wasm32-unknown-unknown` | One implementation of encryption and prompt logic, testable without a browser |
| Wasm build | cargo, then a pinned `wasm-bindgen-cli` | Explicit pinned steps. `wasm-opt` if size starts to matter |
| Web | Svelte 5, TypeScript, Vite, no server rendering | Light on phones. No inline scripts, which allows a strict content policy |
| API types | Rust types in `inn-protocol`, exported to TypeScript with ts-rs | The two sides cannot drift apart |
| Email | lettre over SMTP | Works with any mail provider |
| Sign-in | webauthn-rs 0.6 for passkeys, totp-rs for codes, Argon2id for passwords | See section 5 |
| Encryption | AES-256-GCM through the browser's WebCrypto | Keys can be marked non-extractable |
| Package | One non-root Docker image with a read-only filesystem apart from `/data` | |

## 4. Repository layout

```
crates/inn-protocol/    API types and nothing else. The contract between sides
crates/inn-vault/       Password hashing, key derivation, record format
crates/inn-providers/   AI request building and stream parsing. No network
crates/inn-engine/      Cards, lorebooks, prompt assembly, group turns
crates/inn-picture/     Checks and cleans pictures that will be published
crates/inn-wasm/        Thin browser bindings over the crates above
server/                 The Rust program
  src/auth/  src/records/  src/relay/  src/admin/  src/mail/  migrations/
web/                    Vite project with two separate bundles
  src/app/              The user app, served at /
  src/admin/            The admin app, served at /admin
  src/ui/               Shared visual components and theme tokens
  src/protocol/         Generated from inn-protocol. Never edited by hand
docs/                   This file, decisions, threat model, sign-off
```

`inn-vault`, `inn-engine`, `inn-providers` and `inn-picture` never do I/O. That
is what lets them run in both places and be tested exhaustively.

## 5. Keys and unlocking

Exact formats and how to use them: `vault-format.md`. Full reasoning and test
results: the privacy research file.

```
password      -> Argon2id (64 MiB, t=3, p=1) -> HKDF "innkeeper/v1/auth"   -> sent to sign in
                                             -> HKDF "innkeeper/v1/unlock" -> wraps the vault key
passkey PRF   -> HKDF "innkeeper/v1/passkey"  -> wraps the vault key (one copy per passkey)
recovery code -> HKDF "innkeeper/v1/recovery" -> wraps the vault key
vault key     -> HKDF -> browser key + session key -> both wrap a random key per record
```

One of the two is kept in the browser, marked non-extractable. The other is locked
for the session. Script that got into the page could read what the user can read
at that moment, but could not carry off what opens records written later. The
exception is script that is already running while the user unlocks: it can take
the password, the code or the vault key itself, and then later records are not
safe either.
`docs/vault-format.md` has the details and the limits.

- The browser makes one random 256-bit **vault key** per user, with a random
  **vault id**. The server stores only wrapped copies. Adding or removing an
  unlock method never re-encrypts content.
- The vault key gives two keys, and every record needs both. The browser key
  never leaves the browser and cannot be read out. The session key is the half
  the server's session holds, wrapped.
- Records use AES-256-GCM with a fresh random nonce. Vault id, record id,
  collection, parent, version and format are bound in, so records cannot be
  swapped, relabelled or moved to another chat. The version is the one the write
  creates. Every blob starts with a format byte and names its vault id.
- The vault id stands in for the user id. It also tells the old and new vaults
  apart after "start fresh", and lets a backup be restored under another account.
- Password hashing runs in a web worker that ends straight after. The content
  policy lets no other script start one.
- Passkeys always require a fingerprint, face or PIN. The input to the PRF is one
  fixed value for the whole app. The recovery code holds at least 128 random
  bits.
- Records are padded to size steps: 256 bytes, then powers of two to 64 KB, then
  64 KB steps.
- The server stores HMAC-SHA-256 of the sign-in half under its own secret. It
  answers unknown emails with a stable made-up salt, so nobody can test which
  addresses have accounts. The browser refuses weak Argon2id settings.
- Passwords need 14 or more characters and must pass a strength check. The vault
  itself refuses weak ones, so no screen can skip it.
- **`credential.toJSON()` contains the passkey's unlock secret.** Delete
  `clientExtensionResults` before anything is sent. A test must prove it.
- After creating a passkey, sign in with it once and check that it opens the
  vault. Only then may it count as a way to unlock. A passkey that cannot unlock
  still signs in, and the password or recovery code does the unlocking.
- Every account has two ways to unlock, one of them the recovery code
  **[default]**.
- Between page loads, the browser keeps the browser key and a second key that
  opens the session key held in the server's session row. Neither side is enough
  alone. It locks after 12 idle hours unless the device is trusted
  **[default]**. Locking reaches every open tab.
- An old password with an old backup still opens the vault, so changing a
  password does not lock out someone who has both. "Change my vault key" does,
  for everything written after it. The screens must say this correctly.
- Approving a new device passes its public key by QR code, never through the
  server.
- Emailed reset: single-use token, 30 minutes, stored hashed. It asks for the
  second factor if there is one, ends all sessions, and shows a notice at the
  next sign-in. The old wrapped copies are kept, and content stays locked until
  a passkey, the old password or the recovery code opens it. "Start fresh" makes
  a new vault key and leaves old records locked, not deleted.

## 6. Record store

The server offers one generic encrypted store, not a table per feature. New
features normally need no server change, which is what lets screens be built in
parallel.

`records(user_id, id, collection, parent_id, version, seq, blob, updated_at)`

- `id` is a random UUID made in the browser. `collection` is a fixed name from
  `inn-protocol` (`character`, `chat`, `message`, `persona`, `lorebook`,
  `lore`, `scene`, `preset`, `provider`, `settings`, `memory`). `parent_id`
  groups messages under a chat so they can be paged.
- `seq` rises with each change by that user and drives sync between devices.
- Deleting a record empties it and everything below it, pictures included, so a
  deleted chat leaves nothing behind. SQLite overwrites deleted content, and the
  server empties the write-ahead file every five minutes and when it stops.
  `updated_at` is rounded to the day.
- Paging follows the order of creation, so editing an old message does not move
  it.
- Each user has a storage limit, `INNKEEPER_USER_STORAGE_MB`, for records and
  pictures together. Deleting always works.
- Answers carry the user's highest `seq`. If it is lower than what a browser has
  seen, the server was restored from an older backup. The browser then stops
  syncing, keeps everything, and offers to send it again.
  This can miss a restore if another device has already written past the old
  number. Nothing is lost locally then, but it is not offered again by itself.
- Messages and memories belong to a chat, and lore belongs to a lorebook. Nothing
  else has a parent.
- Writes name the version they replace. A mismatch returns 409 and the browser
  merges.

| Call | Use |
|---|---|
| `GET /api/records/changes?since=&limit=` | Sync |
| `POST /api/records/list` | Page through a chat |
| `POST /api/records/batch` | Create, update and delete together |
| `/api/blobs`: store, fetch and delete | Encrypted pictures |

Ids of private things never appear in an address, because a proxy in front of
InnKeeper normally logs addresses. They travel in request bodies or headers, so
some reads are `POST`. A `GET` never changes anything, since the origin check
skips it.

A picture names its record when it is stored, and is deleted together with it in
one step, so a browser closed halfway leaves nothing behind.

Requests the page makes by itself, such as sync, carry
`x-innkeeper-background: 1`. They do not count as use, so an open tab still locks
after 12 idle hours.

Every query is scoped by the signed-in user in one shared function. Handlers do
not write their own `WHERE user_id`.

Titles, character names, tags, file names and pictures are content and live
inside the ciphertext. Lists therefore load and decrypt in the browser.

Messages form a tree: each carries its parent message inside the ciphertext, so
regenerating, swiping between replies, editing and branching share one model.

## 7. AI connections

| Whose service | Path | Who sees the text |
|---|---|---|
| Global, offered by the admin (external or on their network) | Browser, server, service | Server memory while it runs, and the service |
| The user's own external service **[default]** | Browser, service | The service |
| On the user's own computer | Browser, `localhost` | Nobody else |

**Global services.** `POST /api/relay/chat` takes a normalized request naming a
model and streams normalized events: `delta`, `reasoning`, `usage`, `done`,
`error`. The server adds the admin's key, which users never see.

- The admin enters each address by exact host and port. A private address is
  fine there, because users can never supply one. Redirects are not followed.
- No user id or email is sent to a service. Privacy switches are always on where
  they exist, such as `store: false` and OpenRouter's `provider.zdr`.
- Streamed text is grouped into pieces of about 100 ms, which hides some of what
  the timing of an encrypted stream reveals.
- Error text from a service can quote the prompt, so it goes to the user's
  screen and never to a log.
- Limits apply per user for rate, size, duration and concurrency. The admin can
  set a token allowance.

**The user's own services.** The browser decrypts the address and key and calls
the service itself. The content policy lists the services known to accept this:
Anthropic, OpenAI, Google, OpenRouter, xAI, and any port on `localhost`. The
admin can add addresses with `INNKEEPER_EXTRA_AI_ORIGINS`. There is no relay for
other services in version one, so users cannot make the server contact anything.

Only the Google and Anthropic preflights were checked first hand, and Anthropic's
needs its opt-in header, `anthropic-dangerous-direct-browser-access`. The provider
work must test the rest, and the screens must explain a refusal in plain words.

Adapters live in `inn-providers`, which both the relay and the browser use:
OpenAI-compatible (OpenRouter, Ollama, llama.cpp, KoboldCpp, LM Studio, vLLM),
Anthropic and Gemini.

## 8. Accounts and /admin

- Everything for administration, pages and API alike, sits under `/admin`, so a
  single proxy rule covers it. The Docker image serves it on its own port, 8081,
  and the public port answers 404 for it. A proxy that forgets the rule therefore
  exposes nothing.
- The admin app is its own bundle with its own session cookie. For the strongest
  separation it can use its own hostname (`INNKEEPER_ADMIN_ORIGIN`), because
  cookie paths alone are not a security boundary.
- Admin accounts are separate from user accounts and hold no roleplay content.
  Someone who runs the server and also plays has an ordinary user account that
  is as unreadable as everyone else's.
- Admins must have a passkey or an authenticator code. A password alone is not
  enough.
- Admins can invite, disable and delete users, clear a user's second factor, set
  allowances, and manage global services and email. They cannot unlock content,
  impersonate anyone, or attach a new unlock method.
- Global API keys are encrypted at rest with the server secret, and are never
  shown again after saving. The secret is a file on its own volume, to be backed
  up apart from the database.
- The first admin is created with a one-time code printed at first start. It is
  the only secret ever logged. `innkeeper admin-code`, run on the machine itself,
  makes another for an admin who is locked out.
- Users see a notice for each admin action on their account.

## 9. Logs

Logs hold: time, route *template* (not the filled-in path or query), status,
duration, a random request id, byte counts, and security events such as sign-in
failures. Errors are logged by code.

Logs never hold bodies, headers, query strings, record ids, email addresses,
provider error text or model output. This is enforced in five ways:

- Private values use wrapper types whose `Debug` prints `[private]`.
- Handlers read bodies through `Input<T>`, because axum's own `Json` quotes the
  body in its errors.
- Clippy bans `dbg!` and print macros.
- A crash is reported by file and line only, without its message.
- A test sends marked text through every route and looks for it, in several
  encodings, in the logs and data files. Another test fails if a route is missing
  from it.

## 10. Adults only

InnKeeper supports explicit roleplay between adults. Sign-up requires confirming
18 or over. The default prompts and the character assistant treat characters in
sexual scenes as adults and decline sexual content involving minors. Global
models carry an admin-set "explicit content allowed" flag, because some
providers forbid it and may close the admin's account.

## 11. Roleplay model

A roleplay has a cast, one persona for the user, lorebooks, and a narrator
setting:

- **Narrator and cast.** Characters take turns, each through its own model. The
  narrator is one more voice with its own model and instructions. It sets
  scenes, runs events and plays bystanders.
- **Narrator voices everyone.** One model writes the whole reply, which suits
  flowing scenes and costs less.
- **No narrator.** Only characters speak.

Turn orders are natural (named characters first, then by talkativeness and
importance), list, pooled, and manual. Tapping a portrait makes that character
speak next. Beside a cast the narrator speaks when needed (a new scene, a
running event, or nobody present to answer), first in each round, last in each
round, or only when asked. "When needed" is the default. It is told not to write
for characters who have their own voice, nor for the user.

A message records who wrote it (the user, a character, or the narrator) and who
was present. Beside a cast, a character's model is only sent the messages that
the character was present for, so talk behind their back stays there. Someone who
walks in because of a message counts as present at it. Messages from before this
was recorded, such as an imported chat, are sent to everyone. The narrator is
sent all of them.

### Pieces

Characters and lore are the same kind of thing, a **piece**, so that every
feature works on both. A piece has:

- a **kind**: person, place, faction, thing, event, rule, plot, other, or one the
  user made. A kind is data: a name, a colour, an icon from a fixed set, starting
  sections and starting settings. The engine never looks at a kind's name.
- a name, a picture, and one line that sums it up;
- **sections**, as many as the user likes, in any order. Each has a title, text,
  a lock, and who may read it;
- importance, when it is used, and links to other pieces;
- optional parts that give it abilities: a **voice** (openings, example lines,
  talkativeness), or a **plan** (when an event starts and ends).

A character is a piece with a voice, kept by itself so that many roleplays can
use it. Other pieces belong to a lorebook. Giving a piece a voice turns a
bystander into a character.

**Who may read a section:** everyone in the scene, only this character and the
narrator, only the narrator, or no AI. This is enforced where the prompt is
built. Another character's model sees the one line and the sections for everyone,
never the rest, because a character often holds secrets. When one model voices
everyone it plays the narrator, so it reads all but the last. Text from another
program starts as "this character and the narrator".

**When a piece is used:** always, on trigger words, when it fits the scene, or
when a linked piece is used. "When it fits" is a small extra AI request. It sends
the one-line list and the latest messages, and may only choose from that list. It
is off until the user turns it on, and its reader follows the rule below.

**Rules** are pieces that are always used and stand with the instructions.

**Other programs.** Cards and World Info are read and written in their own
formats. A long description with headings can be split into sections, but only
when joining them gives back the same text. An export writes the sections into
the usual fields for other programs and keeps the full piece in `extensions`.
Sections for the narrator go only there. Sections for no AI are left out unless
the user ticks them, because people share these files. The screen says both.
Fields this version does not know are kept.

Changing one section never touches another. That is what lets the assistant
adjust a single section (section 14), and what lets two devices merge edits.

### Importance

Five steps: minor, supporting, standard, important, critical. It can be changed
for one roleplay without changing the piece, and so can when the piece is used.
Everything else on a piece is the same wherever it is used. Importance decides, in
this order:

- what is left out first when the prompt is full;
- how much detail others get about someone who is not speaking;
- how likely a character is to speak in natural order;
- whose facts automatic memory keeps in most detail.

It is not the same as always used. Something critical may still be off scene.

### Events

An event starts by hand, after a number of messages, on trigger words, by chance,
after another event, or when the story reaches a described point. The last one is
judged by the same small request as "when it fits". It ends by hand, after a
number of messages, or when one of its outcomes is reached. It can happen once or
again after a pause.

While it runs, its text goes to the narrator. If there is none, whoever speaks
gets the sections that they may read. Text for the narrator only then goes to
nobody, here and everywhere else, and the screen warns about it. An outcome is
remembered as a fact, and can start another event. There is no scripting
language, so a shared scene cannot run code.

What has started, ended or been rolled by chance is stored with the message where
it happened. Rewinding and branching therefore undo it, as they do memories.

### Time and place

A roleplay keeps track of where and when the story is, because models lose the
thread without it. This **stamp** is two short texts, such as "Day 3, evening"
and "The bakery". It has three settings: shown above each message, kept in the
background, or off. Shown is the default **[default]**.

- The prompt states the current stamp and asks the model to begin its reply with
  the new one, on a line of a fixed form. The engine takes that line out of the
  reply, also while it streams, so it never shows as story text. This needs no
  extra AI request. If the line is missing or malformed, the last stamp stays.
- The stamp is stored with the message, so rewinding and branching undo it. The
  user can correct it by hand on any message. A correction is never overwritten
  on that message, and later messages follow on from it.
- An opening can state the first one.
- The current stamp counts as recent text for the trigger words of lore, so the
  lore of a place stays while the story is there. For events it counts only on
  the message where it changed. Automatic memory notes the stamp of the messages
  it summarises.
- It is AI text that comes back in every later prompt, so it is untrusted: one
  line of up to 60 characters each, no invisible characters, shown as plain text,
  and placed with the story, never with the instructions.
- A model is given the stamp of the latest message it may read, so someone off
  stage is not told where the others went. The instruction to the model says that
  a stamp must not give away a secret.
- It is inside the encrypted message, and so are the marks described next.

### Out of character

The user can step outside the story to talk to the AI, for example to ask for a
slower pace. The message box has a switch for it, and a message that begins with
`OOC:` or stands wholly in `((double brackets))` counts too.

- Such a message, and the reply to it, are stored as **out of character**. The
  screen sets them apart and can hide them.
- The narrator's model answers, as itself and not in a role. Without a narrator,
  it is the model of whoever spoke last. The user can pick another voice, or ask
  for no reply.
- **Who reads it.** By default only the voice that answers, so a plan for a twist
  stays between the user and the narrator. The user can choose everyone, for
  something like "shorter replies please". The message box shows who will read it.
  A reply is read only by the voice that wrote it until the user opens it to
  others, because the narrator knows every secret.
- Every request that carries messages is built by one function that applies these
  readers: replies, memory, "when it fits", "reached" and the assistant.
- Models that may read it get it marked as the user speaking, not as story. A
  reply is marked as the AI's own. The user can keep a message as a standing
  instruction, which stays after the message has scrolled out of the prompt and
  goes when the message is deleted.
- **Only what the user writes in the message box counts.** That is decided when it
  is sent, and stored with the message. Brackets in a card, a library text or an
  AI reply are ordinary text, and the prompt says so.
- It is not part of the story. It is never remembered as a fact, never moves the
  stamp, never sets off trigger words or events, and does not count as a turn.
- Double brackets inside an ordinary message of the user's stay in it. The prompt
  tells the models what they mean, and automatic memory leaves them out.
- Hiding these messages on the screen does not stop them being sent, and the
  screen says so.

### Scenes

A **scene** is a ready-made starting point: cast, lorebooks, rules, events,
narrator, one or more openings to choose from, and a page that presents it. Only
the user's own choices are private to a roleplay started from it. The page is
made of headings, text, dividers and the scene's own pictures, with accent
colours from a fixed set. It is never HTML.

### Models and settings

The model for a turn is the first one set of: this character in this roleplay,
its group, the roleplay, the character's own default, the user's default. If it
is not available, the next is used and the screen says so. The narrator has its
own place in that order, like a character.

Settings follow the same order, one setting at a time, and then the user's
settings for that model. They are temperature, top P, top K, min P, repetition,
frequency and presence penalties, reply length, how much of the chat to send,
reasoning effort and stop words. Each is one row in a table: its range, which AI
formats accept it, and a plain explanation. Screens are drawn from that table, so
a new setting is a new row. A setting the chosen model refuses is shown as unused
and is not sent. Settings can be saved together as a preset.

Writing style (reply length in words, point of view, tense, balance of speech and
narration) is wording in the prompt, so it works with every model.

The user can open **what will be sent** for any turn: every part, where it came
from, its size, and what was left out and why.

### Untrusted text

Imported cards, lorebooks, library items and AI replies are untrusted:

- They are shown as text with limited formatting, never as HTML. Remote pictures
  are never loaded. Links are shown as plain text with a copy button, because a
  link can carry private words out in its address.
- Any model, service, address or setting in them is ignored. "When it fits", and
  events that wait for a described point, stay off until the user turns them on,
  because both cost extra AI requests. Numbers in them have upper limits. Only the
  user decides where text goes and what is spent.
- Regular expressions run on an engine that cannot hang.

**Where a roleplay's text may go.** Each roleplay remembers which AI services
have been allowed to read it: the ones chosen for its characters and narrator,
and any the user approved. The assistant, automatic memory and "when it fits"
must check this before sending its text anywhere else, and ask once per
roleplay. This is enforced in the code that sends requests, not left to the
model.

### Large casts

A roleplay may hold 100 or more characters, and a library many more.

- A cast has everyone in it, and a **stage** of those present in the scene,
  usually two to six. Only characters on stage take turns. Someone who is named,
  or whose lore is triggered, can be brought on. The user can always do it by
  hand.
- The prompt budget is shared out: everything the speaker may read about
  itself, the open sections of the others on stage, one line for those nearby,
  and nothing for the rest.
- Nobody sets 100 models by hand. Cast members can be put in **groups** (such as
  leads, townsfolk), and a group has a model and settings.
- Lists load small summaries first and pictures only when they scroll into view.
  The browser keeps the encrypted records in local storage, so opening the app
  fetches only what changed. Targets to test against: 2,000 characters, and a
  roleplay with 150 characters, 300 pieces of lore and 10,000 messages.

## 12. Automatic memory

Memory is part of the first version. It runs in the browser while the app is
open. It uses the roleplay's own model unless the user picks another for
background work, and the screen says which one.

- Every 30 messages by default, or when the conversation outgrows the budget, the
  engine writes a request asking for a scene summary and for changes to known
  facts about people, relationships, places, items and events.
- A change updates the fact it is about, so the same thing is not remembered
  twice.
- Each memory records the messages it came from. Only memories whose source is on
  the current branch are used, so rewinding, regenerating and branching never
  leave false memories behind.
- Each memory records who knows it. Beside a cast, a character is only told what
  they witnessed or learned. The AI is only shown the memories that everyone
  present in those messages already knows, so it cannot pass a secret on by
  updating it. When a secret comes out in the story, that is a new memory, known
  to those present at all of the messages it came from.
- Hiding a message later, or editing a memory, makes whatever was built from it
  out of date, so it is no longer used. What the user pinned, locked or edited
  stays, and the screen says so.
- Users can read, edit, pin, lock and delete memories. Automatic changes never
  touch an edited or locked one, and every automatic change can be undone.
- What goes in a prompt is picked by people and places present, keywords, pins
  and recency. Matching by meaning comes later.
- Beside the memories, the prompt gets the old messages that fit the moment best,
  word for word. They bring back small details that no summary kept. They are
  found by comparing words, in the browser and without an AI. A character is only
  shown messages they were present for, and nobody is shown hidden or out of
  character ones.

The engine writes the request and reads the answer. It never calls a model.

## 13. Public library

Users can publish characters, scenes and lorebooks for others on
the same server to browse and copy. Subscribing to a creator comes later, and
the data is shaped for it now.

**Publishing is the only way content becomes readable by the server.** It is
therefore kept apart from private content in every way:

- Its own tables, picture store, module and routes (`/api/library`). No code path
  leads from a private record to the library except the browser sending a
  readable copy after the user confirms.
- The public copy is its own type in `inn-protocol`, built from a **fixed list of
  allowed fields**. The server refuses unknown fields. Chats, memories, personas,
  sections marked for no AI, unknown fields, and model and service settings are
  not on the list. Sections for the narrator only are published, and marked as
  spoilers.
- The confirmation screen is drawn from the exact data about to be sent, with
  every field open. An update shows what changed. An attached lorebook is off
  until chosen. The browser looks for the user's email, persona names and
  passages from their own chats, and points them out.
- Pictures are redrawn in the browser so that only pixels remain. The server
  accepts only PNG, JPEG and WebP within set dimensions, and refuses files that
  carry any other data. It serves them with a fixed type.
- Creators publish under a pen name. Other users never see the account behind it.
  The admin can.
- The published copy does not carry the id of the private record. The link
  between them is kept in the user's encrypted data.
- Each publish adds a numbered revision with a short note on what changed. A copy
  someone took stays theirs. They choose whether to take an update, and an
  update never changes a roleplay in progress.
- Withdrawing removes the item from the library at once. The screen says that
  copies already taken cannot be recalled and that backups may still hold it.

**The browser downloads the catalogue and searches it there.** The catalogue is a
compact list of names, tags, creators, short descriptions and revision numbers,
fetched as changes since last time. This has three effects:

- Search words never reach the server.
- Nothing is asked about particular creators, so the server does not know who
  follows whom. Subscribing later is a comparison made in the browser.
- Item ids travel in request bodies, so no proxy logs them.

The server could still guess that someone copied an item, because a new private
record appears just after a download. The app must not promise otherwise.

**What the app must say plainly.**

- Deleting an account withdraws the items of all its pen names in one step, so
  someone who kept the catalogue can see that those names belonged together. The
  screen says so first, and suggests withdrawing them on different days.
- A report hides who made it from the admin's screens. Someone with both the
  server's secret and its database could still test whether a given account made
  it.

**Rules.** Browsing needs an account on the server **[default]**. Items carry
tags and an explicit-content flag, hidden until the reader opts in. Characters in
explicit items must have a stated age of 18 or over, the publishing screen asks
the creator to confirm this for everyone in the item, and sexual content involving
minors is refused and removed. Users can report an item, and the admin can remove
items and stop a creator from publishing. Everything from the library is
untrusted content (section 11).

## 14. The assistant

One assistant, opened from a floating button on a computer or pulled up from the
bottom on a phone. It finds things, explains the app, opens screens, and helps
write characters, scenes and lore. The helper in the character editor is this
same assistant with the open card in view.

- It runs in the browser with a model the user picks, by calling a fixed list of
  tools: search my things, search the downloaded catalogue, open, read, and
  propose a change. "Open" takes a screen from a fixed list and an item id,
  never an address.
- **It proposes and the user applies.** Changes arrive as drafts to accept, edit
  or reject. Publishing, deleting, spending settings, security settings and
  unlock methods are not among its tools.
- **It can adjust one section at a time.** The request names the section, and the
  code applies the answer to that section only. Locked sections are refused. The
  user sees before and after.
- It never sees API keys, passwords or recovery codes.
- Text it reads may contain instructions meant to trick it. Proposing alone does
  not make that safe, because sending text to a model is itself a way out. So:
  - it may read a roleplay only where section 11 allows that roleplay's text to
    go;
  - once a conversation holds library or imported text, each further private
    item it reads needs a tap;
  - a draft shows every changed field in full, with invisible characters
    revealed, and there is no "accept all" after reading library text;
  - a draft made after reading private content is marked, and the publishing
    screen repeats the warning.
  These rules live in the tool code and are tested with trick cards.
- Steps and tokens per request are limited.
- It works with models that cannot call tools, with fewer abilities.

## 15. Decisions still open

| Question | Waits on |
|---|---|
| The points marked **[default]** | The owner |
| How a story is laid out: the stage while playing, and one page for editing | The owner |
| Closing the tab mid-reply: the server could finish a global reply in memory and lock it to the user's public key | After the first version |
| Licence. SillyTavern is AGPL, so its code is not copied | The owner |

Left out on purpose: replies while the user is away, credits, subscriptions paid
for with money, and leaderboards.
