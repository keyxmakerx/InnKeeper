# InnKeeper architecture

Status: as built for 0.1.0, 2026-12-23. Points marked **[default]** are
recommendations the owner has not confirmed. What to expect of it in everyday use is
in [limits.md](limits.md).

InnKeeper is a self-hosted, multi-user roleplay app: characters, group chats
with several characters, a model per character or per roleplay, and an assistant
that helps write characters. It connects to local and external AI services.

## 1. The rule everything else follows

**The server never stores, logs or can later recover what a user writes.**

There are two exceptions, and both are a user's own choice: something they
publish to the library, and something another user shared with them that they
report (section 13).

Private content is encrypted in the user's browser with a key the server never
receives. This covers messages, characters, personas, lorebooks, scenes, prompts,
images, chat titles and the user's own API keys. The database holds encrypted
records. An admin with full access to the machine and its backups gets
ciphertext.

What this design does not hide, stated plainly so that nobody promises more:

| Exposure | Why | What limits it |
|---|---|---|
| Text of a request to a **global** AI service | The server adds the admin's key, so the request passes through its memory | Never written to disk or logs. Requests to a user's own service go straight from their browser and never touch the server |
| A picture service sees the description it is sent, and may keep it | It has to draw it | The user reads the description before it goes. A program at home keeps it at home |
| The AI provider sees the prompt | It has to answer it | The user picks the provider. The app shows where each model runs |
| A modified server | Whoever runs the server also serves the web page, and altered page code could capture a key | The owner accepted this for version one ("website first, app later", 2026-12-21). Reduced by a strict content security policy, no third-party scripts, signed images and published hashes. A packaged app closes it later, so all web files stay static and free of content, and the key code stays in its own module |
| Weak passwords | Someone with a copy of the database can guess passwords for as long as they like | A slow password hash, a 14 character minimum with a strength check, and passkeys and recovery codes, which cannot be guessed |
| Deletion and old copies | The server can delete or withhold records, or put back an older copy | It cannot alter or forge one unnoticed. Browsers keep their own encrypted copy and notice when the server has gone back in time |
| Counts, sizes and times | The server needs them to store and sync records | It sees how many characters, personas, scenes, lorebooks, own kinds, presets, own AI services and chats someone has, how many messages, maps, memory records and changes of its own each chat, how many maps each scene and how much lore each lorebook holds, how many pictures a record has, rough sizes, the day of the last change, how often each record was saved, and how often everyone together asked each global service in a week. While someone has a daily limit, it also keeps how many tokens and pictures they used today, and deletes that the next day. No backup has it, and no page of the admin shows it. How much people use services of their own is only in their own encrypted records. From how often such a record was saved, the server sees roughly in how many quarter hours someone used an AI, not how many answers they got. Of a story with several people it knows who is in it with whom, and when somebody writes there. Never names or titles |

Consequence for users: if someone loses every way to unlock (password, passkeys
and recovery code), nobody can restore their old messages. A reset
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
| Package | One non-root Docker image with a read-only filesystem apart from `/data` | SQLite's temporary files go to `/data` too (`SQLITE_TMPDIR`). In memory, deleting a full account could take more than the container has |

## 4. Repository layout

```
crates/inn-protocol/    Types and their limits. The contract between sides
crates/inn-vault/       Password hashing, key derivation, record format
crates/inn-providers/   AI request building and stream parsing. No network
crates/inn-engine/      Cards, lorebooks, prompt assembly, group turns
crates/inn-picture/     Checks and cleans pictures that will be published
crates/inn-wasm/        Thin browser bindings over the crates above
server/                 The Rust program
  src/auth/  src/records/  src/relay/  src/admin/  src/mail/  src/library/
  src/shares/  src/together/  migrations/
voice/                  The optional program that reads aloud
web/                    Vite project with two separate bundles
  src/app/              The user app, served at /
  src/admin/            The admin app, served at /admin
  src/ui/               Shared visual components and theme tokens
  src/protocol/         Generated from inn-protocol. Never edited by hand
docs/                   This file, formats, the guide, sign-off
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

One of the two is kept in the browser, marked non-extractable. The other is
locked for the session. Script that got into the page could read what the user
can read at that moment, but could not carry off what opens records written
later. The exception is script that is already running while the user unlocks:
it can take the password, the code or the vault key itself, and then later
records are not safe either. `docs/vault-format.md` has the details and the
limits.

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
  policy lets only `web/src/app/workers.ts` start one, and it starts only the
  app's own.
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
- People join with a password, a passkey or both (the owner, 2026-12-22). With
  only a passkey, the account is made after that passkey has opened the vault
  once. If it cannot, the page asks for a password as well, before there is an
  account. On a device where the passkey signs in but cannot unlock, the
  recovery code opens the vault, and the page offers to add a password or a
  passkey of that device.
- Without a password, a sensitive change is confirmed with a fresh passkey
  sign-in. The server refuses to take away the last password or passkey that has
  a wrapped copy, so the recovery code is never the only way left. The page
  suggests a second passkey.
- A sensitive change needs proof that is a few minutes old. The server looks
  at the session once more inside the transaction that makes the change, so a
  session that ends in the same moment changes nothing. A test refuses a
  handler that skips this.
- Between page loads, the browser keeps the browser key and a second key that
  opens the session key held in the server's session row. Neither side is enough
  alone. It locks after 12 idle hours unless the device is trusted
  **[default]**. Locking reaches every open tab.
- An old password with an old backup still opens the vault, so changing a
  password does not lock out someone who has both. "Change my lock" does, for
  everything written after it. The screens must say this correctly.
- Approving a new device passes its public key by QR code, never through the
  server.
- Emailed reset: single-use token, 30 minutes, stored hashed. It asks for the
  second factor if there is one, ends all sessions, and shows a notice at the
  next sign-in. The old wrapped copies are kept, and content stays locked until
  a passkey, the old password or the recovery code opens it. "Start fresh" makes
  a new vault key and leaves old records locked, not deleted. "Open what is
  locked" brings them back later with a recovery code, a password or a passkey
  from before (`vault-format.md`).
- Whoever runs the server can make the same link by hand, for people without a
  confirmed address or a server without email. It lasts a day, a new one ends
  the one before, and everything above holds for it too. The admin confirms who
  they are first. The person sees a notice when it is made and when it is used,
  the other admins see one when it is made, and the log says only that it
  happened. An account with only a passkey gets a password by it. Nobody can make
  one for somebody who switched such links off. The page reads the token from
  behind the `#`, as with every link, and shows whose password it changes.
- The browser gives a value made from the vault key when it makes a vault, and
  shows it after unlocking. The server keeps only a keyed hash, which nothing can
  add or change later, and notes for each session which vaults it has shown. That
  is how it tells somebody who can open a vault from somebody who can only sign
  in. A vault that goes out of use gets a date, once. Known limit: this belongs
  to the session, so a stolen cookie of one that has unlocked counts as well.
- A session that has not shown the vault's key gets nothing of its person: no
  records, pictures, stories with others, links, pen names, use or shared models.
  `Unlocked` (`auth/vaults.rs`) stands for that in one place, and a test goes
  through every route. What everybody may see and `/auth` stay open. What this
  does not close: such a session can start fresh, which ends the others and
  leaves a notice, and then sees pen names and today's use, but no old story. It
  also gets the wrapped copies when it signs in, and can guess at the old
  password at home, so a long one matters. A vault from before there were such
  values can never be shown and stays shut. No released version has made one.

## 6. Record store

The server offers one generic encrypted store, not a table per feature. New
features normally need no server change, which is what lets screens be built in
parallel.

`records(user_id, id, collection, parent_id, version, seq, blob, updated_at)`

- `id` is a random UUID made in the browser. `collection` is a fixed name from
  `inn-protocol` (`character`, `chat`, `message`, `persona`, `lorebook`,
  `lore`, `scene`, `kind`, `preset`, `provider`, `settings`, `memory`, `map`). `parent_id`
  groups messages under a chat so they can be paged. A map lies below a story or a scene.
- `seq` rises with each change by that user and drives sync between devices.
- Deleting a record empties it and everything below it, pictures included, so a
  deleted chat leaves nothing behind. SQLite overwrites deleted content, and the
  server empties the write-ahead file every five minutes and when it stops.
  `updated_at` is rounded to the day.
- Paging follows the order of creation, so editing an old message does not move
  it.
- A session may only replace or delete what is locked by a vault whose key it has
  shown (section 5). That covers everything below a deleted record too, at any
  depth, and one refusal refuses the whole batch. So somebody who gets into an
  account by its mailbox can neither read the stories nor destroy them. They can
  still add records until the account is full. If they add one below a story,
  the owner cannot delete that story until 30 days after the stranger's vault
  went out of use. What is locked by a vault that went
  out of use 30 days ago can be deleted by any session, never replaced, so that
  nobody is stuck with a full account. Everything stored has to name a vault that
  the account has had.
- When the server refuses such a change, the browser shows every key it has and
  tries once more. What is still refused does not hold up the rest: a deletion is
  taken back and the person is told why, and a replacement waits as a conflict.
- Each user has a storage limit, `INNKEEPER_USER_STORAGE_MB`, for records and
  pictures together. Deleting always works.
- Answers carry the user's highest `seq`. If it is lower than what a browser has
  seen, the server was restored from an older backup. The browser then stops
  syncing, keeps everything, and offers to send it again.
  This can miss a restore if another device has already written past the old
  number. Nothing is lost locally then, but it is not offered again by itself.
- A browser notices a version that does not open, and keeps the last good one
  beside it. It cannot check a deletion, so a dishonest server can remove a
  record from every device.
- When the store reports that it is `closed`, every screen takes its content
  away.
- Messages and memories belong to a chat, and lore belongs to a lorebook.
  Nothing else has a parent.
- Writes name the version they replace. A mismatch returns 409, and the browser
  joins what was changed in two places by itself, field by field. A person is
  asked about anything that both sides changed, and about any change that could
  let somebody read more, such as a section's reader or a line that is no longer
  secret. What belongs together, such as an AI service's address and its key, is
  never put together from two sides.
- "Save everything to a file" gives a person a copy of all they have, locked as
  it is stored. Bringing it back trusts nothing in it but what its key opens
  (`vault-format.md`).

| Call | Use |
|---|---|
| `GET /api/records/changes?since=&limit=` | Sync |
| `POST /api/records/list` | Page through a chat |
| `POST /api/records/batch` | Create, update and delete together |
| `/api/blobs`: store, fetch, delete, and delete all but some of a record's | Encrypted pictures |

Ids of private things never appear in an address, because a proxy in front of
InnKeeper normally logs addresses. They travel in request bodies or headers, so
some reads are `POST`. A `GET` never changes anything, since the origin check
skips it.

A picture names its record when it is stored, and is deleted together with it in
one step, so a browser closed halfway leaves nothing behind.

Requests the page makes by itself, such as sync, carry `x-innkeeper-background:
1`. They do not count as use, so an open tab still locks after 12 idle hours.

Every query is scoped by the signed-in user in one shared function. Handlers do
not write their own `WHERE user_id`.

**Large uploads.** Every route that takes more than 64 KB reads its body through
`server/src/uploads.rs`. It finds out who the user is first, then waits up to 60
seconds for a place, and gives the body 60 seconds to arrive, as long as it is never
silent for 15. A user has two places. The server has 16 for raw bytes and what goes to
an AI service, and 6 for other JSON, which takes many times its size in memory while it
is read. A request to an AI service gives its place back before the reply begins.

A user's own records and their pictures have places apart from those, two for each user
and 12 in all, so that a story is saved while replies are written. A picture may take
three minutes. `server/tests/uploads.rs` goes through every route and fails for one that
reads more than 64 KB without a place.

**Large answers** hold a place too until the reader has them, through
`server/src/answers.rs`: four for each user and 16 in all. Pages of records have two for
each user and 12 in all, apart from those, so that nobody's story waits behind slow
pictures. An answer of up to 64 KB gives its place back before it is sent. A reader who
takes nothing for a minute or two loses the rest, and so does one who takes longer than
five minutes. Sound that is read aloud takes its place when the service begins to
answer.

Titles, character names, tags, file names and pictures are content and live
inside the ciphertext. Lists therefore load and decrypt in the browser.

Messages form a tree: each carries its parent message inside the ciphertext, so
regenerating, swiping between replies, editing and branching share one model.

### Searching stories

Search runs in the browser over what it has unlocked (`web/src/app/search`). There
is no index, and the server learns nothing of it. What was typed is kept nowhere:
not in an address, a log or the browser's storage. While somebody searches, up to
15 million signs of unlocked text stay in memory, so that one more word is quick.

A message that is covered for this person gives away only that there is something,
and never its words, its speaker or its time. The search over all stories does not
even say that. In a story with several people whoever hosts it is asked before what
they found takes everybody to another branch, and the others search only the branch
that they see.

## 7. AI connections

| Whose service | Path | Who sees the text |
|---|---|---|
| Global, offered by the admin (external or on their network) | Browser, server, service | Server memory while it runs, and the service |
| The user's own external service **[default]** | Browser, service | The service |
| On the user's own computer | Browser, `localhost` | Nobody else |
| Maple, with the admin's key | Browser, server, its helper beside the server, Maple | Server and helper while they run, and Maple as far as its protected hardware does not keep it out |
| Maple, with the user's own key | Browser, its program on the user's own computer, Maple | The same, without our server |

**Global services.** `POST /api/relay/chat` takes a normalized request naming a
model and streams normalized events: `delta`, `reasoning`, `usage`, `done`,
`error`. The server adds the admin's key, which users never see.
`POST /api/relay/decide` does the same for models that only choose, and answers
with numbers.

- The admin enters each address by exact host and port. A private address is
  fine there, because users can never supply one. Redirects are not followed.
- No user id or email is sent to a service. Privacy switches are always on where
  they exist, such as `store: false` and the `provider.zdr` of OpenRouter,
  RedPill and NanoGPT. Where one could not be heard, nothing is sent.
- Streamed text is grouped into pieces of about 100 ms, which hides some of what
  the timing of an encrypted stream reveals.
- Error text from a service can quote the prompt, so it goes to the user's
  screen and never to a log.
- Limits apply per user for rate, size, duration and concurrency. The admin can
  set a token allowance.

**The user's own services.** The browser decrypts the address and key and calls
the service itself. The content policy lists the services known to accept this:
Anthropic, OpenAI, Google, OpenRouter, xAI, RedPill, NanoGPT, Featherless, Arli
AI, Infermatic, Lebrel, Hemmingway, and any port on `localhost`. The admin can add addresses with
`INNKEEPER_EXTRA_AI_ORIGINS`. Each of those also counts for a socket, which
ComfyUI needs. There is no relay for
other services, so users cannot make the server contact anything.

Only the Google and Anthropic preflights were checked first hand, and
Anthropic's needs its opt-in header,
`anthropic-dangerous-direct-browser-access`. The provider work must test the
rest, and the screens must explain a refusal in plain words.

Adapters live in `inn-providers`, which both the relay and the browser use:
OpenAI-compatible (OpenRouter, Ollama, llama.cpp, KoboldCpp, LM Studio, vLLM),
Anthropic and Gemini. One more, for the scene director (section 11), only
chooses from lists: `/v1/systemone`, with up to 16 questions in a request.

**Naming a service.** Wherever a service is stored, it is a `ServiceRef`: either
one of the user's own or a global one, each with an id that InnKeeper made. The
page decides which of the two it is from where the service came from, never from
what the server says, or the server could offer a model under the name of the
user's own service. A new address, path included, gives a new id.

