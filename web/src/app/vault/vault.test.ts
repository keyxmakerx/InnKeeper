// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeAll, expect, test, vi } from "vitest";
import vectors from "../../../../crates/inn-vault/tests/vectors.json";
import { initSync, passwordRoot, recoverySecret } from "../../wasm/inn_wasm";
import { checked } from "./core";
import {
  addUnlocker,
  createVault,
  dropUnlocker,
  enterPassword,
  newPassword,
  newRecoveryCode,
  onLock,
  openOldVault,
  oldPasswordUnlocker,
  openVault,
  passwordStrength,
  type Place,
  readPasskey,
  recoveryUnlocker,
  takeOutKey,
  toBase64,
  type WrappedCopy,
} from "./index";
import { lockAllTabs } from "./lock";
import type { HashRequest } from "./passwordHash";
import { unlocker } from "./unlocker";
import { OpenVault } from "./vault";

// There is no web worker here. The browser test covers the real one.
vi.mock("./passwordHash", () => ({
  hashPassword: async ({ password, salt, kdf }: HashRequest) =>
    checked(() => passwordRoot(password, salt, kdf)),
}));

let memory: WebAssembly.Memory;
beforeAll(() => {
  const wasm = new URL("../../wasm/inn_wasm_bg.wasm", import.meta.url);
  memory = initSync({ module: readFileSync(wasm) }).memory;
});

const unhex = (hex: string) => new Uint8Array(Buffer.from(hex, "hex"));
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const bytes = (words: string) => new TextEncoder().encode(words);
const copyFrom = (kind: WrappedCopy["kind"], hex: string): WrappedCopy => ({
  method: vectors.method,
  kind,
  vault: vectors.vault,
  blob: toBase64(unhex(hex)),
});
const flipped = (blob: Uint8Array, at: number) => {
  const changed = blob.slice();
  changed[at]! ^= 1;
  return changed;
};

const OLD = "seven quiet lanterns over the marsh";
const NEW = "a heron waits beside cold water";
const PLACE: Place = {
  collection: "message",
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  parent: "bbbbbbbb-0000-4000-8000-000000000002",
  version: 2,
};

test("opens the fixed vectors with every way to unlock", async () => {
  const { password, passkey, recovery } = vectors;
  const keys = await enterPassword(password.typed, {
    salt: toBase64(unhex(password.salt)),
    kdf: 1,
  });
  expect(keys.signIn).toBe(toBase64(unhex(password.signIn)));

  const ways = [
    [copyFrom("password", password.copy), keys.unlocker],
    [copyFrom("passkey", passkey.copy), await unlocker("passkey", unhex(passkey.prf))],
    [copyFrom("recovery", recovery.copy), await recoveryUnlocker(recovery.code)],
  ] as const;
  for (const [copy, using] of ways) {
    const vault = await openVault(copy, using);
    expect(vault.id).toBe(vectors.vault);
    expect(vault.proof).toBe(toBase64(unhex(vectors.vaultProof)));
    for (const record of vectors.records) {
      const place = record as unknown as Place;
      expect(text(await vault.open(place, unhex(record.blob)))).toBe(record.text);
    }
    for (const { what, id } of vectors.ids) expect(await vault.idFor(what)).toBe(id);
  }
});

test("what shows the key is the same however the vault was opened, and goes with it", async () => {
  const { unlocker } = await newRecoveryCode();
  const { vault, copies, proof } = await createVault([unlocker]);
  expect(vault.proof).toBe(proof);
  expect((await openVault(copies[0]!, unlocker)).proof).toBe(proof);
  const old = await openOldVault(vault.id, await takeOutKey(copies[0]!, unlocker), vault);
  expect(old.proof).toBe(proof);
  expect((await createVault([unlocker])).proof).not.toBe(proof);
  lockAllTabs();
  expect([vault.proof, old.proof]).toEqual([undefined, undefined]);
});

test("a sealed record opens again, and hides its size and its text", async () => {
  const { unlocker } = await newRecoveryCode();
  const { vault, copies } = await createVault([unlocker]);
  const short = await vault.seal(PLACE, bytes("Hm."));
  const long = await vault.seal(PLACE, bytes("The lamp gutters. ".repeat(10)));
  expect(short.length).toBe(133 + 256);
  expect(long.length).toBe(short.length);
  expect(Buffer.from(long).includes("lamp")).toBe(false);
  expect(await vault.seal(PLACE, bytes("Hm."))).not.toEqual(short);

  const again = await openVault(copies[0]!, unlocker);
  expect(text(await again.open(PLACE, short))).toBe("Hm.");
  // The size of a small picture.
  const large = new Uint8Array(300_000).fill(7);
  expect(await again.open(PLACE, await vault.seal(PLACE, large))).toEqual(large);
});

