# Vault format, version 1

How InnKeeper locks content, byte by byte, and how the web app uses it. The
reasons are in section 5 of `architecture.md`.

`crates/inn-vault` holds the formats and the password hash. The browser does
HKDF and AES-GCM with WebCrypto, in `web/src/app/vault`.
`crates/inn-vault/tests/vectors.json` has fixed examples that both sides check.
**Never edit those examples.** People's stored content depends on them, so a
change means a new format byte, with this version still readable.

**This format is final since version 0.1.0.** What 0.1.0 stores opens in every later
version: the seals below, what is in the records ("What is in a record"), copies in a
file, and stories with several people.

## Keys

| From | Secret | Kind | HKDF label |
|---|---|---|---|
| Password | Argon2id root | 1 | `innkeeper/v1/unlock` |
| Passkey | 32-byte PRF output | 2 | `innkeeper/v1/passkey` |
| Recovery code | 16 random bytes | 3 | `innkeeper/v1/recovery` |
| This browser | none, the key is used as it is | 4 | none |

- The key that wraps a copy is `HKDF-SHA-256(secret, salt, label)`, 32 bytes.
- Argon2id settings go by number. **1** means 64 MiB, 3 passes, 1 lane, a
  16-byte salt and 32 bytes out. The browser refuses any other number, so a
  server cannot ask for weaker settings.
- Passwords are put in Unicode form NFKC first.
- The half that signs in is `HKDF-SHA-256(root, salt, "innkeeper/v1/auth")`,
  with the same salt as the password copy.
- The passkey PRF input is the text `innkeeper/v1/passkey-input`.
- A recovery code is 28 characters of Crockford base 32: 128 random bits, then a
  12-bit check that catches typing mistakes. The check is the first 12 bits of
  `SHA-256("innkeeper/v1/recovery-check" + the 16 bytes)`.

### Two keys from one

The vault key encrypts no records itself. It gives two keys, each
`HKDF-SHA-256(vault key, 16-byte vault id, label)`, and every record needs both:

| Key | Label | Between page loads |
|---|---|---|
| Browser key, for HMAC | `innkeeper/v1/browser-key` | In this browser, where script can use it but not read it |
| Session key, for AES-256-GCM | `innkeeper/v1/session-key` | In the server's session, wrapped under a key in this browser |

The browser key encrypts nothing itself. For each record it makes the key for
the outer layer: `HMAC-SHA-256(browser key, "innkeeper/v1/outer-key" + outer
nonce + the outer layer's bound data)`. The answers of AES-GCM itself would tell
script in the page enough to forge any record later. These tell it nothing about
any other nonce or place.

It also makes the id of a record that there is only one of, so that two devices that
make it meet in the same record: the first 16 bytes of `HMAC-SHA-256(browser key,
"innkeeper/v1/id" + a zero byte + what it is)`, with the bits of a random id set. The
server cannot tell such an id from a random one. A story's own version of a character
gets its id this way. If it is taken back and begun again, it has the same id, so the
server can see that much. After a changed lock a new one gets another id. The key is needed for it, because an id worked out without one would show who is in which story.
What it is, for such a version, is `own <story> <piece> ` and, on top of another
version, the id of that one. `vectors.json` has both under `ids`.

Such a version also has `gone`: the ids of sections that the person deleted in that
story, each with the fewest who could read it, and never their words. It is sealed with
the rest of the record. If it is missing, nothing was deleted.

### Showing that one holds the key

A third value is `HKDF-SHA-256(vault key, 16-byte vault id,
"innkeeper/v1/vault-proof")`, 32 bytes, sent as base64. It encrypts nothing and tells
nothing about the two keys.

- The browser sends it once with every new vault: joining, starting fresh and before
  changing the lock. The server keeps a keyed hash of it, which nothing can add or change later.
- After every unlocking the browser shows it (`POST /api/auth/vault/show`), before it
  gives the session its half of the vault. So a vault that a reload finds open has been
  shown. It lasts as long as the session.
- For an older vault it comes from the key in the "old key" record.

Only a session that has shown it may replace or delete what that vault locks. Somebody
who can sign in but not unlock, as after an emailed reset, cannot.

## A wrapped copy: 95 bytes