On a Mac, Ollama can keep chats on disk for 24 hours unless
`OLLAMA_KV_CACHE_DISK_SIZE=0` is set. The page for connecting one says so.
llama.cpp keeps the text of earlier requests in its memory, 8 GB at most unless
`--cache-ram` says otherwise. On the user's own computer that stays on, because
it makes a change of speaker about four times quicker.

### Which AI does what

Five jobs can each have an AI of their own (`AiJob`): writing the story, directing the
scene, the work in the background (memory, the Ledger, keeping lore up to date,
shortening long texts), the assistant, and pictures. Voices have a page of their own
("Reading aloud"). Whether lore still holds is asked of the scene director first, if the
story has one that only chooses.

- **What counts first** is what the story says, then the user's own choice, then what
  the admin offers as a start. A story keeps its scene director from when it began.
- **Whoever adds a service of their own means it for their stories.** The form for a new
  one has "Use it for my stories", ticked unless they already have a default. Its first
  model that writes then becomes their default (`addForStories`), also in place of the
  admin's. Stories with a model of their own keep it.
- **The admin's choice is only a beginning.** Users see where it comes from and can
  change it. The admin does not see what they picked.
- **A choice never gives a permission.** The story still asks before a service reads it.
- **Nothing goes to another service by itself**, not even when one has no credit left.
  Another one may not have the story's permission, and it may cost somebody money. The
  screen says what happened and lets the user pick. Without a scene director the turn
  order decides, and what the background work has not read waits.
- All of it works without anything from the admin.

### Pictures by AI

InnKeeper makes no pictures itself and ships no picture model. It hands the work
to other systems: an online service, or a program such as ComfyUI on another
machine. As with text, the admin can offer one to everyone through the relay,
and users can connect their own, which the browser calls directly.

- **Only when the user asks.** A picture can be a portrait, a scene background,
  or the current moment of a chat. The app never makes one by itself.
- **The picture service gets a description and never the chat.** For the current
  moment, a model that may already read the roleplay writes the description. It
  is given only what is on the user's screen: the latest messages, without
  hidden and out-of-character ones, and the sections for everyone of those
  present. Never memories, notes or anything for the narrator, or it could give
  away a twist. The user sees the description, can change it, and then sends it.
- **A description is only text.** It may come from an AI that has read a
  stranger's card, and some picture programs look for commands in it. The
  adapter replaces every `<` and `>`, and puts the text into a workflow as a
  value and never by pasting.
- **Only text goes out.** No picture of the user's is sent as an example.
- **It is one more reader.** Even a description says something about the story,
  so the app asks once per roleplay before a picture service gets one, or once
  per story for a portrait. The button always names the service. Sections for no
  AI are never used, and what is marked as a spoiler stays out.
- **Adults.** A picture is asked for as not intimate unless the user switches
  that on. That needs a stated age of 18 or over for everyone in it, which for a
  moment of a chat means everyone on stage and the persona. This and the fixed
  sentence about adults are added by the code after the user's last change, also
  when the browser calls the service itself, and the screen shows them. This
  looks at the age field and not at words, so it catches mistakes and not bad
  intent.
- **The answer is untrusted.** It must hold the picture itself. An address to
  fetch it from is refused, so that no service can send the server or the
  browser somewhere. Type and dimensions are read from the first bytes before
  anything decodes it, also for uploads. The browser redraws the picture, which
  also removes the description that some programs hide in the file, and makes a
  small copy for lists.
- **Uploading works everywhere too.** Every place that takes a picture by AI
  (portraits, scene backgrounds, moments in a chat) also takes the user's own
  file, by choosing, dropping or pasting it. The browser redraws it before
  encrypting, which removes hidden details such as where a photo was taken. It
  takes PNG, JPEG, WebP and the first image of a GIF, within a size limit, and
  never SVG. An uploaded picture is not sent to any AI, and nobody looks at what
  it shows.
- **Saving.** Nothing is kept until the user keeps it. Then it is an encrypted
  picture of its record, and the description is stored encrypted beside it. The
  description may quote the story, so it stays behind when something is
  published or shared, and is never put in a prompt. Pictures count towards the
  user's storage.
- **The relay** passes description and picture through memory only. It limits
  the size of both and the time, and allows one picture at a time for each user.
  The admin sets how many pictures a day each user may make, because tokens do
  not count here.
- **What the other system keeps is out of our hands.** Whoever runs it can look
  at what it is sent, and the app says so and names who that is. ComfyUI, for
  example, keeps a list of what it made, and depending on its workflow saves the
  files. We delete our entries when we can, also after a cancel, an error or a
  timeout, and always by our own job's id. Each job gets a random name that says
  nothing about the user. The admin's page says what to switch off.
- **Letting a browser call a program at home** needs a switch in that program.
  Our instructions always give the exact address to allow, because allowing
  every address would let any website read the user's pictures. Better still,
  only the server reaches it.
- A home machine that only speaks plain http can be reached by the server, or by
  the browser on that same machine. Browsers refuse it from another device.

### Reading aloud

Each character, persona and the narrator has a voice. What stands in quotes is said by
the character, the rest by the narrator. Three can speak: a service in OpenAI's format,
our own helper beside the server (`voice/`, off until the admin switches it on), or the
device itself.

- **Only a tap begins it**, or the switch "Read new replies aloud", which is off and
  counts for one story. Locking, leaving the page and a second tap stop it.
- **A voice service is one more reader.** It needs the same yes for each story as any
  other AI service. In a shared story everybody has to agree, through the same `gate`.
  Whoever plays in somebody else's story hears it only from their own device. While a
  change of the story does not open, no service is asked, as for every other AI.
- **What is covered is never read aloud.** Neither is what is hidden. A message that is
  hidden, deleted or changed while it is read ends at once, and one that waits its turn
  is looked at again before it begins.
- **Of the device's voices, only those count that the browser calls local**, because the
  others send the text to the browser's maker. Chromium on Android calls every voice
  local without knowing it, and the phone's own speech program may use the internet. The
  page says so. The voice is looked up again right before
  each part. If it is gone, nothing is read, or the browser would take another one.
- **Text goes out part by part**, and at most the next part is made ahead, so nobody
  pays for what they do not hear.
- **Sound is never stored**, by the app, the server or the helper. The relay passes text
  and sound through memory only. The helper writes no log and has no way out to the
  internet.
- **Who has which voice belongs to the user**, in one encrypted `settings` record. It is
  not in a story or on a character, so it cannot be shared or published.
- A voice is tried with a fixed sentence that we made up, never with words of a story.
- The helper uses up nobody's daily allowance. A service that costs the admin something
  counts four characters as one token.

## 8. Accounts and /admin

- Everything for administration, pages and API alike, sits under `/admin`, so a
  single proxy rule covers it. With an address of its own
  (`INNKEEPER_ADMIN_ORIGIN`), it moves to a port of its own, 8081, and the public
  port answers 404 for it.
- **Backups.** One file holds the database and the server secret, locked with a
  restore code (X25519, HKDF, AES-256-GCM). The server keeps only the public half,
  so it can make copies every night and never open one. The code is shown once and
  typed back. A new code, a download and a deletion take a fresh proof, and other
  admins are told, also when the nightly copies are switched off. A backup comes back only while a new server is
  set up, never over accounts. The file counts as hostile until all of it was
  checked: its tables and triggers must be exactly those our migrations make.
- The admin app is its own bundle with its own session cookie. For the strongest
  separation it can use its own hostname (`INNKEEPER_ADMIN_ORIGIN`), because
  cookie paths alone are not a security boundary. At the app's own address, a
  script flaw in the app could use an admin's open session. That is why a fresh
  code is asked for before a global service or the mail server is added or gets
  another address, and before an admin is added. With a new address, the
  service's key has to be typed again.
- Admin accounts are separate from user accounts and hold no roleplay content.
  Someone who runs the server and also plays has an ordinary user account that
  is as unreadable as everyone else's.
- Admins must have a passkey or an authenticator code. A password alone is not
  enough.
- Admins can invite, disable and delete users, clear a user's second factor, set
  allowances, and manage global services and email. They cannot unlock content,
  impersonate anyone, or attach a new unlock method.
- Without an invite nobody can sign up, unless an admin allows it. Whoever then asks
  gets an invite by email that works only for that address, for a day. So the
  sign-up has one way in, the address is confirmed, and the answer never says who
  has an account. It needs a mail server. How many links leave the server in an
  hour, and how many people may come that way, have a limit.
- Whoever came that way is a visitor (`users.visitor`) until an admin makes them a
  member, and the other way round. Visitors have less room, and publish only if an
  admin lets visitors do so. The relay refuses them (`SharedAi`) unless an admin
  opens the global services to them, with a number for each day. What one person
  may use in a day stands in one view, `daily_limits`. In a story that a member
  hosts, the host's AI answers them, because the host asks it.
- Guessing passwords and codes gets slower after a few failures, counted by
  account, by browser and by address. An account is never locked, but an address
  that has used up its share is refused for up to ten minutes. A browser that
  has signed in before has its own count, so a stranger cannot keep the owner
  out of it, and some places for the slow check of an admin's password are kept
  for browsers that an admin has used. Addresses are used only if `INNKEEPER_TRUSTED_PROXY`
  names the proxy that reports them, and they stay in memory.
- Global API keys are encrypted at rest with the server secret, and are never
  shown again after saving. The secret is a file on its own volume, and leaves
  the server only inside a locked backup.
- A new server is set up in the browser, and does nothing else until then: every
  page leads to the setup, and other routes answer 404. It asks for the setup
  code from `INNKEEPER_SETUP_CODE`, or for one that the server makes at each
  start and logs. That code and the link of `INNKEEPER_ADMIN_CODE` below are the
  only secrets ever logged. Guesses at a code from the settings are counted
  together; one that the server made is too long to guess. A right code gives a
  token for an hour, which the page sends in a header and never as a cookie, and
  which works only at the address where the code was entered.
- Making the first admin ends the setup for good, with a mark of its own in the
  same transaction. That address, always https or localhost, becomes the
  server's own unless `INNKEEPER_ORIGIN` names one. The service then starts anew
  within the same program (`restart.rs`).
- `innkeeper admin-code`, run on the machine itself, makes a link for an admin
  who is locked out. It works only on a server that is set up. The setting
  `INNKEEPER_ADMIN_CODE` does the same without a terminal: the first start with a
  new word logs one link. The words are kept as keyed hashes, so none works twice,
  and one that a new server was started with never does.
- Users see a notice for each admin action on their account. They also see one,
  and get an email if their address is confirmed, when a passkey is added or
  removed, the password changes or goes, codes are switched off or moved to
  another app, links for a new password are allowed, or the lock changes. It says what,
  when and from roughly which kind of browser ("Firefox on Windows"), in fixed
  words of the server. Nobody can clear the list, which goes back 90 days.
- A person can delete their own account, with everything stored and published
  under it. It asks who they are first. It is refused for 30 days after an
  reset with a link or a fresh start, or whoever controls the mailbox could destroy
  everything. An admin can still remove the account. Copies that others made
  stay with them, and a backup of the server from before still holds it, locked.

## 9. Logs

Logs hold: time, route *template* (not the filled-in path or query), status,
duration, a random request id, byte counts, and security events such as sign-in
failures. Errors are logged by code.

Logs never hold bodies, headers, query strings, record ids, email addresses,
provider error text or model output. That an AI service refused a chat for its
content is a fact about the content, so it is not logged either. This is enforced
in seven ways:

- Private values use wrapper types whose `Debug` prints `[private]`.
- Handlers read bodies through `Input<T>`, because axum's own `Json` quotes the
  body in its errors.
- Clippy bans `dbg!`, print macros and writing files. One function in `files.rs`
  is allowed to, for the server's secret.
- Every entry is a fixed sentence or has one of the shapes listed in
  `server/tests/common/entries.rs`, which says what each value may look like. A
  test checks this in the code and in what is really logged.
- Only our own crates can write to the log. What a library reports is dropped,
  because it may quote what it was given.
- A crash is reported by file and line only, without its message.
- A test sends marked text through every route and looks for it, in several
  encodings, in the logs and data files. Another test fails if a route is
  missing from it.

## 10. Adults only

InnKeeper supports explicit roleplay between adults. Whoever joins, and every
admin, first reads one page of terms and ticks two boxes: 18 or over and of age
where they live, and agreed. Nobody is asked for a date of birth, a picture or a
document. The server keeps the version and the time of the yes in `agreements`,
and nothing else. It insists on it: without a yes to the terms as they are now,
`Unlocked` and every admin route outside `/admin/api/auth` answer
`terms_needed`. Signing out and deleting the account still work. The text is in
`web/src/ui/Terms.svelte`. When it changes in a way that matters, `TERMS` in
`crates/inn-protocol/src/terms.rs` goes up and everybody is asked once more. The default prompts and the character assistant treat characters in
sexual scenes as adults and decline sexual content involving minors. Global
models carry an admin-set "explicit content allowed" flag, because some
providers forbid it and may close the admin's account. The app shows that beside
the model and leaves the choice to the user.

**Nothing is judged by its words.** InnKeeper has no word filter and scans
neither chats, characters nor published items for topics, because such filters
stop harmless text. The only automatic refusal about people is a number: an NSFW
or Edge item cannot be published, and something its owner calls sexual cannot be
shared, while the age field of anyone in it is empty or under 18. Levels and
themes hide things from readers who do not want them, and stop nothing. People,
not programs, judge reports. An AI company may still refuse a request by its own
rules, and the screen then says that the refusal came from the AI service.

## 11. Roleplay model

A roleplay has a cast, the user's personas, of whom they play one at a time,
lorebooks, and a narrator setting:

- **Narrator and cast.** Characters take turns, each through its own model. The
  narrator is one more voice with its own model and instructions. It sets
  scenes, runs events and plays bystanders.
- **Narrator voices everyone.** One model writes the whole reply, which suits
  flowing scenes and costs less.
- **No narrator.** Only characters speak.

There are four turn orders:

- **Natural** **[default]**: named characters first, then by talkativeness and
  importance.
- **Turn by turn** (`list`): everyone on stage speaks once, in an order the user
  can arrange, and then it is the user's turn.
- **Random order** (`pooled`): everyone once for each message, in random order.
- **I choose** (`manual`): nobody speaks until the user picks someone.

Tapping a portrait makes that character speak next, in every order. Beside a
cast the narrator speaks when needed (a new scene, a running event, nobody
present to answer, or a message in which the user only does something: in asterisks, or
outside of quotation marks if they use them, and not after a question), first in each round, last in each round, or only when asked.
"When needed" is the default. It is told not to write for characters who have
their own voice, nor for the user. After the narrator, somebody who is part of the talk
still answers the user's message, also if the narrator's line says that it is the user's
turn. Whomever that message names or means goes first, whatever the narrator tells and
whomever a model names. "The rest of you" means everybody but those it names and whoever has
just talked with them. They all answer, as far as the number of replies allows.

When a message names nobody, it can still mean somebody: "the man with the chessboard" is
found by comparing its words with each short line and with what the persona sees of them.
Otherwise whoever is part of the talk answers: somebody who spoke
lately, the last one most likely. Whoever is only there stays quiet until they are named.
Only where nobody has talked yet can it be anybody. After an opening it is whoever is
named beside the last thing that is said in it.

Whoever ends a reply with a question is told to stop there, and whoever was asked is
next: the one who is called by name, or else the user whose message the reply answers.
That counts more than what the reply's last line says, because small models often name
just anybody. Without a name in the question, the line counts only if the reply names
the same one. "Let them talk" goes on as before.

**How it is told.** Every voice is asked to let people talk as they would out loud and
to tell the rest in everyday words, at the top and once more near the end, because there
it counts most. Lines that show how somebody talks do more than any rule, so the
assistant writes some for each new character. All voices are told the same tense, and
whether characters tell of themselves as "I". Both are taken from the first
message that the voice reads, by a few English words. In another language they are only asked for one tense.
A first message with quotation marks also asks for them. None of this is sent to a voice with main instructions of the user's or the card's own.