test("altered, moved and relabelled records are refused", async () => {
  const { vault } = await createVault([(await newRecoveryCode()).unlocker]);
  const blob = await vault.seal(PLACE, bytes("Keep the door shut."));
  const damaged = { code: "damaged" };

  const elsewhere: Partial<Place>[] = [
    { id: PLACE.parent! },
    { collection: "memory" },
    { parent: null },
    { parent: PLACE.id },
    { version: 1 },
    { version: 3 },
  ];
  for (const change of elsewhere) {
    await expect(vault.open({ ...PLACE, ...change }, blob)).rejects.toMatchObject(damaged);
  }
  // One place in each part: both key nonces, key, tags, body nonce, body, its tag.
  for (const at of [17, 29, 41, 73, 104, 105, 117, blob.length - 1]) {
    await expect(vault.open(PLACE, flipped(blob, at))).rejects.toMatchObject(damaged);
  }
  await expect(vault.open(PLACE, blob.slice(0, -1))).rejects.toMatchObject(damaged);
  await expect(vault.open(PLACE, blob.slice(0, 20))).rejects.toMatchObject(damaged);
  await expect(vault.open(PLACE, flipped(blob, 0))).rejects.toMatchObject({ code: "unsupported" });
  await expect(vault.open(PLACE, flipped(blob, 1))).rejects.toMatchObject({ code: "other_vault" });

  // Parts of two genuine records cannot be combined into one.
  const other = await vault.seal(PLACE, bytes("Open the window."));
  const mixed = blob.slice();
  mixed.set(other.subarray(105), 105);
  await expect(vault.open(PLACE, mixed)).rejects.toMatchObject(damaged);
});

test("one vault cannot read another, even if the label is changed", async () => {
  const mine = (await createVault([(await newRecoveryCode()).unlocker])).vault;
  const theirs = (await createVault([(await newRecoveryCode()).unlocker])).vault;
  const blob = await mine.seal(PLACE, bytes("Not for you."));
  await expect(theirs.open(PLACE, blob)).rejects.toMatchObject({ code: "other_vault" });
  blob.set(Buffer.from(theirs.id.replaceAll("-", ""), "hex"), 1);
  await expect(theirs.open(PLACE, blob)).rejects.toMatchObject({ code: "damaged" });
});

test("a record version must be one the format can hold", async () => {
  const { vault } = await createVault([(await newRecoveryCode()).unlocker]);
  // 2 ** 32 + 2 would otherwise be bound as version 2.
  for (const version of [0, -1, 1.5, Number.NaN, 2 ** 32 + 2]) {
    await expect(vault.seal({ ...PLACE, version }, bytes("x"))).rejects.toThrow(RangeError);
  }
});

test("a wrong or altered unlock is refused", async () => {
  const [right, wrong] = [await newRecoveryCode(), await newRecoveryCode()];
  const { copies } = await createVault([right.unlocker]);
  const copy = copies[0]!;
  const refused = { code: "wrong_unlock" };
  await expect(openVault(copy, wrong.unlocker)).rejects.toMatchObject(refused);
  const moved = { ...copy, method: crypto.randomUUID() };
  await expect(openVault(moved, right.unlocker)).rejects.toMatchObject(refused);

  const blob = new Uint8Array(Buffer.from(copy.blob, "base64"));
  // Vault id, salt, nonce, key, tag.
  for (const at of [3, 19, 35, 47, 94]) {
    const altered = { ...copy, blob: toBase64(flipped(blob, at)) };
    await expect(openVault(altered, right.unlocker)).rejects.toMatchObject(refused);
  }
  const garbage = { ...copy, blob: "not base64!" };
  await expect(openVault(garbage, right.unlocker)).rejects.toMatchObject({ code: "damaged" });
  await expect(recoveryUnlocker(right.code.slice(1))).rejects.toMatchObject({
    code: "recovery_code",
  });
});

test("an old password still opens its copy after a reset", async () => {
  const old = await newPassword(OLD);
  const { vault, copies } = await createVault([old.unlocker]);
  const blob = await vault.seal(PLACE, bytes("From before."));

  const now = await newPassword(NEW);
  expect(now.salt).not.toBe(old.salt);
  const refused = { code: "wrong_unlock" };
  await expect(openVault(copies[0]!, now.unlocker)).rejects.toMatchObject(refused);

  const opener = await oldPasswordUnlocker(OLD, copies[0]!.blob);
  const added = await addUnlocker(copies[0]!, opener, now.unlocker);
  expect(added.vault).toBe(vault.id);
  const reopened = await openVault(added, now.unlocker);
  expect(text(await reopened.open(PLACE, blob))).toBe("From before.");
}, 20_000);