| Bytes | Field |
|---|---|
| 1 | Format, `0x11` |
| 1 | Kind |
| 1 | Argon2id settings number, or 0 if not a password |
| 16 | Vault id |
| 16 | Salt, zero for kind 4 |
| 12 | Nonce |
| 48 | Vault key and tag, AES-256-GCM. For kind 4, the session key instead |

Bound data: `innkeeper/wrap`, every byte before the nonce, then the 16-byte
method id. The method id is random and made in the browser for each copy.

## A record: 133 bytes more than its padded content

| Bytes | Field |
|---|---|
| 1 | Format, `0x21` |
| 16 | Vault id |
| 12 | Nonce for the inner layer |
| 12 | Nonce for the outer layer |
| 64 | Record key, encrypted under the session key, and that result encrypted under the key the browser key makes for this record. Each layer adds a tag |
| 12 | Nonce for the content |
| rest | Padded content and tag, under the record key |

Each write has a new record key. Padded content is a 4-byte big-endian length,
the content, then zeros up to 256 bytes, a power of two up to 64 KB, or a
multiple of 64 KB. The limit is 64 MB.

Bound data, for both layers and for the content:

| Bytes | Field |
|---|---|
| 16 | `innkeeper/record` |
| 1 | `0x21` |
| 1 | 1 for the inner layer, 2 for the outer layer, 3 for the content |
| 16 | Vault id |
| 16 | Record id |
| 1 | 1 if there is a parent, otherwise 0 |
| 16 | Parent id, or zeros |
| 4 | Version this write creates, big-endian |
| rest | Collection name |

Pictures use the collection name `blob`, no parent and version 1. A changed
picture gets a new id.

## What is in a record

JSON, as the types in `crates/inn-protocol` say. Memories have theirs in
`crates/inn-engine/src/memory/book.rs`. Services (`provider`), `settings` and one's place
in a shared story (`together`) are known to the page alone, under `web/src/app`. A
`settings` record says in `about` what it is.

These hold made-up records as 0.1.0 writes them, with every field filled in, and tests
that open them:

- `crates/inn-engine/tests/stored/0.1.0.json`, and those of the test versions beside it, also with private shares, published items
  and what is in the records of a shared story,
- `web/src/app/data/stored/0.1.0.json`, and the file beside it with what came later, for what the page alone knows,
- `web/src/app/backup/stored/0.1.0.json`, a person's own copy in a file.

**Never edit them either.** What comes later follows these rules:

- **A field is never removed, renamed or given another meaning**, and neither is a word
  out of a list, such as `noticeable`. One that is not used any more stays, as
  `when_it_fits` does.
- **A new field can be missing.** What it means then is what the app did before. If a
  wrong guess could show somebody a secret, it means the fewest readers.
- **Limits only go up**, and checks before saving only become looser. Otherwise somebody
  could open a story and not save it. If safety needs a tighter check, what is stored
  still opens, and the person is told what has to change before saving.
- **An older page must not save what it does not understand.** Rust types refuse unknown
  fields and words, and the page asks to be loaded again. Three kinds do not do that, and
  a page that was open during an update would save them without what is new:
  - What a reading of the story made (`run` in a memory). Something new that must not get
    lost goes into a record with a `type` of its own, which older pages leave alone.
    The person's own notes on memories do refuse, and what cannot be read hides its
    memory from every character. But inside a note's `links` and its wordings an older
    page overlooks what is new, because readings use the same types. So what takes
    reading away belongs into the note itself, never into one of those.
  - `settings`. Something new gets a record with an `about` of its own.
  - Services and `together`. These keep what they do not know, but take no notice of it.
- **Something new that lets somebody read less never goes only into one of these three.**
  An older page would overlook it and go on telling. It also changes something that an
  older page obeys or refuses, such as a field in the story's own record.
- What is new gets into a copy of the example files under the new version's name, and
  the older files stay in the tests.

The ids of a shared story's records come from fixed words too, such as
`message/<the host's message>` (`web/src/app/together/host.ts`). With other words the host
would write everything a second time.

## Changing the vault key

The screen calls it "Change my lock". The account moves to a new vault with a new
key. What was written before is sealed again piece by piece, and until then the
browser has to read it with the old key. By now somebody else may have that key,
so a record that it opens could be theirs. Two kinds of `settings` records say
what may still be read. They are sealed with the **new** key, before the change:

| Content (JSON) | For |
|---|---|
| `{about: "old key", vault, key}` | The old vault's id and its key, base64. One for every earlier vault |
| `{about: "old key records", vault, records: [[id, hash], ...]}` | What was there at the change: up to 8000 record ids, each with the SHA-256 of the record's base64 text, itself in base64 |

1. The person looks through their email address, codes and AI services, proves who
   they are, chooses a new password if they have one, uses each passkey once and
   saves a new recovery code.
2. The browser makes the new vault and says so to the server (`POST
   /api/auth/vault/prepare`), because records may only name a vault that the account
   has. Every try takes a new one: the server never takes the same vault twice.
   `Data.prepare` tries the old key, then sends and fetches everything. It stops if
   there is a conflict, a record from a newer InnKeeper, or an AI service that is not
   as the person saw it. It saves again what this browser still has of records that
   no longer open, and then writes the records above.
3. `POST /api/auth/vault/change` moves the account in one step and removes every
   passkey that was not used. It is refused if anything was written after the `seq`
   that `prepare` returned. If it fails,
   `Data.unprepare` deletes the records again. If the page closed in between, the
   next one does, unless the account did move. The request may still be on its way
   then, so an empty list goes first: after that the server refuses the change. Then
   the browser asks which vault counts, and only then deletes what opens the old
   records.
4. All tabs lock, other sessions end, and the new vault opens.
5. In the background each listed record gets a new seal, 200 at a time, on
   whichever device is open. When all are done, the lists are deleted. Right before,
   the browser looks at its own copy once more, because a restored backup can bring
   old seals back.

What a browser accepts (`web/src/app/data/old.ts`):

- It learns old keys and lists only from records that the vault in use opens. Such a
  record under an old key is deleted and not sealed again, because it may have been
  put there before the change. One with another shape, or about the vault in use, is
  ignored. If two keys claim to be of the same old vault, both are tried.
- A record from the server with an old seal opens only if a list has its id and its
  exact hash. Any other counts as `other_vault`. Once the lists are gone, none opens.
- A change that this browser made before and has not sent is its own. It is sealed
  again before it is sent.
- A new seal alone never becomes a conflict. If another device was faster, it counts.
- Pictures are not sealed again, because records name them by id. The "old key"
  record stays for them.

### Opening what a fresh start locked away

A fresh start leaves the old records where they are, sealed for a vault that
nothing opens. "Open what is locked" on the security page brings them back with a
recovery code, password or passkey from then:

1. The person proves who they are, which gives the wrapped copies. Only copies count
   whose vault still has records that no key here opens. What one of our keys does
   open and is still locked was put there by somebody else, or left out on purpose.
2. The old key opens the records. The person sees how much it is, and says whether
   the AI services among them are theirs. Each goes along only with the hash it had
   when they looked. Settings stay locked, so that they do not stand beside today's.
3. `Data.bringBack` writes the same two kinds of records as above, for the vault in
   use, and the browser seals everything again. If the earlier vault had just changed
   its own key, its lists say what may be read with the key before that.

If it stops halfway, the browser deletes those records at its next start.

Known limit: with a recovery code from before a changed lock, which works for 30
days, what somebody else wrote with that key since comes back too. The page says so.

## A copy in a file

"Save everything to a file" puts all records and pictures into one file, sealed as
they are, with the wrapped keys that open them. It starts with the text
`InnKeeper copy 1` and a line break. Then come entries, each with one byte for the
kind, four for the length (big-endian) and the content:

| Kind | Content |
|---|---|
| 1, first | JSON `{id, vault, copies}`: the file's own random id, the vault, and the wrapped copies of its key for the recovery code and, if it was used to make the file, the password |
| 2 | JSON list of up to a few thousand records `{id, collection, parent, version, blob}`. Those that others belong to come first |
| 3 | A picture: its id (16 bytes), its record's id (16 bytes), the sealed picture |
| 4, last | The end, sealed by the vault like a `settings` record with the file's id and version 1: `{about: "copy", made, records, pictures, whole}`. `whole` is the SHA-256 of the joined SHA-256 of every entry before it (kind and content) |

- A copy holds what this browser has not sent yet, and waits until conflicts are
  settled. What does not open is left out, and the page says how much that is.
- "Old key" records are in it, because pictures from before a changed lock need them.
- The file opens with the password and code of the day it was made. Changing them
  later does not change the file, and changing the lock does not either.