**Acting one's age.** Each voice, and a narrator who knows all, is told the age and the one
line of whoever it plays, before their sections. For somebody under 18 a sentence also says
that they talk, think and behave like it: with the bare number, a small model still let a
child talk like a grown-up. The other voices hear only the age of somebody under 18.

**Asking back.** Asked "which day did you say?" about something that was never said, a small
model makes a day up. So only when the user's newest message asks back like that, which a
few English words tell, a character is told that "I don't remember" is a good answer. Told
always, they forgot their own lives too.

**Coming and going.** A reply ends with a line that says who is in the scene then,
`[Here: names]`. It is cut off like the others. The app compares it with who was there:
one can come in with a reply. Whoever comes must be
named just then, whether they were close by or away. Whoever is with another group stays
there. Small models forget people, so whoever leaves at once must be the only one missing,
and be named or be the speaker. If the time and place line says that the story is
somewhere else now, everybody who is missing has stayed behind, and is not present at
that reply, so the map leaves them where they were. With a map, they are in the scene
again as soon as the story is back in that room, also inside one house. Otherwise whoever is
missing in two replies in a row has left. A line that is half there or fits nobody changes nothing. The screen says who
came or left and offers to take it back, and in a shared story the host lets them in.

A message records who wrote it (the user, a character, or the narrator) and who
was present. Beside a cast, a character's model is only sent the messages that
the character was present for, so talk behind their back stays there. Someone
who walks in because of a message counts as present at it. So does whoever
was left somewhere, at the reply that brings the story back there. Presence is always
stored, as a list or as "unknown". Only an import writes "unknown", and such
messages are sent to everyone, also to someone who joins later. The narrator is
sent all of them.

### Talking among themselves

Characters answer each other without the user, and always stop by themselves.

- **After the user's message** up to 3 replies follow **[default]**, set for
  each roleplay from 1 to 10. With 1, only one of them answers. This is
  `Turns.most`. Turn by turn does not use it: there, a round is as long as the
  number of speakers, 30 at most. When a scene came from somebody else and a
  round has more than 10 replies, the app says how many and asks once before the
  first one, because the user pays for them.
- **"Let them talk"** starts a stretch without a message from the user, which
  goes on until the scene comes to a natural end. It asks for no number. A
  safety limit of 30 replies **[default]** stays, because each one is paid for.
  It stands in the roleplay's settings, from 5 to 100, and is never asked for at
  the button. It is never part of a shared or copied scene.
- The next speaker is chosen again after every reply, from what was just said.
  The narrator's replies count too. Where the narrator voices everyone, a
  stretch is several replies by the narrator.

**A pause before each next reply** gives the user time to read and to cut in.
The next speaker is shown as typing for 3 seconds **[default]**, which the user
can set from 0 to 15. It is the least they wait: see the pace below. The request
goes out only after the pause, so cutting in during it costs nothing. The first
answer to the user's own message has no such wait. With reduced motion the sign
is plain text, and a screen reader hears it once for each speaker.

**After the user's own message** there is nothing else to read, so their message
stays on the stage until the answer has words. Whoever answers is lit, and below
it stands how long that usually takes. We say so once a model was measured twice,
by whether it thinks first, from 4 seconds on and rounded, and there is no
countdown. After twice that time, and at least 5 seconds more, it says that this
takes longer than usual. Typing and Pause do not hold this answer. Picking
somebody else drops it while it has no words, except an answer from outside the
story. The times are the same for all stories, are never stored, and are gone once
the vault locks (`chat/waits.ts`). Nothing is sent to an AI while the user types.

**A pace to read at.** A quick AI says everything before anyone can read it. So
the words of a reply appear at one and a half times the speed at which the user
reads, by default 230 words a minute **[default]**, and the pause grows until
the reply has had time to be read. An AI that writes slower than that is shown
as it writes, and waits only for the pause. "Show all" puts the whole reply on
the screen, and "Go on" lets the next one speak at once. The speed belongs to
the person and the device, and "All at once" switches this off
(`chat/reading.svelte.ts`).

- This is about the screen alone. A reply is saved as soon as it is there.
- We measure how long each model took to its first word. The next request goes
  out so much earlier, but never before the pause is over, so a model that thinks
  for long does so while the user reads. The last reply stays on the stage until
  the next one has words.
- If the user cuts in while the AI still writes, the reply ends with what was on
  their screen. One that is finished and still appearing is saved already, and
  stays whole. One of which nothing was shown yet is dropped. It has been paid
  for all the same.
- Pause, typing and whatever covers the story hold a reply that is not shown yet.
  Picking somebody else drops it, and they speak in its place. A change to
  who is there, who is muted or how they take turns drops it too. It was written
  for how things were before, so it is decided anew who speaks.
- It keeps nobody waiting in another place: once the AI has finished, those there
  are answered.
- What happens where the user plays nobody has no such pace.

**Cutting in.** When the user starts to write during a pause, it waits with
them. If they send the message, the characters answer that. If they empty the
box, it carries on. When they start to write while a reply is coming in, that
reply finishes and the next pause waits. If they send before it has finished,
the reply ends there, as if the character had been interrupted, and what was
on the screen stays.

**Pause and Continue.** A Pause button does the same without typing. A reply
that is being written is finished, and then nothing goes out until the user
presses Continue. The count and the next speaker stay as they were. Emptying the
message box ends only the wait that typing began, never this one. A page that
goes out of sight pauses too, and does not go on by itself when it is back. The
same holds while something covers the story, such as a panel on a phone.

**A slow service.** After 15 seconds without a word the screen says whose AI is
still reading, with Stop and "Use another model". A service that was never
allowed to read this roleplay is asked about first, here too. A service on the user's own
computer may take 5 minutes for its first word and one minute between two, and
then counts as failed. Beside a cast every character has a request of their own,
because each knows other things, so a local model reads the story again at each
change of speaker. The model picker says that a large cast is slow there.

**Choosing who is next.** Tapping a portrait or the narrator during a stretch
makes them speak next, once. It wins over the turn order, the `[Next: ...]` line
and the small director AI described below, and over the ends 2 and 3. It does
not cut off a reply, and does not go past the number. Tapping again takes it
back. A "My turn" button pauses after this reply. When nothing is
running, a tap gives one reply and no more. Where the narrator voices everyone,
the prompt says whom the reply is about.

**What ends it**, whichever comes first:

1. the number is reached: the setting after a message, or the safety limit of
   "Let them talk";
2. someone speaks to the user's persona or waits for them;
3. the scene has come to rest;
4. the user sends a message or presses Stop, at once;
5. an AI service fails, marks its answer as a refusal, stays silent too long, or
   an allowance is used up. None of these is tried again by itself, and a
   refusal is not stored as anybody's words;
6. the next speaker's service was never allowed to read this roleplay. The app
   asks, and does not go on alone;
7. a reply says almost the same as one just before it. In "Let them talk" the same
   speaker first gets one more try, which takes its place;
8. no words come back, also when asked again.

Turn by turn, 2 and 3 never cut a round short. After a message the user's turn
comes anyway, so the line described next is not asked for. With "Let them talk"
it is asked for, and 2 and 3 take effect when the round is complete.

**A reply without words** has nothing in it once our own lines are out. Small
models send one now and then. It is never stored, shown or counted. The same
speaker is asked once more, without the `[Next: ...]` line. If that is empty too,
somebody else gets one try, unless the user had picked the speaker. Then it stops
and says "No words came back. Try again, or use another model." So at most three
requests are wasted. This holds after an ordinary message too, but never for a
refusal.

**How 2 and 3 are noticed.** While more replies may follow,
the prompt asks the model to end with one line, `[Next: name]`, `[Next: user]`
or `[Next: nobody]`. The engine takes that line out while the reply streams, as
it does with the stamp, and it is never shown or stored as text. It may only
name someone on stage who can speak, and otherwise counts as missing. If it is
missing, the usual turn order decides. After a message of the user's, the
engine then also ends the stretch when the last question names the persona and
nobody else on stage, or when everyone the user had named has answered.

The prompt says what "come to rest" means: what they were talking about is
settled, they part or fall asleep, or nobody has anything new to say. A lull in
the middle of something is not an end.

**"Let them talk" does not depend on that line,** because small models often
forget it.

- If the line is missing or unreadable, the model that just wrote is asked one
  short question: who speaks next, the user, or nobody. It answers with a number
  from a list, as the small director AI below does. It is sent the last few
  messages that this speaker may read, and nothing else, so it learns nothing
  new. This runs during the pause, and the next reply waits 5 seconds at most
  for it. Without a usable answer the turn order decides. If the director AI is
  on, it is asked instead.
- The prompt says that the user is listening and wants the others to talk. "User"
  and "nobody" count from the third reply on, so that a model cannot end the
  scene as soon as it starts. With only one character on stage, both count at
  once.
- From then on both need **two signs**, because small models write them far too
  often. A sign is the line of this reply, the answer to the short question about
  it, or that the reply before came out the same. For "user" it is also a sign
  that the last question names the persona and nobody else on stage. The short
  question is asked when the line is the only sign. If it names somebody else,
  they speak, and if there is still only one sign the turn order decides. In the
  closing replies described below, "nobody" counts at once.
- When two people have held the last 6 replies and others could speak, the prompt
  names those who have been quiet. It is an offer: two people may be having a
  private talk, so a `[Next: ...]` line still counts. A name in the text alone
  then no longer decides, and whoever has been quiet longest is likelier.
- For the last replies before the safety limit (a fifth of it, from 2 to 5), the
  prompt asks them to bring the scene to a close, and the very last one to end
  it. This is the engine's work and holds with and without the director AI. So
  a stretch rarely just stops.
- These short questions are never asked after an ordinary message, where the
  number is small. The setting says that they cost a little.

While it runs, the screen shows "2 of 3" after a message and "Reply 4" while they
talk, beside Pause and Stop. Afterwards it says why it ended, and names the
safety limit if that was the reason. One press takes back the whole stretch,
also after an ordinary message, and "Keep going" starts another. Each reply is a request of its own that somebody pays for, and
memory may add its own. The server cannot tell a stretch from single replies, so
for global services the admin's limit is the user's token allowance.

**A small AI as the scene's director**, if the user wants one. It is off until
they pick its model: their own, a local one, or one the admin offers. The usual one
from "Which AI does what", their own choice or the one the admin begins with, is
copied into each story that begins, so the story says whether one reads along. It
still has to be allowed there. Older stories stay as they are. After each reply it decides who speaks next or whether to
stop. It also says who answers the user's own message, if only chance would.

- **It only chooses.** It gets a numbered list, the characters on stage who can
  speak, "the user" and "nobody", and answers with one number. It never writes a
  word of the story, and any other answer is thrown away. That is also why it
  cannot give away a secret, although it reads messages that the next speaker
  was not present for. Where the service supports it, the request allows nothing
  but the list.
- **It reads** the last few messages of the story and the one line about each
  person on stage. It gets no sections, no hidden or out-of-character messages,
  no memories and no notes.
- **It is a reader like any other.** Its service must have been allowed to read
  this roleplay, or the app asks once.
- **It may add a nudge**, also by number from a fixed list, such as "raise the
  tension", "slow down", "keep it short", "take your time", "take a surprising
  turn" or "let it end". The words the next speaker gets are ours, never the
  small model's own. Free words could carry a secret to someone who should not
  know it. The user can press the same nudges by hand, and add their own to the
  list.
- **It cannot go past anything above.** The number, the question to the persona
  and every other end still hold. It cannot bring anybody on stage.
- **It is not told the limit.** In tests a small model ignored the number or got
  worse. The engine counts, and gives the closing words to the character's own
  model as described above. The small one is good at noticing earlier that a
  scene has come to rest.
- **What it is asked:** the last messages, about 600 tokens, and a few questions
  whose answers are added up, with yes-or-no questions for what memory should
  mark, where only a chance of 0.7 or more counts. They need no labels for who
  "he" or "she" is. It seldom sees that the narrator should speak, so "when
  needed" keeps its own rule.
- **After the user's message** the rules go first: whoever is picked, named or meant
  by what they do or wear, whoever has just spoken to the user, the only one who talks
  with them, and the narrator where one is called for. Only in the natural order, with
  nobody else playing along and two or more who heard the message, is it asked who
  answers. In a trial it was right far more often than chance, and no better than the
  rules where the user talks with one person while others stand by.
- That goes into the same request as everything else about the message. Only a model
  that can do nothing but choose is asked in a second one what to remember, because
  that costs nothing and the user waits. It may pick the narrator, never the user or
  nobody. The answer waits for it as long as a pause, and for three seconds at most. If
  it is later than that the rules decide, and it is not waited for again until it has
  been quick once.
- **It works during the pause**, so a slow computer is hardly noticed. If it has
  not answered when the pause ends, fails or refuses, the `[Next: ...]` line
  decides, which is still asked for.
- It costs one small extra request for each reply, which the screen says.
- The same model answers the watched events, at most 3 at a time as
  yes-or-no questions, and marks what is worth remembering (section 12). What it
  is asked about one moment goes into one request, because reading the text
  takes longer than answering. It does not write memories unless the user picks
  it for that.

**Shipped with InnKeeper, switched on by the admin.** It is a container of its own in
`compose.yaml`, behind a profile like the other helpers, so one setting switches it
on. Docker keeps InnKeeper on the helpers' networks also while they are off: each on
one of its own, without a way out and without an address on the machine. That needs
Docker 28, and `INNKEEPER_HELPER_GATEWAY` gives it up for an older one.

It runs one small model on the server's own processor or graphics chip, and shows up
as a service that the admin can offer for this job. The model is `d1-2B` by Liquid AI, which only chooses from
lists and cannot write, so it never refuses. It chose well in 78 of 82 made-up
scenes, against 56 for picking whoever was named last. The admin's page names its
licence and does not call it open source. If the licence is a problem,
`vllm-d3-lite` takes its place.

- **It is timed first.** It cannot be switched on before the admin's page has
  tried it on that server and said how long a choice takes. Nobody has yet run it
  on an ordinary home server. If it is slower than the pause, the `[Next: ...]`
  line decides.

- It is a container of its own and not part of the server, so that a fault in it
  reaches neither the database nor the server's secret. It gets no volume but
  the model's, runs without root and with a read-only file system, and has
  limits on memory (3 GB) and processor. It has no swap and writes no core dump.
- It has no port to the outside, and no way out to the internet. Only the server
  can reach it.
- The model is not in the image, which would make every download gigabytes
  larger. A one-time step fetches it from a fixed address, checks its SHA-256
  and ends. An admin without internet access can put the file there by hand.
- What it reads is treated like a request to any global service (section 1): it
  passes through memory and is never written down. Its request logs, its page
  that shows running requests, and saving of its state are off. A test sends
  marked text and looks for it in its output and its files, as `privacy.rs` does
  for the server.
- **Chats cannot mix.** Every request brings its own few messages. Reuse of
  earlier text is off, so nothing of one chat is used for another, and the relay
  never passes on a wish to turn it on. Remains stay in the program's memory
  until they are overwritten, so no text may claim that it keeps nothing. The
  words are "never written down, and never used for another chat". A test runs
  several chats at once and compares each answer with the one it gives alone.
- It works on a few requests at a time. When it is too busy to answer within the
  pause, the `[Next: ...]` line decides.

It directs, but does not make another model willing: when the model that writes
a character refuses, that is still the answer.

### Pieces

Characters and lore are the same kind of thing, a **piece**, so that every
feature works on both. A piece has:

- a **kind**: person, place, faction, thing, event, rule, plot, other, or one
  the user made. A kind is data: a name, a colour, an icon from a fixed set,
  starting sections and starting settings. The engine never looks at a kind's
  name.
- a name, a picture, and one line that sums it up;
- **sections**, as many as the user likes, in any order. Each has a title, text,
  a lock, and who may read it;
- importance, when it is used, and links to other pieces;
- optional parts that give it abilities: a **voice** (openings, example lines,
  talkativeness), or a **plan** (when an event starts and ends).

A person can have **nicknames** (`nicknames`, at most 8). They are what others call them,
so everybody who may know the person is told them, in one line near the end of the request
that also says when the real name fits better (`names_cue` in `prompt.rs`). Turns, memory
and the Ledger go by them to find out who is meant: only with a capital, and not where two
people share one. The Scribe never fills them in, and the assistant only those that the person wrote. What takes
a name out before sharing takes these out too, and players of the same story don't get them.

A character is a piece with a voice, kept by itself so that many roleplays can
use it. Other pieces belong to a lorebook. Giving a piece a voice turns a
bystander into a character.

**Who may read a section:** everyone in the scene, only this character and the
narrator, only the narrator, or no AI. This is enforced where the prompt is
built. Another character's model sees the one line and the sections for
everyone, never the rest, because a character often holds secrets. When one
model voices everyone it plays the narrator, so it reads all but the last. Text
from another program starts as "this character and the narrator".

**When a piece is used:** always, on trigger words, when it fits the scene, or
when a linked piece is used.

**When it fits the scene** is one switch for the whole story, on from the start:
- The engine compares the words of the last four messages with those of each piece,
  in the browser and without an AI. Words that are ordinary in this story, and the
  names of who is in it, hardly count. At most two pieces come in this way.
- The scene director, if the story has one, also picks at most two, from the eight
  nearest. That is one small request of its own after a reply, once it has said
  who is next. It gives way to every other question, no reply waits for it, and it
  counts for the replies that follow.
- All of it together is at most three pieces and 400 tokens a reply. What is called
  for goes first.
- Each voice's lore is found only by what it has heard and among what it may read,
  so a secret neither comes in nor changes what does. The director's request serves
  every voice, so it holds only messages that all who are there have heard and
  sections that everyone may read. Without that, nothing is asked.
- Pieces left to chance, with a second set of words, or imported without words stay
  out.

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
Everything else on a piece is the same wherever it is used. Importance decides,
in this order:

- what is left out first when the prompt is full;
- how much detail others get about someone who is not speaking;
- how likely a character is to speak in natural order;
- whose facts automatic memory keeps in most detail.

It is not the same as always used. Something critical may still be off scene.

### Events

An event starts by hand, after a number of messages, on trigger words, by
chance, after another event, at a time in the story, some time, or when the story reaches a
described point. The last one is judged by the same small request as "when it
fits". It ends by hand, after a number of messages, or when one of its outcomes is
reached. It can happen once or again after a pause.

A time in the story is a day, counted from the opening as day 1, a time of day, or
both. It is read from the stamps below by fixed rules for English words and clock
times, never from the device's clock and without an AI. What can't be read changes
nothing. An event starts when the story comes to its time or skips past it, one with
each message. A day that was over before the event was written doesn't start it.
Without a day it starts at most once a day.

An event can also come **some time**: at a length of the story between two that are
stored with it, counted from when it was written. The story's seed and the event's id pick
which, so nothing is rolled or stored on the way, and a rewind changes nothing. From then
on it waits while the moment is tender or dangerous (by fixed English words), while another
event runs, and for five messages after one has ended. Twenty messages after the later
length it begins anyway, and waits only for others of its kind and for one that begins
with the same message, and never begins right after the user has said no or stop. It happens once. No AI is asked, and none is told that something
waits. In something published it counts from the beginning of the new story.

"What would you like to happen one day?" under "Events" in the settings of a story makes
such an event from the person's own words, for this story alone: a piece of its own
without a lorebook, so Keeper and other stories never find it. The chat doesn't say when
it begins.

An event can also bring out a **secret** (`Plan.reveals`): a section of somebody that only
they and the narrator read. Once it has been told, the text becomes something to remember,
known to whoever heard the message that told it and is still there after it. That is a
passage of the narrator's while the event runs, and not one right after a no or a stop. If
several events wait, each passage tells the one that has waited longest. Only where nobody
narrates by themselves it is what whoever has the secret says next (`told_so_far` in
`scene.rs`). Until then nobody remembers it, and their page says that it has not come out. No AI is asked, and the section keeps its
reader. The event has no words of its own: it says what stands in that section now, and its
name is always "A secret" (`say_the_secret` in `own.rs`, for everybody who asks what is in a
story). If the section is gone, empty or for no AI, the event doesn't begin, not by hand
either, and one that runs is told no more. Such an event begins by itself only while the one whose secret it is is there, and
until then it is in nobody's way. A rewind takes back what came out.

Until then the engine writes below that section, for whoever plays them, that they keep it
to themselves and tell what the others believe already. When it begins, the narrator's
closing words ask for somebody or something from outside that says it aloud, and below the
section stands who knows it now: whoever heard the message that told it, or until then the
one with which it began, and was still there for the next one. Whoever has it keeps it until
the narrator has told it, and right after a no or a stop the narrator does too. Without a narrator only the character is told.

"Surprise me" lets an AI make up three such events. It is one request for each press, to the
model that answers beside the story, because it reads the whole story with its secrets. The
answer is three lines, each a title and one sentence, read by fixed rules and saved covered.
Of what waits only the surprises go along, so that none comes twice: nothing that the person
wished for, and no secret. It says how tame a story for
every reader is, and nothing about any other level.

Once an event that came some time is over, one request asks the model that remembers what is
**different for good** (`story/stays.rs`, wording in `stays.txt`). It reads only the messages
from where the event began to where it ended. Nothing changes by itself: each answer becomes a
version of this story alone that waits under "Worth a look", with one line in a section "What
has changed". A yes adds that section to the piece as it is at that moment (`take_what_stays`).
An answer counts only with words quoted from those messages, if it lasts, and
if it is not about a persona. At most three lines, never the same twice, also not after a no. It asks
by itself with a model over the internet, and with one at home only by hand, until the user
touches the switch (`MemoryUse.asks_after`, absent before that): of 12 changes in made-up
scenes a small model found 8, and two larger ones 10 and 11.
Beside the narrator only the one whom it is about reads the line, and only if they heard every
message from beginning to end. It says who was there. The event's own text is not sent, because it
can be for the narrator only. Nothing is asked if the user said no or stop in it, while the
group is at several places, or with "Remember by itself" switched off. The same can be asked by
hand at the event.

When a story is sent to somebody or published, an event of this story alone that has not
begun stays behind, and so does the section that it would bring out (`withoutWaiting`). The
screen says how many, without a name. One in a lorebook goes along, also a covered one,
and so does all that has begun.

While it runs, its text goes to the narrator, or its line or name if nobody wrote
one. If there is no narrator, whoever speaks gets the sections that they may read. Text for the narrator only then goes to
nobody, here and everywhere else, and the screen warns about it. If all of its text is one
line of up to 200 letters, such as "my sister turns up", the narrator's closing words say
once that it happens now and that everybody has to notice it. In the background alone small
models passed over such a line. Right after the user has said no or stop, only the words
for that go out, and the line waits for the narrator's next passage. An outcome is
remembered as a fact, and can start another event. There is no scripting
language, so a shared scene cannot run code.

What has started, ended or been rolled by chance is stored with the message
where it happened. Rewinding and branching therefore undo it, as they do
memories.

### Time and place

A roleplay keeps track of where and when the story is, because models lose the
thread without it. This **stamp** is two short texts, such as "Day 3, evening"
and "The bakery". It has three settings: shown above each message, kept in the
background, or off. Shown is the default **[default]**.

- The prompt states the current stamp and asks the model to begin its reply with
  the new one, on a line of a fixed form. The engine takes that line out of the
  reply, also while it streams, so it never shows as story text. This needs no
  extra AI request. If the line is missing or malformed, the last stamp stays.
- Models copy the time they were given: one stayed at "quarter past six" for 48
  messages. So once it has been the same for eight messages, the prompt asks for the
  later time it must be by now, in every reply until it goes on.
- The stamp is stored with the message, so rewinding and branching undo it. The
  user can correct it by hand on any message. A correction is never overwritten
  on that message, and later messages follow on from it.
- An opening can state the first one.
- The current stamp counts as recent text for the trigger words of lore, so the
  lore of a place stays while the story is there. For events it counts only on
  the message where it changed. Automatic memory notes the stamp of the messages
  it summarises.
- It is AI text that comes back in every later prompt, so it is untrusted: one
  line each, up to 60 characters for the time and as many as a name for the
  place, no invisible characters, shown as plain text, and placed with the
  story, never with the instructions.
- Everyone on stage is given the story's latest stamp, also someone who has just
  walked in, because they can see where they are. That includes a place the user
  types, and the field says so. Someone off stage is given the stamp of the
  latest message they may read, so they are not told where the others went, and a
  stamp they write themselves is thrown away. The instruction to the model says
  that a stamp must not give away a secret.
- It is inside the encrypted message, and so are the marks described next.

### What passes by itself

A journey, chores, waiting and sleep need not be played out. When the user's message only
does such a thing, the next reply says in half a sentence how it passes and goes on at the
end of it, with a later time and the new place in the stamp.

- **The engine decides when,** without an AI (`turns/passing.rs`). A small model that was
  asked to pass over whatever is dull passed over nothing, and one that was told to do it
  did it in a tender or dangerous scene too.
- **Whoever wants to talk or do something there stays.** Nothing passes if the message says
  something aloud, asks, turns to somebody, or is on its guard, nor if the last messages
  tell of something tender or dangerous. Over chores and while waiting, whoever has just
  said something gets one more turn first.
- **When in doubt it stays.** A stretch that is missed costs one more message. The words it
  goes by are English, so in other languages nothing passes by itself.
- Never while other people play too, in "Let them talk", with a nudge such as "slow down",
  or where the user has main instructions of their own.

### The Ledger

The owner asked for it on 2026-12-22. Everyone in the cast and the persona has a
**page** with what is true of them right now, in lines of a name and a value:
what they are doing, clothing piece by piece with its state, a feeling, and
whatever else matters, such as a wound.

- **Lines appear by themselves.** The AI adds one when something begins to
  matter and ends one that no longer holds. The user can add, correct, lock and
  remove lines, and one they removed does not come back by itself. A page has 12
  lines at most, a name 30 characters and a value 120.
- **Only changes are stored**, with the message where they happened. A page is
  worked out from the branch, so rewinding and branching undo it, and a page as
  Tom knows it comes only from messages at which Tom was present. A feeling is
  always private to the character and the narrator, and any other line can be.
- **Place is shown but not stored in it.** It is the stamp for those on stage,
  and for others the last one from when they were there.
- **How it changes.** The model for background work gets one short request with
  the new messages and the pages of those on stage: when four messages wait, and
  at once when somebody came or left, the place changed or the user opens the
  Ledger. One request holds only messages that the same people were present at.
  After three answers in a row that make no sense, those messages are left alone until
  one is edited, the user asks again or another model does the work. The Ledger says so.
  Which messages these are is kept on the device, as random ids.
  It asks for a **filled-in form** for each person, as things stand now, and the
  engine finds what changed, because small models that are asked what changed
  mostly say nothing. With more than four people it asks only for those who
  spoke or are named. The next reply does not wait for it.
- **A form forgets.** What it leaves out stays, unless these messages name it.
  A thing that only moved to the list of somebody else does not change hands
  without a word about it. What the request did not show, because not everybody
  there knows it, is not compared, or a change could give it away. A locked or
  removed line stays as it is.
- **In the prompt** the pages stand just before the newest message, as the
  speaker knows them, in a tenth of the room that is always kept for them. Those
  who are away are left out unless somebody just spoke of them. What somebody was
  doing is left out once the story has gone on to another place or time, on a clock from
  30 minutes on. The request leaves it out too, because an AI repeats what it is given,
  and the answer ends it unless it is said anew. Clothes, wounds and things carried stay.
- It is AI text that comes back in later prompts, so it is untrusted and cleaned
  as the stamp is. Out-of-character and hidden messages are never in the request,
  and its service is a reader like any other.
- It costs one extra request every few messages, which the setting says. It can be off, or run only on a press.
- Beside memory: the Ledger says what is so now and is overwritten. Memory says
  what happened and stays.

A character has room for a page of their own that they bring into a new story,
with what they wear at its start. It stays with whoever wrote it: shares,
published items and files of a single character leave it out, and the screens say
so.

The user can add numbers such as health, where the AI says "10 less" and the app does
the sum, and outfits with a name, which are put on as a whole.

### Traits and moods

The owner asked for them on 2026-12-25: what somebody is like and how they feel, from
templates that can be changed and added to.

- **A trait** is a name and a sentence that belong to a section (`Section.traits`, at
  most 12). It has the section's reader and goes wherever the section's text goes. The
  prompt gets it as a line below the text, in the sheet. Everything that reads a
  section's text has to read `Section::whole()` (`wholeText` in the browser).
- The ready-made ones (`trait-list.ts`) are copied into the character. "Yours" in the
  box are those of the person's other characters, so nothing else is stored.
- The assistant drafts traits one by one, and moods as a change of the Ledger. It is told the
  ready-made names only if it asks for one that has no sentence, never what "Yours" holds.
  With a mood it offers the story's switch, once. Only a press saves any of it.
- **A mood** is the Ledger's "Feeling", and nothing new is stored. A word alone mostly
  gets lost, so whoever writes that person gets one line right after "write only as":
  how it shows, from `mood.rs`, without the name of the feeling: with it, 7 of 72 replies
  of a small model said the word aloud ("a tired smile"), without it 1. If the user wrote
  words that fit no template, it says them as they are. Nobody else is told, and of those whom one
  voice plays, three at most.
- **A mood wears off** after eight messages of the story. Without that, one who was
  angry once stayed so through six exchanges of small talk. The word stays in the Ledger.
- **It is told at every third reply of theirs**, and never in a tender or dangerous moment
  (`is_close`). Told each time, a model played nothing else. In between, only the Ledger's
  word is there.
- **How the ready-made ones are written:** what somebody does, seen from outside, and a
  choice they make because of it. No template names a thing: "keeps an eye on the door" put
  a door into 11 of 18 replies. None says anything about sentences, words or pauses, and
  none is a small gesture: with "drops sentences halfway", Gemma 4 26B broke off sentences
  in 6 of 6 replies. The same goes for the traits.
- Both have a switch in a story (`SavedRoleplay.traits` and `.moods`). Off, the prompt is
  word for word what it is without them. **Moods start switched off.** The same scenes were
  played with moods, traits and skipping, and with none of them, and read by somebody who
  did not know which was which. With them the talk was preferred in 3 of 12 scenes on
  Gemma 4 E4B and 2 of 7 on Gemma 4 26B, without them in 8 and 5. One feeling played at
  full strength in every reply was what spoiled it most. "Set a mood" is only there while
  they are on. What each switch starts as is in `chat/talk-starts.ts` for the page and in
  `story/scene.rs` for the engine.
- **How much is too much**, measured with one small model only (Gemma 4 E4B, 336
  replies): with one trait it showed in 46% of the replies, with two in 29%, with three in
  18%, with eight in 13%, where 4 to 6% is chance. One sentence did as much as a whole
  paragraph. So the page advises two and says from the third on what they cost.
  Of 48 replies with one of twelve moods, a reader who did not know which it was named
  the right one in 27, with the templates as they were first. One that says what one sees
  ("asks too casually who else was there") worked, and one that says what somebody is
  like inside did not.

