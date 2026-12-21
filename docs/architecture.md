# InnKeeper architecture

Status: draft 2, 2026-12-21, with the privacy and feature research folded in.
Points marked **[default]** are recommendations the owner has not confirmed yet.
Everything else is settled unless someone finds a reason it cannot work.

InnKeeper is a self-hosted, multi-user roleplay app: characters, group chats
with several characters, a model per character or per roleplay, and an assistant
that helps write characters. It connects to local and external AI services.

## 1. The rule everything else follows

**The server never stores, logs or can later recover what a user writes.**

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
| Counts, sizes and times | The server needs them to store and sync records | Only coarse fields are kept, no names or titles |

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

`inn-vault`, `inn-engine` and `inn-providers` never do I/O. That is what lets
them run in both places and be tested exhaustively.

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

`records(user_id, id, collection, parent_id, version, seq, deleted, blob, updated_at)`

- `id` is a random UUID made in the browser. `collection` is a fixed name from
  `inn-protocol` (`character`, `chat`, `message`, `persona`, `lorebook`,
  `preset`, `provider`, `settings`, `memory`). `parent_id` groups messages under
  a chat so they can be paged.
- `seq` rises with each change by that user and drives sync between devices.
- Writes name the version they replace. A mismatch returns 409 and the browser
  merges.

| Call | Use |
|---|---|
| `GET /api/records/changes?since=&limit=` | Sync |
| `GET /api/records?collection=&parent=&before=&limit=` | Page through a chat |
| `POST /api/records/batch` | Create, update and delete together |
| `PUT` and `GET /api/blobs/{id}` | Encrypted images |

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

Only the Anthropic and Google preflights were checked first hand. The provider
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
- Global API keys are encrypted at rest with the server secret, which is a file
  outside the database, and are never shown again after saving.
- The first admin is created with a one-time code printed at first start.
- Users see a notice for each admin action on their account.

## 9. Logs

Logs hold: time, route *template* (not the filled-in path or query), status,
duration, a random request id, byte counts, and security events such as sign-in
failures. Errors are logged by code.

Logs never hold bodies, headers, query strings, record ids, email addresses,
provider error text or model output. This is enforced in three ways: private
values use wrapper types whose `Debug` prints `[private]`; clippy bans `dbg!`
and print macros; and a test sends marked text through every route and fails if
the marker appears in the logs or the database.

## 10. Adults only

InnKeeper supports explicit roleplay between adults. Sign-up requires confirming
18 or over. The default prompts and the character assistant treat characters in
sexual scenes as adults and decline sexual content involving minors. Global
models carry an admin-set "explicit content allowed" flag, because some
providers forbid it and may close the admin's account.

## 11. Roleplay model

A roleplay has a cast of characters, one persona for the user, lorebooks, an
optional scenario, and one of two styles:

- **Cast.** Characters take turns and each speaks through its own model. Orders:
  natural (named characters first, then by talkativeness), list, pooled, and
  manual. Tapping a portrait makes that character speak next.
- **Narrator.** One model writes everyone, which suits flowing scenes and costs
  less.

The model for a turn is the first one set of: this character in this roleplay,
the roleplay, the character's own default, the user's default. If it is not
available, the next is used and the screen says so. Each character's private
notes go only to its own model.

Imported cards, lorebooks and AI replies are untrusted. They are shown as text
with limited formatting, never as HTML, and remote pictures are never loaded.
Regular expressions from imports run on an engine that cannot hang.

## 12. Decisions still open

| Question | Waits on |
|---|---|
| The points marked **[default]** | The owner |
| Visual direction | The owner |
| Public character library and share links (second version) | The owner. Publishing makes a readable copy, so it must be a separate, clearly labelled action |
| Closing the tab mid-reply: the server could finish a global reply in memory and lock it to the user's public key | After the first version |
| Licence. SillyTavern is AGPL, so its code is not copied | The owner |

Left out on purpose: replies while the user is away, credits, subscriptions and
leaderboards.