- Whoever finds it learns what the server knows: how much there is, of which kind, how
  large and how often changed, and which story a message, memory or picture belongs to.

Bringing it back trusts nothing in the file but what its vault opens. Everything is
sealed again with the vault in use, under the same ids, also where it was deleted
since. AI services come along only if the person says they are theirs, and with them
which model is the usual one. Names of devices and old keys stay behind. If the end is
missing or does not fit, the page says that the file is not whole, and what still
opens can come back all the same. Doing it twice makes nothing twice.

What is locked here, from before a fresh start, is never replaced, because it could be
newer than the file. Open it first.

What was deleted since from a story or lorebook that is still here stays deleted unless
the person asks. An AI service that is here never gets another address or kind from a
file, because roleplays allow it by its id. For the same reason one that was deleted
here stays deleted. A story keeps only those services from the
file that it allows here too, and one that is not here comes back without any, so
InnKeeper asks again. A record that cannot be saved is left out and counted.

Known limits: someone who has the key can make a file that opens and holds things of
their own. An old file can be passed off as the newest one: the page shows its date.

## A private share

Section 13 of `architecture.md` says how sharing works. The link is
`https://<server>/#share=` and 43 characters: a random 32-byte secret in
base64url without padding. The secret is made for this share only and has
nothing to do with the vault key. Three values come from it, each
`HKDF-SHA-256(secret, no salt, label)`, 32 bytes:

| Label | For |
|---|---|
| `innkeeper/v1/share-find` | Fetching the copy. The server stores only its SHA-256 |
| `innkeeper/v1/share-check` | Ties the copy to one secret |
| `innkeeper/v1/share-content` | The AES-256-GCM key |

| Bytes | Field |
|---|---|
| 1 | Format, `0x31` |
| 32 | Check value, compared before decrypting |
| 12 | Nonce |
| rest | Padded content and tag |

Bound data: `innkeeper/share`, `0x31`, then the check value. Padding follows the
same rule as for records, with the same limit of 64 MB, so a copy is 61 bytes
more than its padded content.

`crates/inn-vault/tests/share.json` has the fixed examples, including copies that
decrypt correctly and must still be refused. The reader is
`web/src/app/vault/share.ts`. It uses no WebAssembly, so the admin page can open
reported shares with the same code. That page must import the file itself and not
`web/src/app/vault/index.ts`, which brings the rest of the vault along.

- **Making one.** `sealShare` returns the `secret`, the `findHash` and the `blob`.
  Send only the last two. `shareLink` makes the link.
- **Opening one.** Call `takeShareFromAddress` before anything else on the page
  runs, and again on every `hashchange`, because a link opened in a running page
  loads nothing. For a pasted link use `readShareLink`. Keep the secret in memory
  only.
  After the person presses the button, send `shareFinder(secret)` to fetch the
  copy and pass the bytes to `openShare`.
- `openShare` returns bytes and does not know what is in them. The code that reads
  them has to refuse unknown fields and anything after the end.
- The format does not prove who sent a copy, so no screen may claim it.

## A story with several people

Section 11 of `architecture.md` says what it is for. One person, the host, has the story
and the AI. The others join by a link. `web/src/app/vault/together.ts` makes and reads all
of this, with `signed.ts`, `box.ts` and `join.ts`. `crates/inn-vault/tests/together.json`
has the fixed examples, also ones that open and must still be refused.

### What is used

- WebCrypto only: ECDSA P-256 with SHA-256, ECDH P-256, HKDF-SHA-256, HMAC, AES-256-GCM.
  No format that exists changes. New first bytes: `0x41` signed content (only ever
  inside a lock), `0x42` an invite, `0x43` a box for one person.
- Public keys: 65 bytes, uncompressed. Signatures: 64 bytes, r and s, never used as an
  id and never compared.
- Every person makes, for one story only, a random player id, a pair for signing, a pair
  for receiving, and 32 random bytes for ids. The private values lie in a record of that
  person's own vault. In the page they are imported unreadable, and dropped when the
  vault locks.
- `fields(a, b, ...)` means: for each value its length (4 bytes, big-endian) and its
  bytes. Ids are 16 bytes, numbers 8 bytes big-endian (over 2^53 - 1 is refused), text
  UTF-8.
- `hash(label, a, b, ...)` means SHA-256 over `"innkeeper/together/" + label`, a zero
  byte, and `fields(a, b, ...)`.