### How people talk in a story's world

The owner asked for it on 2026-12-26: example talk for fantasy, the city and so on, that
any model can be given. It is a choice in "Turns and settings" that starts off
(`TalkHere.svelte`), and nobody but the person switches it on.

- **It is an ordinary rule**, called "How people talk here", made with a ready-made text
  (`talk-worlds.ts`): a note, and three samples of ordinary talk. It is a version of the
  story's own without an original (`Story.addHere`), so no lorebook and no other story gets
  it. It can be read, changed and shared like any rule, and the engine knows
  nothing of it. Which world is picked follows from the text alone.
- Off only rests the rule (`usage.enabled`). Words that a person changed are never written
  over: the list then offers only them.
- **Three samples that stay the same**, at the top with the instructions, about 150 tokens.
  Samples picked for each moment gave no clear gain, and a service can't keep a changing
  text in its cache.
- **Samples are questions and answers**, never single lines. The sample lines of the
  ready-made characters were loose one-liners once. A small GLM recited them in 3 of 8
  replies, and no exchange in 8. For the same reason a description says what somebody is
  like and never what they say: with "has walked the pass eleven times and will mention
  it", Gemma 4 E4B said so in 4 of 6 replies about tea and sleep, without it in none of 6.
- **It makes little difference, so it starts off.** The plain wording in `CAST` and the
  exchanges do most of the work. With both, on Gemma 4 E4B and read blind, fantasy and the
  city were preferred in 12 of 24 pairs and nothing in 8. Before that, replies of
  GLM-4.7-Flash got shorter and plainer with it (52 words, from 69), those of a larger GLM
  for two of four people.
- **Six more worlds were tried and left out:** a court, a small town, space, crime, a
  hundred years ago, old houses. In 36 pairs the text was preferred 9 times and nothing 14
  times. A new one needs such a round first.

### Bringing a chat in, and taking one out

Both happen in the browser (`web/src/app/files`). Of a chat brought in the server gets
only the locked records. It does see that a story with so many messages came at once.

- **A SillyTavern chat** becomes a story of its own. It does not say who was present, so
  everybody counts as having heard everything.
- **A story as text** holds what one reads on the screen and nothing else: no memory, no
  Ledger, no instructions. Out-of-character and hidden messages go only if ticked, and
  of what is covered it says only that something is there.

### Playing several characters

The owner asked for it on 2026-12-22. A user can bring several personas into one
story. The message box shows who they are playing, and a tap switches. A message
keeps the persona who sent it.

- **The AI never speaks, acts or decides for whoever is being played.** For each
  of the others the user chooses: they stand by, on stage and silent
  **[default]**, an AI plays them until the user takes over, or they leave the
  scene. An AI plays one only when the user chose that.
- A persona who stays while not played is also a member of the cast, under the
  same id: muted stands by, not muted is played by an AI, away has left. A
  persona is a piece, so its sections have readers like any other's.
- A question to one who stands by ends the round like a question to the one being
  played. The screen then offers "Answer as Tom".
- Each knows only what they were present for, with a Ledger page and memories of
  their own.
- **The user can send somebody out of the scene, and bring in whoever is not in it**,
  under "Here". No AI is asked for either. Whoever was sent out does not come back by a
  reply until the user has written on. Whom a person plays only that person takes away.
- **What others are told of them**, and of everyone on stage who is not the
  speaker: always the name, the one line and the first open section, up to 150
  tokens **[default]**. Their other open sections share up to 300 tokens
  **[default]** for each person. If they do not fit, those closest to the last
  messages are sent, found by comparing words.

### The group splits up

Some of the group can go somewhere else, with one persona or player or more, while the
story goes on in both places. There is still one chain of messages. People who are
together are a **group**, and who was present at a message says which one heard it.

- **One function gives the story as one group sees it** (`as_group`, `story/apart.rs`),
  and every AI that speaks, chooses or paints takes its result. Memory reads each place
  by itself, and no lore is brought up to date before everybody has met. So nobody tells
  one group what only the other knows. Once they meet, everything is there again.
- **Going** takes everybody along unless somebody is taken off. Another player who was
  taken along can press "Stay here" until something is written at the new place.
- Two groups at the same place become one. Each still knows only what they heard.
- The AI plays one group after the other, which costs more. The first split says so,
  and the story has a switch against it.
- What only the others heard is covered on the screen. That is for suspense and is no
  lock.

### Limits and secret wishes

A persona has a page, "Likes and limits", with two halves that never mix
(`story/wishes.rs`).

- **Limits** are what must not happen, and what the player would rather not have. Every
  AI that writes for the story is told them openly, in every request. The page says that
  this is a strong instruction and no guarantee.
- **A secret wish** has hints from faint to plain. An AI that writes gets one hint, for
  one reply, without a reason, and never the wish itself. The player writes the hints,
  or lets an AI draft them, and that one reads the wish once. While a dull stretch is
  passed over, a hint waits for the next reply.
- **The scene director**, if the story has one, is asked whether the moment is calm,
  without the hint, and later what became of a hint. For that it reads the hint that was
  given, never the wish (`story/wondering.rs`).
- What became of a hint is stored with the message, so going back undoes it. A wish that
  the story turns away twice is dropped there.
- Neither ever leaves in a share, a published item, an exported character or a story
  saved as text. In a story with several people no wish has any effect, and the limits
  of a guest do not travel: the page says to tell the host.
- The server does not learn that somebody has any. They are part of the persona's
  record.

### What the user wants at a level

"SFW, NSFW and Edge" in the settings holds a text of the user's own for each level, for all
their stories of it (`web/src/app/levels/`). It is one encrypted `settings` record,
`about: "levels"`, with the same id on every device, and nothing of it is in a story, a
share or a published item. Each text has at most 2,000 letters **[default]**.

- **One place picks the text**, `level_note` in `story/scene.rs`: that of the story's level,
  and that of SFW as soon as somebody is under 18, whatever the level. Without a level and
  without anybody under 18, none.
- **Never the last word.** Where nothing may invite a sexual scene it stands in front of our
  sentence about the level, elsewhere behind it. The rule about adults comes after it.
- **Never where others play or have played**, nor to the AI beside the story. The page also
  leaves it out as soon as a story is open to others.
- It goes only with the requests that write in the story, to services that the user has
  allowed for it. One that does not open counts as empty.

### When it gets close

The menus "NSFW" and "Edge" hold what the user wants in close moments between adults:
who may begin, how fast it goes, a word of their own that ends it, fields and themes in
their own words (`close.rs` in `inn-protocol`, `web/src/app/close/`).

- **Three places.** Both menus are one encrypted `settings` record, `about: "close"`. It is
  not part of the one for the levels, because an older page would drop what it does not
  know there. What differs in one story is `SavedRoleplay.close`. A message says with
  `first_move` that whoever wrote it was allowed to begin in it. The last two are only
  written where something is set, so other stories still open in older versions.
- **It never leaves.** Not in a share, a published item, a scene made of a story, or a story
  with others. `share.rs` and `together.rs` name both fields and drop them.
- **Nothing chosen means what stands above it**: the story, then the menu of its level, for
  Edge then NSFW, then what the app does by itself.
- **Only the person says who may begin.** Somebody who is taken out of a story loses that,
  and of two devices or two people who are made one, the "no" counts.
- **A record that does not open** is never taken for an empty one or written over. The word
  of the user's own is then not known, and the pages and the story say so.
- **What is sent** is decided in `story/close.rs` of the engine, by code alone: nothing unless
  everybody is stated to be an adult, whom the user plays too, and nobody else plays or has
  played. Each voice gets only the lines that are for it, four at most, and those that are
  not for every time take turns by the number of its replies. A theme when it is its turn,
  else who leads, how it is told and the pace, changes the one sentence of the cue for a
  close scene that says how far to go; what it says about a no stays. A first move comes once after
  some quiet messages, alone, and not after a no since the two were last close. All of it is
  read from the messages, so a reload, a rewind and another version change nothing.
- **The word of the user's own** is looked for in their newest message, in `talk.rs`. It
  counts like a clear stop in every story of theirs, at any level and age, and no AI is told
  what it is for.
- **No other request holds any of it**: not the scene director, the Scribe, the Ledger, a
  picture or a file. A line that an AI copies into its reply is taken out (`copied.rs`).
- **The pages** are "NSFW" and "Edge" in the settings and "When it gets close" in a story.
  What the user wants in every story of these levels stands there too, and is still part of
  the record of the levels. A theme of "Ask me first" waits on "Worth a look", and which one
  that is stays in memory until the page is closed (`asks.svelte.ts`).
- **A choice is only offered if it was seen to change replies.** What did nothing in the
  tests is not on the pages.

### What the user enjoys

"Your taste" in the settings is a list of what the user enjoys in stories and what they
are tired of, whoever they play (`story/taste.rs`, `web/src/app/taste/`). It is one
encrypted `settings` record, `about: "taste"`, and nothing of it is in a story, a share or
a published item. A line is the code of one of ours or the user's own words.

- **No voice is told that somebody enjoys something.** Small models did nothing with that.
  Instead the narrator beside a cast is asked for one concrete small thing, for one reply,
  8 to 14 messages after the last one **[default]**. Which reply it is follows from the
  seed and the branch, so nothing is stored, and another version of a reply is asked for
  the same.
- **It gives way** to a hint, a nudge, an event that waits, the user's own closing words
  and, with a scene director, to any moment that is not calm. By the words of the last
  messages, none comes in a tender or dangerous moment, nor in a reply that passes over a
  dull stretch. The director is asked only
  whether it is calm. "Long descriptions" shorten the narrator's replies instead, where
  nobody chose a length.
- **The app can notice something** after every twentieth message of the user's own
  **[default]**. The model that works beside the story, if it may read it, sees the last
  twelve moments and picks from our fixed list. One such line waits for a yes and does
  nothing before it.
- **One soft dot tells of what waits**, and nothing else in a story does. In a story it is
  on "Turns and settings", elsewhere on "Settings", and it leads to "Worth a look"
  (`web/src/app/worth/`). That page holds this line and, for a story, what the Scribe asks.
  The dot is for what came since the page was last open. The device keeps only that time,
  one for all stories. So whoever has looked at one story's page gets no dot for what
  already waited in another, only the link in its settings (known limit).
- In a story with others the page holds nothing of the taste. A question of the Scribe's
  that would spoil something is covered until the user wants to see it.
- **From the first hint of a secret wish on**, nothing of that branch is looked at. A line
  that shares a word with a wish is dropped without a sign.
- **Each AI service needs a yes** before it gets a line. What was noticed in a story that
  only services on the user's own computer have read goes only to those, until the user
  changes that line. A backup brings back no yes that was taken off since.
- Nothing is used or noticed in a story that others play in, are invited to or have
  played in, nor with anybody under 18 in it. Each story has a switch against it.

### Words the user is tired of

Models have habits, such as opening with "For you?". The user presses such words under a
reply, "Not again", and from then on the browser cuts them where somebody opens with them.
No AI is told of it, so it costs no tokens and works with any model.

- **The list is one encrypted `settings` record**, `about: "not_again"`
  (`web/src/app/tired/`): up to 30 entries of two to eight words. An entry that breaks the
  rules is left out when it is read, and the others count. It is in no prompt, no share and
  no published item.
- **Only the engine decides what can be cut**, in `ReplyReader`. The same rule gives the
  openings that the page offers, so it never offers what would not be cut. It counts for
  what an AI's characters say aloud, never for narration, for what a person wrote or for a
  suggestion for the user's own turn. Without a list a reply stays the same, letter for letter.
- **Words that stand alone go only if the same character speaks on:** "For you?" He sits.
  "Ten." Up to 160 letters are held back until that is clear, for 3 seconds at most. The page
  counts them (`HELD_MS`), because the engine has no clock. After that the words stay. So
  where a stream is split makes no difference to what is cut, except when it is this slow.
  They stay as well where the text around them hangs on them ("For you?" he asks), and in
  the narrator's replies, where somebody else may speak next.
- **Words that usually refuse are never cut**, such as "no", "stop" or "leave me", whatever
  the list says: what follows could then mean the opposite. It goes by a list of words, mostly
  English, so it can miss a refusal in other words **(known limit)**.
- **The cut words are not stored.** The sheet of a reply shows them until the page is
  loaded again or the vault locks. Of a reply that the user cut short it shows none, because
  some may belong to words that they have not seen.
- In a story with others the host's list counts, because their AI answers. The others see
  neither the list nor that something was cut.

### Out of character

The user can step outside the story to talk to the AI, for example to ask for a
slower pace. The message box has a switch for it, and a message that begins with
`OOC:` or stands wholly in `((double brackets))` counts too.

- Such a message, and the reply to it, are stored as **out of character**. The
  screen sets them apart and can hide them.
- **Its own voice answers**, which is nobody in the story: not a character and
  not the narrator. The screen calls it "AI, out of character", without a
  portrait. It never takes a turn and cannot be chosen to speak next. It has a
  model of its own in the settings, which starts as the narrator's, or as the
  roleplay's where there is no narrator. The user can also ask for no reply.
- It is sent the whole story and every section an AI may read, as the narrator
  is, and all other out-of-character messages. Hidden messages are left out, as
  for everyone. Its service is a reader like any other: if it was never allowed
  to read this roleplay, the app asks once.
- **Who else reads it.** With a narrator, by default only the narrator, so that
  what the user asks for has an effect and a plan for a twist stays from the
  characters. Without one, by default everyone who plays, because otherwise
  nothing would change. The user can choose everyone, one voice, or nobody else.
  The message box shows who will read it. It always names this voice too, and
  "everyone" stands out. A reply follows the same default with
  a narrator. Without one nobody else reads it, because it may hold a secret,
  until the user opens it to others.
- Every request that carries messages is built by one function that applies
  these readers: replies, this voice's own answers, memory, looking up old messages, "when it fits",
  "reached", the small director AI, descriptions of pictures and the assistant.
- Models that may read it get it marked as the user speaking, not as story. A
  reply is marked as the AI's own. The user can keep a message as a standing
  instruction, which stays after the message has scrolled out of the prompt and
  goes when the message is deleted.
- **Only what the user writes in the message box counts.** That is decided when
  it is sent, and stored with the message. Brackets in a card, a library text or
  an AI reply are ordinary text, and the prompt says so.
- It is not part of the story. It is never remembered as a fact, never moves the
  stamp, never sets off trigger words or events, and does not count as a turn.
- Double brackets inside an ordinary message of the user's stay in it. The
  prompt tells the models what they mean, and automatic memory leaves them out.
- Hiding these messages on the screen does not stop them being sent, and the
  screen says so.
- The answer ends with `[Next: name]`: who is best suited to go on with the story after the
  talk. That voice is the only one that has read all of it. It is not asked where one voice
  plays everybody. With `Roleplay::agree` it also writes up to three lines of what was agreed,
  `[Agreed: ...]`. They reach the page apart from the answer (`ReplyEnd.agreed`), are to be
  shown to the user first, and no other voice reads them before the user goes on with them.
- The narrator hears those lines, unless the user picks somebody else. Where every line names
  the character who goes on, and nobody else but the user's persona, that character is picked
  at the start, or they would do the opposite of what was agreed. A line that says what
  somebody doesn't know stays with the narrator. The page shows who hears it before it goes.

### Scenes

A **scene** is a ready-made starting point: cast, lorebooks, rules, events,
narrator, one or more openings to choose from, and a page that presents it. Only
the user's own choices are private to a roleplay started from it. The page is
made of headings, text, dividers and the scene's own pictures, with accent
colours from a fixed set. It is never HTML.