test("bad salts and unknown hash settings are refused", async () => {
  await expect(enterPassword("long enough to try", { salt: "AAAA", kdf: 1 })).rejects.toMatchObject(
    { code: "damaged" },
  );
  const salt = toBase64(new Uint8Array(16));
  // 257 and 1.9 would reach the core as 1.
  for (const kdf of [0, 2, 257, 1.9, 2 ** 32 + 1]) {
    await expect(enterPassword("long enough to try", { salt, kdf })).rejects.toMatchObject({
      code: "unsupported",
    });
  }
});

test("only known passkey fields are sent, never the unlock secret", async () => {
  const secret = new Uint8Array(32).fill(0xab);
  const results = { prf: { enabled: true, results: { first: secret.buffer } } };
  let flags = 0x05;
  const credential = {
    id: "-_-_",
    rawId: new Uint8Array([251, 255, 191]).buffer,
    type: "public-key",
    authenticatorAttachment: "platform",
    response: {
      clientDataJSON: new TextEncoder().encode("{}").buffer,
      // A view into something longer. Only its own part may be sent.
      attestationObject: new Uint8Array([9, 1, 2, 9]).subarray(1, 3),
      getAuthenticatorData: () => new Uint8Array(37).fill(flags, 32, 33).buffer,
      somethingNew: secret.buffer,
    },
    getClientExtensionResults: () => results,
    // As with 1Password in Chrome.
    toJSON: () => {
      throw new TypeError("Illegal invocation");
    },
    somethingNew: secret.buffer,
  } as unknown as PublicKeyCredential;
  const { json, unlocker } = await readPasskey(credential);
  expect(unlocker?.kind).toBe("passkey");
  // Present, but nobody checked a fingerprint, face or PIN.
  flags = 0x01;
  expect((await readPasskey(credential)).unlocker).toBeUndefined();
  expect(json).toEqual({
    id: "-_-_",
    rawId: "-_-_",
    type: "public-key",
    response: { clientDataJSON: "e30", attestationObject: "AQI", transports: [] },
  });
  expect(JSON.stringify(json)).not.toContain(toBase64(secret).slice(0, 12));
});

test("weak passwords cannot lock a vault", async () => {
  const weak = [
    "thirteen chrs",
    "aaaaaaaaaaaaaa",
    "password123456",
    "qwertyuiopasdf",
    " ".repeat(14),
    // Characters nobody can see, alone and as filling.
    "\u200d\u2060\u200b\ufeff".repeat(5),
    `password1${"\u200b\u2060".repeat(8)}`,
  ];
  for (const password of weak) {
    expect(await passwordStrength(password)).toMatchObject({ strong: false });
    await expect(newPassword(password)).rejects.toMatchObject({ code: "weak_password" });
  }
  expect(await passwordStrength(OLD)).toMatchObject({ strong: true, tooShort: false, share: 1 });

  // The person's own words count as easy to guess.
  const own = "marigold.thistlewood";
  const personal = ["marigold.thistlewood@example.com"];
  expect((await passwordStrength(own, personal)).share).toBeLessThan(
    (await passwordStrength(own)).share,
  );
  await expect(newPassword(own, personal)).rejects.toMatchObject({ code: "weak_password" });
});

test("a password that skipped the check cannot lock a vault", async () => {
  const refused = { code: "weak_password" };
  const salt = toBase64(new Uint8Array(16));
  const entered = await enterPassword("aaaaaaaaaaaaaa", { salt, kdf: 1 });
  await expect(createVault([entered.unlocker])).rejects.toMatchObject(refused);
  const recovery = await newRecoveryCode();
  const { copies } = await createVault([recovery.unlocker]);
  await expect(
    addUnlocker(copies[0]!, recovery.unlocker, entered.unlocker),
  ).rejects.toMatchObject(refused);
}, 20_000);

test("an open vault never holds a key that can be read", async () => {
  const { unlocker } = await newRecoveryCode();
  const { copies } = await createVault([unlocker]);
  const made: CryptoKey[] = [];
  const { deriveKey, unwrapKey } = crypto.subtle;
  const spies = [
    vi.spyOn(crypto.subtle, "deriveKey").mockImplementation(async (...args) => {
      const key = await deriveKey.apply(crypto.subtle, args);
      made.push(key);
      return key;
    }),
    vi.spyOn(crypto.subtle, "unwrapKey").mockImplementation(async (...args) => {
      const key = await unwrapKey.apply(crypto.subtle, args);
      made.push(key);
      return key;
    }),
  ];
  const vault = await openVault(copies[0]!, unlocker);
  spies.forEach((spy) => spy.mockRestore());
  // The wrapping key, the vault key and the two keys from it.
  expect(made).toHaveLength(4);
  expect(made.map((key) => key.extractable)).toEqual([false, false, false, false]);

  // It cannot encrypt, because AES-GCM answers would help forge records later.
  expect(made.map((key) => key.usages)).toContainEqual(["sign"]);

  const readable = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
  ]);
  const closed = made.at(-1)!;
  expect(() => new OpenVault(vault.id, { browser: readable, session: closed })).toThrow();
  expect(() => new OpenVault(vault.id, { browser: closed, session: readable })).toThrow();
});