### Signed content, `0x41`

| Bytes | Field |
|---|---|
| 1 | `0x41` |
| 1 | Purpose |
| 64 | Signature |
| rest | Body |

Signed: `"innkeeper/together/" + label`, a zero byte, then `fields(...)` of what the
table lists, in this order, with the body last.

| Purpose | Label | Fields before the body | Signer |
|---|---|---|---|
| 1 | `record` | story, vault, id, kind, version, only | author |
| 2 | `closing` | the same | host |
| 3 | `yes` | the same | the player |
| 4 | `players` | story, vault | host |
| 5 | `invite` | story, find hash | host |
| 6 | `ask` | story, find hash, host's id, signing key, receiving key | the new player |
| 7 | `hand-over` | story, vault, host's id, signing key, receiving key, player's id, signing key, receiving key, box key | host |

`only` and `vault` are empty (length 0) where there is none. JSON bodies are refused if
a field is missing, unknown or of another shape.

### A record

A shared story has a vault like one's own: random id, random key, records in today's
`0x21`, collection `together/` + kind, no parent. Every new key is a new vault id. Its
halves stay in the page's memory.
**A record belongs to the vault in which it was first written.** With a new key the host
writes story and cast anew, under new ids.

Body for the purposes 1 to 3 (139 bytes with the frame, then the content):

| Bytes | Field |
|---|---|
| 1 | 1 content, 2 removed (then no content) |
| 16 | Player id of the signer |
| 16 | Random value of the id. Zeros if the host removes what somebody else wrote |
| 32 | Link of the chain |
| 8 | Number of the author's list of players |
| rest | Content |

- **Id** = the first 16 bytes of `hash("id", author's signing key, random value)`. The
  random value is random, or the first 16 bytes of HMAC-SHA-256(the 32 secret bytes,
  `"innkeeper/together/seed"`, zero byte, seed). So the host's browser finds the same id
  again for the same message, and nobody else can work it out.
- **Who may.** Players: `message`, `wish`, and for the host alone `persona`, `yes`.
  Host: `message`, `story`, `cast`, `ledger`, `notes`, `closing`. Content only from the
  owner of the id. Removed from the owner or the host. The signer must be in the list of
  now, or for a closed vault in its closing.
- **Removed is final.** After it no version of this id counts, whoever writes it. If two
  write the same version, "removed" counts. A record that is simply gone counts as
  missing.
- Versions never go back in one browser.
- **A picture** is an `0x21` record of `together/blob`, version 1. Every record that
  shows one holds its id and the SHA-256 of its sealed bytes.
- **An old wish** counts only if its link is the newest one.

#### The chain

    link(0) = hash("start", story, vault)
    link(n) = hash("next", link(n-1), id of the nth message)

In the order of `place`, which starts at 1 in each vault and never changes. The nth
message holds link(n-1), in every later version too. The host's other records hold the
newest link they know. An unreadable or removed message has its place, because only the
id counts.
If a message does not fit and the one after it does, that one message is marked. Otherwise
"Something is missing here". Browsers show "A message could not be read" without a name.
The link that a browser writes, also into a closing, is always its own reckoning from all
ids in their order, whatever the messages name. So whoever lacks one is noticed at the
next message of somebody who has it. A browser that saw two versions of a message keeps
the link of the first.

#### Closing a vault

Sealed with the **old** key, written before the new list. Up to 8000 entries in each part:

    {vault, number, link, before, players: [{player, signing, receiving}], part, parts, records}

`players` are all who counted in this vault, `number` the last list, `link` the last
link, `before` the hash of the closing before it or null. `records` is base64 of 52
bytes each: id, version (4 bytes), SHA-256 of the sealed record.
**Its hash** = `hash("closing", SHA-256 of each sealed part, in order)`, and that stands
in the new list. A browser that has an old key and no closing with this hash shows
nothing of that vault but "Something is missing here".
After the closing a record counts only if id, version and hash are listed, **or if it is
a rightly signed "removed"**.

### The list of players

`0x21`, collection `together/players`, id = the vault id, version 1. Purpose 4, body:

    {number, closing, host, service, holds, players: [{player, signing, receiving}]}

- `number`: the time in milliseconds, or one more than the last one if that is higher.
  `closing`: hash of the closing of the vault before, or null. `service` and `holds`:
  which AI service reads the story, and whether it holds sexual content.