### What is different in one story

Every story is a session of its own (owner, 2026-12-22). A change there leaves the
original and every other story as they were.

- **Stored** is only what changed, in records of the kind `own` below their story.
  One holds a whole character, persona or piece of lore as it is here, or names
  another piece that this one turned out to be (`same_as`), or a short form of one
  text for the AI. Messages, cast, links, the Ledger and maps go on naming the id
  of the piece.
- **What holds** is the version with the latest message on the branch on screen,
  and otherwise the original. So rewinding or another answer takes a change back.
  What an AI brought up to date also stops holding when a message it was read from
  is edited, hidden or deleted.
- **One function works it out:** `pieces_here` in `inn-engine` (`story/own.rs`). In
  the browser everybody goes through `storyHere` in `web/src/app/chat/sources.ts`.
  Nobody else reads these records or takes the originals of a story directly.
- **A version that does not open** takes its piece out of the story, with a notice.
  The original does not stand in, because what changed may be a secret. If this
  device never knew which piece it is about, no AI is asked in that story until
  the person has said to go on without it. It is never shared or published so.
- **A reply that is written again** and what is told beside it (the Ledger, the
  memory) take every name and piece from that moment, not from the newest one.
  What the user put right by hand in the Ledger, the time or the place while the reply was
  the newest one holds in the new version too, and is told to it. Left out is what only
  marks or ends something that the old reply brought up.
- **When the story has moved past some lore,** the memory's own sentence is added below
  it: "Since then: ...". No AI writes that text. The line counts only while its memory is
  there and everybody in the story knows it, or else it is left out for every AI, page
  and share. Only the small model that was measured may add it by itself. With any other
  it waits for a yes, and that yes tells everybody the memory.
- **What an AI did** stays in a list, with what stood there before. Each version is
  `holds`, `waits` (a suggestion without an answer) or `undone`, and only the first
  counts. A person's change stands above an AI's as a version of its own.
- **Leaving the story:** what is shared or published is the version of the story.
  The youngest age below 18 counts, of the originals and versions of everybody who
  is the same here. Short forms stay.
- **Playing with others:** the others get everybody as they are in the story, from
  `asGiven` in `web/src/app/together/host.ts`. While a change does not open, they
  get nothing new until the host has said to go on without it. Two who turned out
  to be the same are one for them, and out of sight if either of them is.
- **Deleting an original** gives every story that uses it a copy first, with its
  picture (`web/src/app/characters/removing.ts`). It needs a connection.
- **Limits and secret wishes of a persona** stand only on the original, so they are
  the same in every story and a change to them is no change of the original. A
  version is saved without any. Only the copy of a persona that is deleted keeps
  the limits, because they are there for the player's sake, and never the wishes.
- **Limits** are in `OWN_LIMITS`. An AI's oldest version goes first, never what a
  person wrote and never one that holds at some end of the story.

### The map of a story

The owner asked for it on 2026-12-22. It shows the places of a story as far as
the user's persona knows them. A story has as many maps as it needs: the inside
of a place is a map of its own, with rooms and floors.

- **Places** are the pieces of the kind "place" and the names in the stamps of
  the story. A name that belongs to no piece is a loose place. It becomes a
  piece only when the user says so.
- **Stored** are the maps in records of the kind `map` below their story: only
  what somebody chose or drew. Where everything else lies is worked out from
  the story's seed each time (`inn-engine`, `map/`), so a map needs no AI, no
  wait, and looks the same on every device.
- **A house is laid out by itself** once the story names a room of it, as in "The
  Lantern, kitchen", or goes straight from one room to the next (`map/rooms.rs`). Its
  rooms lie wall to wall on a map of their own (`map/house.rs`), in the order in which
  the persona came to know them, and none moves for a new one. That map is stored only
  when the user changes it, and then under a new, random id. It decides nothing of who is where or who hears whom, and in
  doubt a place stays a plain one. A room that somebody put or drew outside of its house
  stays there.
- **A building can have wings, and they have rooms**: each has a map of its own, up to five
  deep. A place moves from one map to another in one step (`map/steps/carry.rs`) and takes
  along its walls, what stands in it, its own maps and whoever lives there. At the edge of a
  map "Make room" draws everything on it a little closer together, so the numbers that are
  stored stay as they are.
- **Who knows a place** comes from the messages, so rewinding undoes it. Only the
  places that the user thought of themselves have a list of their own on the
  first map (`thought_of`), because no message names them.
- **Changes** are steps, such as "put a room beside this one". Hands and the
  assistant use the same steps, and they are checked in one place. A step can
  name only what its user can see. All steps of one change are one Undo.
- **Never a secret, and never a hint of one.** What the persona does not know is
  left out before anything is drawn, and leaves no gap. That goes for rooms and
  things that belong to such a place too. "Show hidden places" is the user's own
  choice, and is off again when they leave the page.
- **What a brush laid** is stored thing by thing (`sown`), not as a stroke to be
  worked out again, so nobody's wood moves with a new version. The brush keeps
  away from other things that show, but not from places, ways and rooms: the
  drawing leaves out what lies under one of those once it shows. So a gap never
  tells of a hidden hut.
- **Signs** that the user puts on a map are for themselves. No AI is told.
- **Things of one's own** are kept with the first map and can stand on all of them:
  one of the app's in other colours, up to 24 solid shapes, an outline that a finger
  drew, or a small picture, which belongs to the first map's record. A picture that
  no map shows any more is deleted when the page closes, because until then Undo can
  bring it back. One from another story is copied, with a new id and a picture of its
  own, and nothing joins the two afterwards.
- **On the screen** the map draws itself from words: a theme, forms and colours
  (`web/src/ui`). The page is `web/src/app/map`. Everything can be done from a
  list as well, without pointing at a drawing.
- **The assistant is told where the story plays** together with the map: the sections
  of the story that every AI in it reads, up to 1,500 letters. So an inn gets rooms and
  not a wood. It also gets what is written for everyone about the places in sight and the
  ones that the person names, up to 700 letters each and 3,000 in all, and hears which
  parts of the map are free. A hidden place counts there as if it did not exist.
- **What an AI writes for a map** can be about several maps: a room without a house is one of
  the only building in sight, and a wing belongs to the building that was named before it
  (`map/wording/shelf.rs`). A plan leaves what somebody moved elsewhere where it is.
- **A scene has maps of its own**, in the same records, below the scene. Its page shows
  them as a story that begins from it would (`map/scene.svelte.ts`): its places, what its
  openings say, and nobody walking about. What is marked as a spoiler shows only once an
  opening names it. A story that begins takes a copy, with ids and pictures of its own and
  the seed that comes from the scene's id, so everything lies where it lay and neither
  changes with the other (`map/from-scene.ts`). If something of it cannot be copied, the
  story begins all the same and says so. A published scene brings its map only if the
  person ticks it (section 13).
- **A map can be drafted while its page is closed**, for a scene, one that nobody has saved
  yet, or a story (`map/off-page.svelte.ts`). It is the same draft as on the page, holds no
  more than the persona knows, and saves nothing before the person presses "Keep". What
  changed elsewhere meanwhile stays, because a draft is a list of steps.
- Where people are, and how they walk from place to place, comes from the
  messages, so rewinding undoes it. Only the usual place of somebody, where they go
  after a while with nothing else to do, is stored. The engine's `story_map` is
  the one place that decides what a persona knows of the others.
- **Three looks** come from the same map: flat, painted with a picture under it, and in
  three dimensions, plain or with more detail. A picture service hears only what the
  assistant would be told of the map.
- **A map can go to another story of one's own, or to the library** (section 13). Both
  begin from the same readable copy, for which the user picks every place (`map/public.rs`).

### Several people in one story

One person, the host, opens a story of theirs to up to five others. Each of them
joins by a link that works once and plays a persona of their own.

- **Two sets of records.** The host plays from their own records, as in any other
  story. `HostStore` copies to the shared story what may leave, built from a list
  of fields and never by taking fields away, under new ids. Private sections,
  memories, instructions, models and scenes that nobody else was in stay with the
  host. A player's browser makes a story out of what it can open (`PlayerStore`),
  so both use the same playing screen.
- **Keys.** The shared story is a small vault of its own. Each player keeps its
  key and a signing key, made for this story only, in a record of their own. The
  server never gets either, not even the public halves. Whatever only one player
  may read, such as a secret line of the Ledger, is locked for that player and the
  host. `vault-format.md` has the formats, and what they do not protect against.
- **Joining.** Both screens show the same short code, and the host lets nobody in
  before they have compared it. Somebody new reads from then on, unless the host
  picks "from the beginning".
- **Leaving.** The server cuts off whoever leaves or is taken out at once. Before
  anything new is written the host's browser makes a new key and signs how the old
  one ended. They may have kept what they read before.
- **Order.** Every message is signed by its author and names the one before it, so
  the server can leave nothing out without everybody seeing "Something is missing
  here".
- **Whose AI.** The host's browser asks the host's AI for everything. A service
  may read the story only once everybody in it has said yes to it. While the host
  is away the others can write, and the characters wait.
- **A player's message is a text, a persona, out of character or not, and a
  picture.** Who was there, the time and place and the Ledger come from the host's
  browser. What players write never counts as an instruction to an AI.
- **Covered.** What happened without one's persona is covered until one opens it.
  That is for suspense and is no lock, because everybody has the key.
- **The map.** The host's browser works out what goes: only places that somebody's
  persona has heard of, of a hidden one the name alone, and never the host's own
  signs, notes or pictures under a map, or where somebody usually is. What a player
  writes opens no hidden place. The host, a
  character or the narrator has to have written there. Each
  player's browser then shows what their own persona knows, by the same
  `story_map` as in any other story. Where everybody is goes along only while the
  host has "Show everyone" on. Whoever comes in "from here on" gets no place that
  only earlier messages tell of: under a key goes what follows from the messages
  under it, and the others get the rest alone. Only the host changes the map.
- **Reports.** A player can hand single messages to the admin, each with a key
  that opens only this one. Browsers and the server read a message with the same
  function, `read_message`, so nothing can show that a report would not.
- **A new lock** ends the person's shared stories and takes them out of those of
  others, because whoever had the old key could write there as them.

An admin sees that a shared story exists, who is in it, its size and its times.

### Models and settings

The model for a turn is the first one set of: this character in this roleplay,
its group, the roleplay, the character's own default, the user's default. If it
is not available, the next is used and the screen says so. The narrator has its
own place in that order, like a character, and so has the voice that answers out
of character.

Settings follow the same order, one setting at a time, and then the user's
settings for that model. They are temperature, top P, top K, min P, repetition,
frequency and presence penalties, reply length, how much of the chat to send,
reasoning effort and stop words. Each is one row in a table: its range, which AI
formats accept it, and a plain explanation. Screens are drawn from that table,
so a new setting is a new row. A setting the chosen model refuses is shown as
unused and is not sent. Settings can be saved together as a preset.

Writing style (reply length, point of view, tense, balance of speech and
narration) is wording in the prompt, so it works with every model.

**Reply length** follows the moment **[default]**. The prompt says that a line
or a gesture can be a whole reply, that most are one to three short paragraphs,
that longer is for something important, and not to copy the length of earlier
replies out of habit. Only the cue for the `[Next: ...]` line comes after it,
because models imitate what came before.

- A character can lean towards few words or many. That is part of its voice, and
  something else than talkativeness, which is how often it speaks. The prompt says
  it as a number of sentences, because small models missed "uses few words".
- The user can set a fixed length instead, short, medium or long, for the
  roleplay, one character in it or the narrator. The closest setting wins and
  replaces the lean. What a card or the user's own instructions say about
  length stays.
- On a reply, "Shorter" and "Longer" write it again as another version.
- The limit on tokens is only a safety stop: 1,500 **[default]**, or a quarter
  of the model's context if that is less. A model that thinks by itself gets up to
  4,000 tokens more **[default]**, or 8,000 when it is set to think a lot, because
  services count both together. A limit that the user sets holds for both. A reply
  that reaches it stays, and the screen offers to finish it.

### Thinking before a reply

A story can have "Think before each reply" switched on. It is off at first, and in
every story that was shared or received, because it costs whoever plays.

- A model that thinks by itself goes on in its own way. We know of one by what its
  maker says, or once it has sent thoughts apart from a reply. The switch says so if
  it writes for everybody in the story.
- One that thinks unless it is told not to, as DeepSeek's and Qwen 4 do, is told not to while the
  switch is off, unless the user has set how long it thinks. That is known only for
  RedPill, OpenRouter and DeepSeek's own service.
- DeepSeek V4 and GLM 5.3 at RedPill and OpenRouter think a little ("low",
  `low_for_replies`) before a character's reply, or a narrator's who writes them all.
  Without a thought, what they were told long ago was in the request and not in the
  answer. What the user has set counts more.
- Thoughts use up what an answer may cost. So work in the background asks for few or
  none, and gives up to 4,000 tokens more to a model that thinks all the same, which
  it knows from the maker or once it has seen thoughts.
- Every other model is asked, as the last note of all, for two to four short
  sentences between `<think>` and `</think>` in front of the reply: what a character
  feels, wants, hides and will do. A narrator beside a cast plans only what is
  around them. In eight scenes with a small free model this took a reply from 89 to
  141 tokens on average. The same model left to think its own way wrote 690 to 820,
  mostly about the form of its answer.
- **Thoughts can hold secrets.** Those that a model marks, or that a service sends
  apart, go to nobody: not on the screen, into what is stored, into another prompt, an
  error or a log. They are taken out before anything else in the reply is read. If the
  mark behind them is missing, nothing after the first one is shown, and the model is
  asked once more without the note. If only the mark behind them comes, all before it is
  taken back. If a model that was asked to think begins with a mark that isn't ours,
  such as "<Sam's words are", and closes it behind whole sentences at the end of a
  line, what follows is the reply. If that can't be told, nothing is shown, and it is
  asked once more without the note. Marks that shape words, such as
  `<i>`, are left alone. Thoughts without any mark can't be told from a reply.
- **Work in the background.** For forms (who speaks next, the Ledger) a model that can
  skip thinking is told to. For the rest it is asked to think little, where its service
  offers that. One that thinks all the same gets up to 4,000 tokens for it beside the
  answer, as far as its context allows.

The user can open **what will be sent** for any turn: every part, where it came
from, its size, and what was left out and why.

### Untrusted text

Imported cards, lorebooks, library items and AI replies are untrusted:

- They are shown as text with limited formatting, never as HTML. Remote pictures
  are never loaded. Links are shown as plain text with a copy button, because a
  link can carry private words out in its address.
- Any model, service, address or setting in them is ignored. Events that wait for
  a described point stay off until the user turns them on, because they cost
  extra AI requests. Numbers in them have upper limits. Only
  the user decides where text goes and what is spent.
- Regular expressions run on an engine that cannot hang.

**Where a roleplay's text may go.** Each roleplay remembers which AI services
have been allowed to read it: the ones chosen for its characters and narrator,
and any the user approved. The assistant, automatic memory and "when it fits"
must check this before sending its text anywhere else, and ask once per
roleplay. This is enforced in the code that sends requests, not left to the
model. A service whose address changes counts as a new one, and so does any
fallback. The screens say that every character's AI reads the scenario, the
author's note, the user's own instructions, and what is open about the personas
on stage.

### Large casts

A roleplay may hold 100 or more characters, and a library many more.

- A cast has everyone in it, and a **stage** of those present in the scene,
  usually two to six. Only characters on stage take turns. Someone who is named,
  or whose lore is triggered, can be brought on. The user can always do it by
  hand.
- A scene can hold an author's note. A story takes it over when it begins there, and
  has its own from then on. It tells an AI what to do, so it never goes into a published,
  shared or exported copy, and none is taken from outside.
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