test("nonces and salts are never used twice", async () => {
  const { unlocker } = await newRecoveryCode();
  const first = await newPassword(OLD);
  const second = await newPassword(OLD);
  expect(first.salt).not.toBe(second.salt);

  const { vault, copies } = await createVault([unlocker, unlocker, first.unlocker]);
  const parts = copies.map(({ blob }) => Buffer.from(blob, "base64").toString("hex"));
  const cut = (hex: string, from: number, to: number) => hex.slice(from * 2, to * 2);
  const salts = parts.map((hex) => cut(hex, 19, 35));
  const nonces = parts.map((hex) => cut(hex, 35, 47));
  for (const content of ["same", "same"]) {
    const hex = Buffer.from(await vault.seal(PLACE, bytes(content))).toString("hex");
    nonces.push(cut(hex, 17, 29), cut(hex, 29, 41), cut(hex, 105, 117));
  }
  expect(new Set(salts).size).toBe(3);
  expect(new Set(nonces).size).toBe(9);
}, 20_000);

test("locking takes the keys from every vault and tells the screens", async () => {
  const { unlocker } = await newRecoveryCode();
  const { vault, copies } = await createVault([unlocker]);
  const blob = await vault.seal(PLACE, bytes("Mind the step."));
  const heard = vi.fn();
  const stop = onLock(heard);
  lockAllTabs();
  stop();
  expect(heard).toHaveBeenCalled();
  expect(vault.locked).toBe(true);
  await expect(vault.open(PLACE, blob)).rejects.toMatchObject({ code: "locked" });
  await expect(vault.seal(PLACE, blob)).rejects.toMatchObject({ code: "locked" });
  const again = await openVault(copies[0]!, unlocker);
  expect(text(await again.open(PLACE, blob))).toBe("Mind the step.");
});

test("text and recovery codes do not linger in the core's memory", async () => {
  const lingers = (words: string | Uint8Array) =>
    Buffer.from(memory.buffer).includes(Buffer.from(words as string));
  const recovery = await newRecoveryCode();
  expect(lingers(recovery.code.slice(8))).toBe(false);
  const typed = recoverySecret(recovery.code);
  expect(lingers(recovery.code.slice(8))).toBe(false);
  expect(lingers(typed.slice(8))).toBe(false);

  const { vault } = await createVault([recovery.unlocker]);
  // Freed memory is reused from the front, so look at the middle.
  const words = "The orchard gate was open again. ".repeat(20);
  const blob = await vault.seal(PLACE, bytes(words));
  expect(lingers(words.slice(100, 300))).toBe(false);
  expect(text(await vault.open(PLACE, blob))).toBe(words);
  expect(lingers(words.slice(100, 300))).toBe(false);
});

test("a lock that comes while a vault is opening still counts", async () => {
  const { unlocker } = await newRecoveryCode();
  const { copies } = await createVault([unlocker]);
  for (const open of [() => openVault(copies[0]!, unlocker), () => createVault([unlocker])]) {
    const opening = open();
    lockAllTabs();
    await expect(opening).rejects.toMatchObject({ code: "locked" });
  }
});

test("locking one person's vault leaves another's open", async () => {
  const [ada, ben] = [await newRecoveryCode(), await newRecoveryCode()];
  const { vault: hers } = await createVault([ada.unlocker]);
  const { vault: his } = await createVault([ben.unlocker]);
  lockAllTabs([hers.id]);
  expect([hers.locked, his.locked]).toEqual([true, false]);
});

test("a dropped unlocker opens nothing", async () => {
  const { unlocker } = await newRecoveryCode();
  const { copies } = await createVault([unlocker]);
  dropUnlocker(unlocker);
  await expect(openVault(copies[0]!, unlocker)).rejects.toMatchObject({ code: "locked" });
});

test("the same words give the same id with the same key only", async () => {
  const { unlocker } = await newRecoveryCode();
  const first = await createVault([unlocker]);
  const id = await first.vault.idFor("own a b");
  expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(await first.vault.idFor("own a b")).toBe(id);
  expect(await first.vault.idFor("own a c")).not.toBe(id);
  const second = await createVault([unlocker]);
  expect(await second.vault.idFor("own a b")).not.toBe(id);
});
