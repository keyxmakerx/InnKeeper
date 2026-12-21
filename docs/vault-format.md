# Vault format, version 1

How InnKeeper locks content, byte by byte, and how the web app uses it. The
reasons are in section 5 of `architecture.md`.

`crates/inn-vault` holds the formats and the password hash. The browser does
HKDF and AES-GCM with WebCrypto, in `web/src/app/vault`.
`crates/inn-vault/tests/vectors.json` has fixed examples that both sides check.
**Never edit those examples.** People's stored content depends on them, so a
change means a new format byte, with this version still readable.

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

## A wrapped copy of the vault key: 95 bytes

| Bytes | Field |
|---|---|
| 1 | Format, `0x11` |
| 1 | Kind |
| 1 | Argon2id settings number, or 0 if not a password |
| 16 | Vault id |
| 16 | Salt, zero for kind 4 |
| 12 | Nonce |
| 48 | Vault key and tag, AES-256-GCM |

Bound data: `innkeeper/wrap`, every byte before the nonce, then the 16-byte
method id. The method id is random and made in the browser for each copy.

## A record: 105 bytes more than its padded content

| Bytes | Field |
|---|---|
| 1 | Format, `0x21` |
| 16 | Vault id |
| 12 | Nonce for the record key |
| 48 | Record key and tag, under the vault key |
| 12 | Nonce for the content |
| rest | Padded content and tag, under the record key |

Each write has a new record key. Padded content is a 4-byte big-endian length,
the content, then zeros up to 256 bytes, a power of two up to 64 KB, or a
multiple of 64 KB. The limit is 64 MB.

Bound data, for both the key and the content:

| Bytes | Field |
|---|---|
| 16 | `innkeeper/record` |
| 1 | `0x21` |
| 1 | 1 for the record key, 2 for the content |
| 16 | Vault id |
| 16 | Record id |
| 1 | 1 if there is a parent, otherwise 0 |
| 16 | Parent id, or zeros |
| 4 | Version this write creates, big-endian |
| rest | Collection name |

Pictures use the collection name `blob`, no parent and version 1. A changed
picture gets a new id.

## Using it

Everything comes from `web/src/app/vault`.

- **Sign up.** `newPassword`, `newRecoveryCode`, then `createVault` with both.
  Send `signIn`, `salt`, `kdf` and the copies.
- **Sign in.** `enterPassword` with the salt and settings number from the
  server. Send `signIn`, get the copies back, then `openVault`.
- **Stay unlocked.** `keepOnDevice` returns the blob for the session row. After a
  reload, `reopenOnDevice` takes it back. Undefined means unlock again. Call
  `forgetDevice` on signing out and on locking.
- **Add a passkey.** Pass `passkeyExtensions()` to `create` and to `get`. Give
  every result to `readPasskey` and send only its `json`. Sign in with the new
  passkey once, pass that `unlocker` to `addUnlocker`, and store the copy once
  `openVault` has opened it. No `unlocker` means this passkey cannot unlock.
- **After an emailed reset.** `oldPasswordUnlocker` opens a copy made with the old
  password. Then `addUnlocker` makes one for the new password.
- **Content.** `vault.seal(place, bytes)` and `vault.open(place, blob)`.

Failures are a `VaultError` with a fixed code. `other_vault` means the record is
from before a "start fresh": show it as locked, not broken.

## What it does not protect against

- A server that deletes records, or returns an older version of one together with
  its old version number.
- Altered page code, as described in section 1 of `architecture.md`.
- Weak passwords, once someone has a copy of the database.
- Injected script while the vault is open. It could not read the vault key, but
  it could use it.