- **Nothing of former players or earlier vaults** but one hash.
- A browser takes only what the host's key signed that it already trusts. It keeps
  number and `hash("list", body)` in its own store and in its record of the story,
  refuses a lower number, and stops at the same number with another hash. A record that
  names a higher number means: fetch the list first.
- When a record names a higher number, its signature is checked first. If the host says so
  and the list does not come, the server holds it back: stop writing and say so.
- **A yes** (purpose 3, for the host alone): `{number, service, holds}`. It counts for the
  same service and statement, unless its number is lower than that of the list that was in
  use when the host asked.

### The link and the invite, `0x42`

    https://<server>/#join= + base64url(32 random bytes + first 16 bytes of hash("host", host's signing key))

64 characters. From the 32 bytes, `HKDF-SHA-256(secret, no salt, label)`:
`innkeeper/v1/join-find` (the server keeps its SHA-256, the "find hash"), `join-check`,
`join-invite` (AES key), `join-ask` (goes into the key of the ask).

Layout: `0x42`, check value 32, nonce 12, padded content and tag. Bound data:
`innkeeper/invite`, `0x42`, check value. Purpose 5, body: `{story, host: {player,
signing, receiving}, until, about}`. Refused unless the host's key fits the fingerprint.
The host's browser keeps its open links itself and ignores an ask for any other. It also
refuses a player id that this story has had before.

### A box for one person, `0x43`

| Bytes | Field |
|---|---|
| 1 | `0x43` |
| 1 | Purpose: 6 ask, 7 hand-over, 1 a record |
| 65 | Public key made for this box |
| 12 | Nonce |
| rest | Padded signed content and tag |

Key: `HKDF-SHA-256(ECDH, salt, "innkeeper/together/box" + zero byte + purpose + box key
+ receiver's key)`. The salt is empty, for an ask it is `join-ask`. Bound data:
`innkeeper/box`, everything before the nonce, `fields(receiver's key, story, receiver's
player id)`.

- **Ask**, body: `{player: {player, signing, receiving}, name, about}`.
- **Hand-over**, one for each vault, body: number (8) and the vault's key (32).
- **A record for one player and the host**: as above with `only` = that player and no
  vault, twice with the same signed content. Each author has a chain of their own here:
  `link(0) = hash("start", story, only, author)`. It needs **no closing**: it is locked
  for a pair of keys that ends with the player's place, not for a key that others had,
  and boxes count only from somebody on the list of now.

### The code that both compare

`hash("code", story, find hash, host's signing key, receiving key, player's id, signing
key, receiving key, name)`, the first 60 bits as 12 letters of the recovery code's
alphabet, `ABCD-EFGH-JKMN`.

### Changing the lock

Ends one's place in every shared story. A host's stories close, and "Open it again"
makes a new story. Said before: you can no longer remove what you wrote, so remove it
first or ask the host.

### Reports

`recordKey` gives the random key of one message. `inn_vault::open_with_key(key, place,
blob)` opens it on the server, and `SignedRecord` reads it.
The account comes from the server's own row, never from the player id inside. If they do
not belong together, the report says so. "Written by the AI" is the host's claim. The
key is `Private`.

### Sizes

| | Bytes |
|---|---|
| Record | 133 + padded(139 + content) |
| Picture | 133 + padded(picture) |
| Invite | 61 + padded |
| Box | 95 + padded. A hand-over is always 351 |

### What it does not protect against

- The newest part held back, noticed only when somebody writes after it. Something
  changed or removed since, shown in its older version to a browser that never saw the
  newer one, until the closing. A Ledger line or an entry of the cast held back
  altogether.
- Somebody who was taken out can still remove what they wrote themselves, with the
  operator's help.
- An old list on a new device while the host is away.
- An author who, together with the operator, shows two players two texts under one id
  and version. Found at the closing at the latest.
- A player who is in can keep everything and pass on the key. A host with changed
  software can break every promise the host makes.
- Whoever sees the link and runs the server can read the invite and ask first. Only
  comparing the code stops them.
- Whoever has a person's vault key, or runs script in their page while the vault is
  open, can sign as that person until there are new pairs.
- The operator sees who takes part, when and how much each writes, and which messages
  were changed or removed.

## Using it

Everything comes from `web/src/app/vault`.