Memory runs in the browser while the app is open. It uses the roleplay's own
model unless the user picks another for background work, and the screen says
which one.

- Every 30 messages by default, or when the conversation outgrows the budget,
  the engine writes a request asking for a scene summary and for changes to
  known facts about people, relationships, places, items and events.
- A change updates the fact it is about, so the same thing is not remembered
  twice. A change that names one fact and talks about another becomes a new
  memory. Facts say when in the story they are from, and the prompt says that
  the later one holds.
- **An answer that leaves out many of the messages is refused** and asked for
  again. On the last try what it did cover counts, and the messages after that are
  read with the next round. Until then nothing that names them is kept. If the AI
  keeps refusing, or leaves out the beginning, the rest is marked as not read.
  A note that is nothing but a service's refusal is no note, also inside the right
  form. The whole note has to be one, so a character who is sorry stays. Memory goes on with what comes after only if the round
  before was understood. Otherwise it waits with that model until a whole round of
  messages is new, and then asks once, because every request is paid for. The Scribe
  reads what is marked once more by itself, one request for each model that the user
  picks for it, two at most after a round and never ahead of a reply. The
  record says who has tried, as a short number that does not name the model. What is out
  of date because an older message changed waits for the button "Have the Scribe look it
  over": what somebody deleted or undid there can come back with a new reading.
  If a model belongs to a service that was never allowed to read this roleplay, the app
  asks once, as always.
  The word search below still finds it.
- **Old summaries are condensed** when they no longer fit. A character who does
  not know all the parts gets a condensed one of the parts they do know, once
  they need it, so nobody loses the early story in a long chat. That request
  holds only the parts they know.
- **A message can be marked as worth remembering**, by the user with one press,
  or by the small director AI if it is on (section 11). It picks one of a few
  reasons, such as "a promise", "a secret came out" or "someone was hurt", or
  none. A mark is a hint in the next request, which still gets every message,
  because a small model misses things. A mark can also bring the next request
  forward, at most once in 10 messages, and "the scene has come to rest" is a
  good place to end one. Marks say nothing about who knows something and are
  never memories themselves. They belong to one version of a message on one
  branch, so an edit or a rewind removes them, and they are stored encrypted
  with it.
- Each memory records the messages it came from. Only memories whose source is
  on the current branch are used, so rewinding, regenerating and branching never
  leave false memories behind.
- Each memory records who knows it. Beside a cast, a character is only told what
  they witnessed or learned. The AI is only shown the memories that everyone
  present in those messages already knows, so it cannot pass a secret on by
  updating it. When a secret comes out in the story, that is a new memory, known
  to those present at all of the messages it came from. If the AI names nobody, as
  with something done unseen, only whoever wrote those messages knows it. If its text also uses
  words of messages it does not name, whoever missed those does not get it. This
  compares words, so it does not notice what is told in quite other words.
- Hiding a message later, or editing a memory, makes whatever was built from it
  out of date, so it is no longer used. What the user pinned, locked or edited
  stays, and the screen says so and offers to delete it. Undoing a summary also
  drops what was condensed from it, even if that is pinned, unless the user
  wrote the words.
- Users can read, edit, pin, lock and delete memories. Automatic changes never
  touch an edited or locked one, and every automatic change can be undone.
- What goes in a prompt is picked by people and places present, keywords, pins
  and recency. It then stands in the order of the story. Where two memories told to
  the same voice are about the same thing, they begin with "Earlier" and "Later".
  These words count only what this voice is told, so they never hint at more.
- If no summary fits, the newest condensed one gives its first sentences.
- A story can keep more or less in mind: 24,000 or 10,000 tokens for each request in
  place of 16,000, never more than the model reads. Room for a model's thoughts comes
  on top of all three. Only a number that the user set for a model by hand holds them
  too, because it can be the model's true limit. With Less, a request never gets larger
  than such a number, thoughts included. If a service does not say how much a model
  reads, the user's own number for that model counts. Without one, a service on the
  internet is taken to read 32,768 and a program at home 8,192.
- Whoever is asked about something from long ago gets up to 8,000 tokens more of old
  messages and memories for that reply (4,000 with Less), if the model reads 64,000 or
  more and no number was set for it by hand. It goes behind the chat, so what is kept
  of the chat does not change and a service still knows it again.
- Beside the memories, the prompt gets the old messages that fit the moment best,
  word for word. They bring back small details that no summary kept. They are
  found by comparing words, in the browser and without an AI. Three searches
  share the room: what the user's last question is about, what fits the newest
  message, and what fits the user's last one, because another character may have
  spoken since. All searches use only
  messages that this character may read, or a whisper to somebody else would
  choose what they are shown. A character is only shown
  messages they were present for, and nobody is shown hidden or out of character
  ones. A narrator is also told who heard each of them.
- Messages leave the prompt in whole blocks, so a part of it is mostly empty. If
  the user's last message asks something, old messages get that part too, up to a
  quarter of the prompt together. Then more of a whole talk comes back, and
  neither the limit nor what a service has read already changes.
- In stories in English, half of that room goes to messages that are close in
  meaning though their words differ. A small model in the browser finds them, in a
  worker beside the page. A service for it would have to read the whole chat. The
  browser gets the model from this server and from no other site, and only once a
  story no longer fits its prompt. The user can switch it off for each story.
  What it works out from a message is content too, because some of the text can be
  read back from it. So it is never stored or sent. It goes when the story closes
  or the vault locks, and once memory looks at the story again after a message was
  edited, hidden or deleted. Until then it counts for nothing, because it belongs
  to the old text. The server does see that a browser fetches the model. The
  browser only says how close each text is. The engine decides who may read what,
  as with words. If the model is missing or late, words get the whole room.
- Who asks for a whole talk ("that fight we had") means no single line of it.
  The summary of that talk is close in meaning, so its likeness counts for the
  messages it came from, but only for a voice that knows that summary. A third of
  the room, if there is enough, goes to one stretch of the story around the best
  line, without gaps except for what that voice did not hear.
- Deleting a memory does not make a character forget. The message it came from
  can still be found and shown to them word for word. The screen says so and
  offers to hide those messages.
- Deleting one message leaves an empty, hidden one in its place, so that the
  branch and the pinned memories of its round stay whole. Its text, all its
  versions, its name, its stamp and who was present are gone.

The engine writes the request and reads the answer. It never calls a model.

## 13. Public library

Users can publish characters, scenes, lorebooks and maps for others on
the same server to browse and copy. Subscribing to a creator comes later, and
the data is shaped for it now.

**Publishing makes content readable by the server.** Nothing else does, except a
report about something that was shared (below). It is therefore kept apart from
private content in every way:

- Its own tables, picture store, module and routes (`/api/library`). No code
  path leads from a private record to the library except the browser sending a
  readable copy after the user confirms.
- The public copy is its own type in `inn-protocol`, built from a **fixed list
  of allowed fields**. The server refuses unknown fields. Chats, memories,
  personas, sections marked for no AI, unknown fields, and model and service
  settings are not on the list. Sections for the narrator only are published,
  and marked as spoilers.
- The confirmation screen is drawn from the exact data about to be sent, with
  every field open. An update shows what changed. An attached lorebook is off
  until chosen. The browser looks for the user's email, persona names and
  passages from their own chats, and points them out.
- Pictures are redrawn in the browser so that only pixels remain. The server
  accepts only PNG, JPEG and WebP within set dimensions, and refuses files that
  carry any other data. It serves them with a fixed type.
- **Of a map** goes only what the user picked: maps, places, the ways between them and
  their texts. What only the story named begins unpicked, and a hidden place goes as a
  spoiler. Who is where, the user's own signs and a picture under a map never go.
- **A scene brings its map** only if the user turns that on (`PublicScene.map`). Then the
  places that are theirs are picked at first, with the maps inside. What is hidden, or
  only named by an AI, waits for a tick. What is written about a place goes only with the
  lorebook that it stands in, once. A hidden
  place out of a lorebook that stays comes with nothing but its name. Whoever takes the
  scene has the map below their copy, so stories that they begin start with it. An update
  remembers what was picked.
- Creators publish under a pen name. Other users never see the account behind
  it. The admin can.
- The published copy does not carry the id of the private record. The link
  between them is kept in the user's encrypted data.
- Each publish adds a numbered revision with a short note on what changed. A
  copy someone took stays theirs. They choose whether to take an update, and an
  update never changes a roleplay in progress.
- Withdrawing removes the item from the library at once. The screen says that
  copies already taken cannot be recalled and that backups may still hold it.

**The browser downloads the catalogue and searches it there.** The catalogue is
a compact list of names, tags, creators, short descriptions and revision
numbers, fetched as changes since last time. This has three effects:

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

**Levels.** The creator marks each item as SFW, NSFW or Edge. No level is chosen
for them.

- **Edge** is for what most NSFW readers would not want to come across. Such an
  item names at least one theme, in the creator's own words and separate from
  the tags. An NSFW item may name themes too. There is no fixed list. While the
  creator types, the browser suggests labels that others at that level already
  used, so that one theme does not end up with five spellings.
- Everyone starts with SFW. A reader turns on NSFW and Edge separately, and can
  hide single themes. A hidden theme also hides items that have the word as a
  tag.
- What a reader has not turned on is hidden everywhere: in lists, search, tag
  and theme suggestions, creator pages and updates from creators. The browser
  does not fetch its pictures. It says how many items the reader's own choices
  hide.
- A direct way to a hidden item shows its level and themes first, and opens
  after one more press.
- These choices are private data, encrypted like the rest. The browser filters
  the catalogue it already has and never sends them. Opening or copying an item,
  or fetching its picture, does show the server that this reader sees that
  level.
- An item that is marked wrongly can be reported for that. The admin can raise
  the level or add a theme instead of removing the item, and a later revision by
  the creator keeps both. While any age in an item is empty or under 18, it
  cannot be raised to NSFW or Edge, only removed. The admin can also set the
  highest level that the server's library accepts.
- When an item with an open report or a correction leaves the library, the admin
  keeps a line about it for 90 days: account, item id, reasons, corrected level
  and day. It holds no name, text or theme, and goes when the account goes. The
  screen for withdrawing always says that this can happen, but not whether
  someone has reported the item.
- A story of one's own has no such mark, because nobody else sees it. Its settings
  can hold a level that only tells the AI how openly to write. Without one the AI
  goes by how openly the user writes. The level stays in the story and goes into no
  copy. While anybody in the story is said to be under 18, no level invites a sexual
  scene, and the rule about adults is sent with every request as before.

**Rules.** Browsing needs an account on the server **[default]**. Characters in
NSFW and Edge items must have a stated age of 18 or over, and the publishing
screen asks the creator to confirm this for everyone in the item. At every
level, sexual content involving minors is refused and removed. Users can report
an item, and the admin can remove items and stop a creator from publishing.
Everything from the library is untrusted content (section 11).

### Sharing with one person

A user can share a character, a lorebook or a whole story without publishing it.
The other person gets a copy of their own. It needs no level and no themes.

**A link, not a list of people.** The browser packs the copy, encrypts it with a
new random secret and uploads it. The secret is in the link after the `#`, which
browsers do not send to a server, and the user passes the link on in any way
they like. A list of people would show who has an account here, and the server
would have to say which key belongs to whom, so a dishonest one could name its
own. InnKeeper never emails the link, because the server would then see the
secret.

**Opening.**

- The link leads to the start page (`/#share=...`), so that loading it looks
  like any visit. The page takes the secret out of the address bar and keeps it
  in memory only, never in browser storage or a "return to" address. The app can
  also take a pasted link, which then never reaches the browser's history. The
  browser still holds the full link in its record of the page load, so nothing
  may send that anywhere.
- The receiver signs in and presses a button. Only that fetches the copy and
  uses up the link. Loading the page does not. The browser decrypts it and first
  shows only what the sender stated: sexual content or not, and the ages. A
  second press shows the rest. The statement is inside the encrypted copy, so
  the server never learns it.
- The first opening brings the hash of a random token. Only that token can fetch
  the copy again, so a broken download loses nothing.
- The receiver's browser saves the encrypted copy and its secret among the
  receiver's own encrypted records, then says it is done. **The server deletes
  its copy at that moment.** This matters because the full link stays in the
  browser's history whatever the page does, and must be worthless soon after
  use.
- An unopened share ends after 7 days, or when the sender stops it. Whoever has
  the link first can open it. The screen says so, and that the receiver can pass
  on what they got. It never says who a copy is from, because a link does not
  prove it.

**What goes along.**

- A share has its own type: the public story (the same fixed list of fields as
  for publishing) and, apart from it, the messages. Messages are never added to
  the publishing type, or a chat could end up in the library.
- Messages go along only if the user ticks them: the branch on screen, without
  hidden and out-of-character messages, other versions, AI thinking, model names
  or times. The screen points out the persona's name and offers to put
  `{{user}}` in its place.
- The author's note and the user's own instructions stay out unless ticked.
- The map stays out unless ticked. It is the same part as in a published scene (above), with
  the same picks at first. Who is where and who lives where never go. The page says so if the
  map stays behind. Whoever keeps the copy has it below the story and below its scene.
- Every id is new, so two receivers cannot see that they got the same thing.
- The confirmation screen shows all of it before it is sent.

**Adults.** Sexual content involving minors is refused here as everywhere. The
sender says whether the share holds sexual content. If so, everyone in it needs
a stated age of 18 or over, and the sender confirms this also for people who
appear only in the messages. Both browsers check it and nobody else sees the
text. The check catches mistakes. Against someone who lies there are reports.

**Reports.** After an opened share, the server keeps a row for 90 days: the
sender, the hash of the encrypted copy, its size step and the last day. The
receiver can send the encrypted copy and the secret back with a report. The
server accepts them only if the hash matches, so nobody can make something up,
and stopping a share does not destroy the evidence. If the sender has deleted
their account since, the report says so.

- From then on the server can read this one share, and the admin sees it. It is
  kept only with the report and deleted when the report is closed. The secret is
  wrapped in `Private`, and the route is in `privacy.rs`.
- Both screens say this beforehand: the sender's before sharing, the receiver's
  before reporting. The receiver is also told that the sender can probably guess
  who reported, that it works for 90 days, and that backups may keep a copy
  longer.
- The admin's page treats it as hostile: text only, and pictures after a press,
  only PNG, JPEG or WebP within set dimensions. It shows every field.
- What one account may report in a day is limited, together with its reports from
  shared stories. This is counted in memory only. How often somebody is reported
  has no limit, or they could use it up themselves.
- The admin can stop a user from sharing.

**Format.** The link holds one random 32-byte secret for this share only, never
derived from the vault key. HKDF-SHA-256 makes three values from it:

| Label | For |
|---|---|
| `innkeeper/v1/share-find` | Fetching the copy. The server stores only its SHA-256, so the link needs no id |
| `innkeeper/v1/share-check` | Stands at the start of the copy and is compared before decrypting. AES-GCM alone does not tie a copy to one key |
| `innkeeper/v1/share-content` | The AES-256-GCM key |

It has its own format byte. That byte, the check value and `innkeeper/share` are
bound in. Copies are padded to steps, and anything that is not zero padding, any
unknown field and anything after the end is refused. The receiver's and the
admin's page use the same reader. Fixed test examples include one with a wrong
check value.

**What the server knows.** Who made a share, its size step, its last day and
whether it was opened. It does not record who opened it. Whoever runs the server
could still work that out from times and sizes, and the app says so.

What arrives is untrusted (section 11): "when it fits" and watched events are
off, and the app asks again which AI may read it. Unopened shares count towards
the sender's storage, with a limit on their size and number.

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
  or reject. Publishing, spending settings, security settings and unlock
  methods are not among its tools.
