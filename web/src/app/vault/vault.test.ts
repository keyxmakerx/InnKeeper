// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeAll, expect, test, vi } from "vitest";
import vectors from "../../../../crates/inn-vault/tests/vectors.json";
import { initSync, passwordRoot } from "../../wasm/inn_wasm";
import { checked } from "./core";
import {
  addUnlocker,
  createVault,
  enterPassword,
  newPassword,
  newRecoveryCode,
  oldPasswordUnlocker,
  openVault,
  type Place,
  readPasskey,
  recoveryUnlocker,
  toBase64,
  type WrappedCopy,
} from "./index";
import type { HashRequest } from "./passwordHash";
import { unlocker } from "./unlocker";

// There is no web worker here. The browser test covers the real one.
vi.mock("./passwordHash", () => ({
  hashPassword: async ({ password, salt, kdf }: HashRequest) =>
    checked(() => passwordRoot(password, salt, kdf)),
}));

beforeAll(() => {
  const wasm = new URL("../../wasm/inn_wasm_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(wasm) });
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
    for (const record of vectors.records) {
      const place = record as unknown as Place;
      expect(text(await vault.open(place, unhex(record.blob)))).toBe(record.text);
    }
  }
});

test("a sealed record opens again, and hides its size and its text", async () => {
  const { unlocker } = await newRecoveryCode();
  const { vault, copies } = await createVault([unlocker]);
  const short = await vault.seal(PLACE, bytes("Hm."));
  const long = await vault.seal(PLACE, bytes("The lamp gutters. ".repeat(10)));
  expect(short.length).toBe(105 + 256);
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
  // One place in each part: key nonce, key, its tag, body nonce, body, its tag.
  for (const at of [17, 29, 76, 77, 89, blob.length - 1]) {
    await expect(vault.open(PLACE, flipped(blob, at))).rejects.toMatchObject(damaged);
  }
  await expect(vault.open(PLACE, blob.slice(0, -1))).rejects.toMatchObject(damaged);
  await expect(vault.open(PLACE, blob.slice(0, 20))).rejects.toMatchObject(damaged);
  await expect(vault.open(PLACE, flipped(blob, 0))).rejects.toMatchObject({ code: "unsupported" });
  await expect(vault.open(PLACE, flipped(blob, 1))).rejects.toMatchObject({ code: "other_vault" });

  // Parts of two genuine records cannot be combined into one.
  const other = await vault.seal(PLACE, bytes("Open the window."));
  const mixed = blob.slice();
  mixed.set(other.subarray(77), 77);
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
  const old = await newPassword("an old made-up passphrase");
  const { vault, copies } = await createVault([old.unlocker]);
  const blob = await vault.seal(PLACE, bytes("From before."));

  const now = await newPassword("a new made-up passphrase");
  expect(now.salt).not.toBe(old.salt);
  const refused = { code: "wrong_unlock" };
  await expect(openVault(copies[0]!, now.unlocker)).rejects.toMatchObject(refused);

  const opener = await oldPasswordUnlocker("an old made-up passphrase", copies[0]!.blob);
  const added = await addUnlocker(copies[0]!, opener, now.unlocker);
  expect(added.vault).toBe(vault.id);
  const reopened = await openVault(added, now.unlocker);
  expect(text(await reopened.open(PLACE, blob))).toBe("From before.");
}, 20_000);

test("short passwords and unknown hash settings are refused", async () => {
  await expect(newPassword("thirteen chrs")).rejects.toMatchObject({ code: "password_too_short" });
  await expect(enterPassword("long enough to try", { salt: "AAAA", kdf: 1 })).rejects.toMatchObject(
    { code: "damaged" },
  );
  const setup = { salt: toBase64(new Uint8Array(16)), kdf: 0 };
  await expect(enterPassword("long enough to try", setup)).rejects.toMatchObject({
    code: "unsupported",
  });
});

test("only known passkey fields are sent, never the unlock secret", async () => {
  const secret = new Uint8Array(32).fill(0xab);
  const results = { prf: { enabled: true, results: { first: secret.buffer } } };
  const credential = {
    getClientExtensionResults: () => results,
    toJSON: () => ({
      id: "made-up",
      rawId: "made-up",
      type: "public-key",
      authenticatorAttachment: "platform",
      response: { clientDataJSON: "e30" },
      clientExtensionResults: { prf: { results: { first: toBase64(secret) } } },
      somethingNew: toBase64(secret),
    }),
  } as unknown as PublicKeyCredential;
  const { json, unlocker } = await readPasskey(credential);
  expect(unlocker?.kind).toBe("passkey");
  expect(Object.keys(json).sort()).toEqual([
    "authenticatorAttachment",
    "id",
    "rawId",
    "response",
    "type",
  ]);
  expect(JSON.stringify(json)).not.toContain(toBase64(secret).slice(0, 12));
});