- **Choose a password.** `passwordStrength` judges it as the person types, with
  their email address and name as `personal` words. Its word lists load on first
  use, about 1.7 MB (0.85 MB compressed). `newPassword` runs the same check and
  refuses a weak one, and a new copy can be made only with what `newPassword`
  returned. "Start fresh" therefore needs a new password too.
- **Sign up.** `newPassword`, `newRecoveryCode`, then `createVault` with both.
  Send `signIn`, `salt`, `kdf` and the copies.
- **Sign in.** `enterPassword` with the salt and settings number from the
  server. Send `signIn`, get the copies back, then `openVault`.
- **Check which vault.** A server can hand back an old copy. Remember the current
  vault id in the browser. If a sign-in opens a different one without the person
  having started fresh, warn them and do not write to it.
- **Stay unlocked.** `keepOnDevice` returns the blob for the session row. After a
  reload, `reopenOnDevice` takes it back. Undefined means unlock again. The
  browser's half expires after 12 idle hours. Pass `TRUSTED_IDLE`, 30 days, for a
  trusted device. The server's sessions use the same limits. Call `noteActivity`
  whenever the person does something.
- **Drop unlockers.** Call `dropUnlocker` as soon as the vault is open and any
  copies are made, and keep no reference to it. An unlocker left lying around
  gives script in the page everything, later records included.
- **Lock or sign out.** `lockVault` locks every open tab and forgets the browser's
  half. Use `onLock` to clear the screen, because text already shown is outside
  the vault. It names the vaults that locked, or nothing if all did. Every open
  vault locks by itself when the idle time runs out: the time given to
  `keepOnDevice`, or 12 hours if it was not called or could not store anything.
  An `OpenVault` that was locked throws `locked`. So does opening or keeping one
  while a lock arrives in any tab.
- **Add a passkey.** Pass `passkeyExtensions()` to `create` and to `get`, and set
  `userVerification: "required"` in both. `readPasskey` gives no unlocker if the
  passkey did not check a fingerprint, face or PIN. Give
  every result to `readPasskey` and send only its `json`. Sign in with the new
  passkey once, pass that `unlocker` to `addUnlocker`, and store the copy once
  `openVault` has opened it. No `unlocker` means this passkey cannot unlock.
- **After an emailed reset.** `oldPasswordUnlocker` opens a copy made with the old
  password. Then `addUnlocker` makes one for the new password.
- **Content.** `vault.seal(place, bytes)` and `vault.open(place, blob)`.

Failures are a `VaultError` with a fixed code. `other_vault` means the record is
from before a "start fresh", or that somebody sealed with a key from before a
change of the vault key: show it as locked, not broken.

## What it does not protect against

- A server that deletes records, or returns an older version of one together with
  its old version number.
- Altered page code, as described in section 1 of `architecture.md`.
- Weak passwords, once someone has a copy of the database. The strength check
  asks for about a million million guesses, as estimated by zxcvbn. That is an
  estimate, not a promise: some famous phrases get through.
- **An old way to unlock, together with an old copy.** Changing a password,
  removing a passkey or replacing a recovery code does not change the vault key.
  Someone with the old password and an old copy, such as one from a backup, can
  open everything, including what was written later. Screens must not say that a
  new password locks an intruder out. Changing the vault key helps from then on.
- **Pictures after a change of the vault key.** Those from before keep their old seal,
  so the old key still opens pictures. Someone who has it and the database can swap
  any picture for one of their own.
- **Injected script while the vault is open.** It can read everything the person
  has at that moment, and take away the keys of every record that exists. It
  cannot take away the browser key, so records written after it is gone stay
  closed to it. It can also prepare records for ids and versions it picks while
  it runs, and someone with the database can put them in **long afterwards**. The
  vault opens them as genuine. So after a break-in, check every AI service in the
  account, because a planted one could send new chats elsewhere, and change the
  vault key. If it is running at the moment of
  unlocking, it can take the password, code or vault key itself, and then nothing
  written later is safe either.
- **A proxy that removes security headers.** A key that cannot be read could still
  be handed to another website and used there. The header
  `Cross-Origin-Opener-Policy: same-origin`, which the server puts on every
  answer, is what stops that. Together with the content policy it must reach the
  browser unchanged.
- What is left in the browser's own memory. The vault clears its copies where it
  can, but JavaScript cannot promise that text is gone.