- **It deletes nothing.** Only after the user typed that they want something
  deleted is there a tool that names things by their refs, and it shows a card.
  The card is written from the records (what each is, how much stands in it, which
  stories and scenes use it), never by the AI. For a group, such as everything, the
  AI gets the same answer whatever is in it. The card only opens the window where the
  person looks through all of it to the end. Everything starts ticked there, except
  templates that a group swept up, and nothing at all once text by somebody else was
  read. Then one press ticks all of it, except those templates and whatever the
  person asked to keep. An AI that names single things may take the wrong one, so
  whatever has the same name is listed beside it, and neither is ticked unless the
  person's own words speak of several (`withNamesakes` in `desk.ts`). The same goes for
  a scene or story that they did not name. A scene says who is in it, and that
  another one with its name stays. Whoever is deleted leaves the scenes that stay. At the press that deletes, all of it is read again, and
  whatever changed stays. The AI then
  hears which refs are gone.
- **It can adjust one section at a time.** The request names the section, and
  the code applies the answer to that section only. Locked sections are refused.
  The user sees before and after.
- Somebody new is in the open story or scene as soon as they are kept, or in the
  scene that was drafted with them: on stage in a story that has not begun,
  otherwise nearby. The card takes them out again. They join a story by
  themselves only if every AI service that reads it may read all that the
  assistant knew when it wrote them, and nobody else plays there. New lore gets a
  lorebook outside of the story for the same reason.
- **Whoever is drafted in the same answer as a new scene is in that scene**, whether or
  not the AI names them in its cast, unless the person's words say otherwise. So is
  somebody asked for later "for the scene". If the answer has two new scenes, only the
  AI can say which. The AI also guesses refs: a scene under the ref of a character is a
  new scene and never written over them.
- **An answer that only says it drafts something** puts no card on the screen. The app
  asks the AI for the draft once more, and tells the person if none comes.
- **Lore that is drafted with a new scene, or on a scene's page, belongs to that scene.**
  It goes into a lorebook that only this scene uses. If there is none, one is made under
  the scene's name when the first piece is kept, and the scene gets it once both are kept
  (`bringLore` in `drafts.svelte.ts`). Stories that began from the scene stay as they are.
  The person can pick another lorebook, which the scene then does not get. If all of a
  piece is undone, it is deleted, and so is the lorebook that was made for it once that is
  empty.
- **A new scene comes with two events that start by themselves** (`events.ts` beside it).
  The assistant writes them as sections of the scene, and the app takes them out again:
  nothing of an event stays in the scene, which everybody reads. Each becomes an event of
  that scene, read by the narrator only. The app sets the start, not the assistant: the
  first after 12 messages, the second once the one before it is over. One line on the
  scene's card says how many there are, without telling what happens. They are kept with
  the scene, unless the person leaves them out, and are marked as spoilers unless they
  looked, so that the story doesn't name them before their time either. The pages of the story
  and the scene cover the names of such events until the person wants to see them
  (`story/surprises.svelte.ts`), also in lists where one picks what goes with what. The
  assistant can still change them in the conversation in which it wrote them, and after
  “Start over” until the page is closed: only their ids are remembered, and nowhere
  stored. With each such event the assistant hears that it is covered and to say nothing
  about it, and its lists, questions and links call it “A surprise”. After text by others nothing is covered,
  and each has its own button. If an event brings in somebody by name of whom no character
  of the scene reads anything, the assistant is asked once to put that into the Profile of
  whoever knows them. A scene that exists gets events only when the person asks.
- **Somebody new is whole from the first draft**: what they do, what they look like,
  how they are, two or three things from their past, how they talk, an age and example
  lines. If parts are empty, the assistant hears that, at most twice, and fills them
  (`web/src/app/assistant/whole.ts`). The same holds for people whom a new scene names and
  nobody wrote. Small models call them “Person 1” or write one person's text under
  another's ref, so such names only keep a place free, and `meansOther` puts the text on
  the card of whoever it begins with. How long a part is counts for nothing. Traits are
  only offered afterwards. Above each new card stands what the assistant made up, because
  long parts are folded and one press keeps them all.
  An answer that runs out of room keeps every draft that was whole by then, and only
  the rest is asked for again.
- **Each new thing can be read as soon as it is whole**, while the AI writes the next one
  (`comes` in `desk.ts`, `coming` in `talk.svelte.ts`). It is outside of all drafts until
  the answer has ended: no AI hears of it, nothing can be kept, and if the AI refuses the
  answer it is gone. Then the call runs, and the same card takes its place, so that
  nothing moves and what was opened stays open. Changes of what exists, and events, show
  only at the end.
- **A new story is handed over on a page of its own** (`handover.svelte.ts`, with the
  parts of the page in `start/`). It opens by itself, once, when the assistant writes a
  new scene with somebody new in it while no story is open. All that belongs to the scene
  stands on it instead of on cards, and one line in the assistant's window opens it again.
  After text by others there is no such page, and the cards stay. The names on a story's map
  count as such text unless all of the story is the person's own and none of their notes
  says that a copy from the library went into a story (`hasOwnMap` in `things.ts`). Things
  of our ready-made stories count as the person's own there, and nowhere else, as long as they
  still are, word for word, what we ship: their prints stand in `examples/things.json`, and
  the name of their maker alone proves nothing. The same goes for what the assistant is told
  of them in the conversation (`theirs` beside `texts` in `desk.ts`). It only decides whether
  this page comes and whether a card warns of text by others: they stay such text for
  every question and every mark. That holds until “Start over”. What is saved after a map
  has its marks either way.
  - It is only another view of the same drafts, so a lock or a reload loses nothing. What
    the person picks there is kept in the conversation, locked like the rest: the number of
    one of our faces or the word of one of our places (`painted`), and the id of the
    persona they play (`plays`). Only a press writes these, no AI hears of them, and
    anything that is not one of ours is ignored. A picture of their own is only in the
    page's memory until it is kept, and the browser asks before a reload.
  - The notes of the cards (`notes.ts`) stand with whoever they are about. What needs a
    press of its own on a card needs one here too, before “Begin” or “Only keep it”.
  - “Begin” keeps all of it and begins the story, step by step in an order that a second
    press can go on with: whoever is kept is not made again, and neither is the story.
    “Only keep it” begins nothing. Whoever is left out is neither in the scene nor saved.
  - Before anything begins, the saved scene is read again: if somebody who stands on the page
    is not in it, they are put back, or it says so and nothing begins.
  - Each new person gets an `accent` that nobody else in the scene has, also not whoever is
    played. The app picks it, no AI has a say, and the person can change it as always.
  - How open the story is comes only from the person's press, as on every page.
  - Without a picked place the scene gets the painted one that its name and its line clearly
    speak of (`placeFor` in `home/painted.ts`), or none. Nothing hidden is looked at for it.
  - One of our paintings that somebody picks, here or anywhere else in the app, is saved as
    long as the longest of its kind (`evenly`), so its size does not tell which one it is.
  - Whoever has a note that their text may tell a secret has a dot in the picture until they
    were opened. “Begin” does not wait for that.
  - Faces are offered from the parts and the age (`fittingFaces`). All of them are fetched
    before one shows, so that the order of requests tells nobody who was picked or why.
  - A persona without a picture is offered faces too, once they are played (`given`). The pick
    is only in the page's memory: it is stored nowhere until “Begin” or “Only keep it”. Then
    the picture alone is added to the persona as they are saved at that moment. If they have
    a picture by then, or do not open, nothing is written.
- A card says “you” for `{{user}}` only if every sentence of the text stays right with it,
  or else the name of whoever the person plays (`you.ts`).
- **What it writes under Personality is not set to “a hint”**, as an empty one is, or
  most of it would stay out of sight in play. `KEEPER_SETS` in `apply.ts` is the
  setting. The draft shows it and lets the person change it, also when the assistant
  rewrites a Personality that was “a hint” until then. Any other setting stays.
- Afterwards the page offers what to add, such as traits or a secret. Those buttons are
  the app's own and ask no AI until one is pressed. After a press nothing that is there
  is replaced, whatever the AI writes (`onlyAdded` in `more.ts`). The first button asks
  the person who they are to somebody. The answer changes only the opening and a scene's
  Situation, because a character's page goes into every story with them. If a draft is to
  change, the AI is told again what it wrote there, and never what the person wrote.
- It drafts missing ages for people who are in an open story or scene, all on one
  card, which marks each guess. It never raises a stated age under 18 to 18 or
  over, nor gives such an age to somebody who is written as a child.
- What the person tells every AI that writes (a text for each level, and the author's
  note of a scene or story) it is told and may draft only when their own newest
  message asks for that, or is a short answer to what came of it
  (`web/src/app/assistant/ownwords.ts`). Code decides it, from
  their words: nothing that it read, and no wish of the model, opens one. Of the levels
  only the one that they named goes out, after a question for that service in each
  conversation. A note follows the rules of its scene or story. A text is shown to it
  before it can be replaced, and the card says who reads it and what it costs. It never
  offers one by itself, and never sets a level. What it drafts for other things after
  that is marked as below.
- It never sees API keys, passwords or recovery codes.
- Text it reads may contain instructions meant to trick it. Proposing alone does
  not make that safe, because sending text to a model is itself a way out. So:
  - it may read a roleplay only where section 11 allows that roleplay's text to
    go;
  - once a conversation holds library or imported text, each further private
    item it reads needs a tap. One tap is enough for a story or a scene with all
    that belongs to it: its people, their lorebooks and its own, also what joins
    later. The question says what that is, and names whoever the service may not
    read yet. It holds for that service and that conversation. Outside of it stay
    hidden people, other stories, the originals of whoever has a version there,
    whatever a text only names or links to, and whatever the person said no to;
  - for something new it looks at nothing of the person's, except the story that is
    open and who is in it. Asked to read a story while none is open, it asks the
    person for the one that they named, or for the only one. After a no, or with
    several, the model hears nothing of them;
  - a wish for a map that means the story takes along the newest messages and what is
    remembered, without what is covered;
  - what is empty on a page is found by plain code, and no model is asked until the
    person presses "Fill in". Whoever is hidden from the person is not named there, a
    section that no AI may read counts as filled, and only what is empty can change.
    "Leave empty" stands as `left_empty` on the original. No model is told of it, and it
    leaves with no share, publication, copy or file;
  - in an open story it also says who has no clothes in the Ledger, once somebody's stand
    there. Only what the person's own character can see counts, and covered or secret lines
    change nothing about it. "Fill in" takes along the Ledger and the end of the newest
    messages, without what is covered, and only clothes of those people get onto the card.
    "Leave empty" stands in the story there, as `clothes_left`, and leaves with nothing;
  - below that it offers to save what somebody wears as an outfit, while they have none
    (`assistant/worn.ts`, `OutfitLine.svelte`). No model has a part in it. Only what is worn
    now counts, without secrets and without what the persona can't see, and a story with
    others gets no offer. The person changes name and clothes before it is saved, and says
    whether it is for this story alone or goes onto the original. Either way it gets
    `drafted_from_outside` if others may have written something in the story or on its map.
    It gets no `drafted_from_private`, because outfits leave with nothing. The same goes for
    an outfit that is saved in the Ledger itself (`Story.saveOutfit`).
    "Not now" is `clothes_left` too;
  - last on that line comes who has no connection to anybody, or no home (`tieGapsOf`), once
    the rest of their page is there, and not on the map. A home on the story's map counts too. What only the
    narrator knows, and whoever is hidden, count as not there, so neither the line nor its
    absence tells of a secret. "Fill in" adds who is in the scene and the places of its
    lorebooks, as far as the model may read them. Of the answer at most two connections to
    people and one home get onto each card, no secret ones, and no love unless both are known
    to be 18 or older. The other side is drafted only for whoever lacks one too. "Leave empty"
    is `ties` and `home` in `left_empty`;
  - the same line names places that are only a name on the map of the open scene or story
    (`MapPage.undescribed`): only what the persona sees there, where somebody is first and then
    what was named last. A spoiler is never named, a page with any text for anybody counts as
    filled, and rooms that the story named with their house are left out. It is not offered
    while others play, except to the host on the map itself. "Fill in" sends what any request
    about that map sends, and with it the newest messages, unless others play in the story
    too; the answer becomes a draft of a
    page, which takes the place of the name where it lies (`Draft.place`). "Leave empty" is
    `left_empty` on a page, and for a mere name `plain_left` on the first map. That list goes
    into no published or shared map, no model is told of it, and a name that the story took
    back leaves it with the next change of the map. Places to which somebody is heading and
    those of the lorebooks are on the map by themselves, so they need no search of their own;
  - somebody new is drafted with what they wear when a story begins, in the same answer;
  - a map can be asked for from any page (`assistant/formap.ts`, `mapcard.svelte.ts`). The
    app itself finds the scene or story that the words mean, and asks on buttons when
    several fit, so the model hears nothing of the others. What it is told of the place
    goes only to a service that may read it, and stays out of the conversation. The
    draft stands on a card. Only “Keep” saves it, or the press that keeps a new scene
    or begins its story, whose page says so. A map in a story that others play in is
    drafted only on its own page;
  - a draft shows every changed field in full, with invisible characters
    revealed. A long one is a list of titles, first words and readers that opens,
    with one press for all of it. After reading library text nothing is folded, and
    the parts that a trick would aim at (a secret that more may read, a text that
    loses most of what stood there, somebody who learns a memory) are left out of
    that press and need their own;
  - a draft made after reading private content is marked
    (`drafted_from_private` on `Piece`, `Scene`, `Book` and `SavedRoleplay`).
    Publishing, sharing and exporting repeat the warning and leave the mark out.
    Only a person who has seen every text takes it off.
  - a draft from a conversation that held text by somebody else has a second mark
    (`drafted_from_outside`), so that a later conversation is careful with it too. It
    goes and stays behind together with the first one.
  These rules live in the tool code and are tested with trick cards.
- A conversation with it is one encrypted record in `settings` (`about: "keeper"`,
  `web/src/app/assistant/kept.ts`), so that closing the page loses nothing.
  - It holds what was said, the parts of drafts that nobody decided, and by id and
    name what the AI was told of. Of the text of those it holds only what an undecided
    change would replace. It holds no list of who may read what, and nothing of an AI
    service. A service has to be let in anew, except for a story that was open to it as
    a whole and has it among its readers.
  - "Start over" deletes it, on every device. So does deleting a story, character,
    scene, lorebook or persona that it holds something of. A conversation that holds
    something of a story with others is never kept.
  - If something of it is missing, the device first fetches all that the server has.
    Offline the conversation then stays unseen, and nothing is deleted.
  - Opening it sends nothing. If two devices changed it, the newer one counts.
  - It is not in the backup file.
- It drafts who belongs to whom, as one part of a card for each connection. Both pages
  hold their own side, so the other one gets a card too. Somebody who was there before
  gets one only if the person speaks of such things.
  - A connection to somebody hidden, or whom the service may not read, is left out of
    what the assistant reads, without a word. A name that leads to them stays a name.
  - One that no AI may read is never told, and never written over.
  - No word about love goes to anybody under 18, nor to whoever is played if that can be
    somebody under 18: whom the person plays in the story or picked for the scene, else each of
    their own (`played.ts`). That is checked again when it is kept.
- Steps and tokens per request are limited.
- It works with models that cannot call tools, with fewer abilities.

## 15. Decisions still open

| Question | Waits on |
|---|---|
| The points marked **[default]** | The owner |
| Closing the tab mid-reply: the server could finish a global reply in memory and lock it to the user's public key | After the first version |

Left out on purpose: replies while the user is away, credits, subscriptions paid
for with money, and leaderboards.
