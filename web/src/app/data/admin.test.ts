// @vitest-environment node
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { passwordRoot } from "../../wasm/inn_wasm";
import { newPassword } from "../vault";
import type { HashRequest } from "../vault/passwordHash";
import { Device, loadVault, rows, TestServer } from "./testing";

// There is no web worker here, so the same hash runs directly.
vi.mock("../vault/passwordHash", () => ({
  hashPassword: async ({ password, salt, kdf }: HashRequest) => passwordRoot(password, salt, kdf),
}));

let server: TestServer;

beforeAll(async () => {
  server = await TestServer.start();
}, 300_000);
afterAll(() => server.stop());

/** The ways readable text could end up in a file. */
function disguises(text: string): Buffer[] {
  const bytes = Buffer.from(text);
  // Base64 depends on where the text starts, so try all three and leave out the
  // characters that neighbouring bytes would change.
  const base64 = [0, 1, 2].map((shift) => {
    const encoded = Buffer.concat([Buffer.alloc(shift), bytes]).toString("base64");
    return encoded.replace(/=+$/, "").slice(shift && 4, -2);
  });
  return [
    bytes,
    Buffer.from(text, "utf16le"),
    Buffer.from(bytes.toString("hex")),
    Buffer.from(bytes.toString("hex").toUpperCase()),
    ...base64.map((encoded) => Buffer.from(encoded)),
  ];
}

/** Which texts someone finds who copies everything the server keeps. */
function readable(texts: string[]): string[] {
  const files = readdirSync(server.dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name)));
  return texts.filter((text) =>
    disguises(text).some((needle) => files.some((file) => file.includes(needle))),
  );
}

test("an admin with the database cannot read what a user wrote", async () => {
  loadVault();
  const password = "copper lantern drifting seventeen";
  const keys = await newPassword(password);
  const person = await server.signUp(keys);
  const device = await Device.open(person);
  const { data } = device;
  const texts = {
    title: "The lantern festival",
    message: "Wren hides the brass key",
    edited: "Wren hides the copper key",
    deleted: "Osric burns the old letter",
    character: "Ilse, keeper of the orchard",
    apiKey: "sk-made-up-key-for-this-test",
    picture: "a picture of the night ferry",
  };
  // What opens the vault, or signs in, must not be there either.
  const secrets = [password, person.recoveryCode, keys.signIn];

  const chat = await data.save({ collection: "chat", content: { title: texts.title } });
  const place = { collection: "message", parent: chat } as const;
  const message = await data.save({ ...place, content: { text: texts.message } });
  const gone = await data.save({ ...place, content: { text: texts.deleted } });
  await data.save({ collection: "character", content: { name: texts.character } });
  await data.save({ collection: "provider", content: { key: texts.apiKey } });
  const picture = await data.savePicture(chat, new TextEncoder().encode(texts.picture));
  await data.sync();
  await data.save({ ...place, id: message, content: { text: texts.edited } });
  await data.remove(gone);
  await data.sync();

  // It all arrived: another browser with the key can read it.
  expect(await data.unsent()).toBe(0);
  expect(new TextDecoder().decode(await data.loadPicture(picture))).toBe(texts.picture);

  expect(readable([...Object.values(texts), ...secrets])).toEqual([]);

  // The browser's own copy is encrypted too.
  const kept = JSON.stringify([
    await rows(device.storage, "confirmed"),
    await rows(device.storage, "pending"),
  ]);
  expect(kept).toContain(message);
  for (const text of Object.values(texts)) {
    for (const needle of disguises(text)) expect(kept).not.toContain(needle.toString("latin1"));
  }
  data.close();

  // The search itself works: it finds the text once any one form of it leaks.
  const leaks = [
    `before ${texts.message} after`,
    Buffer.from(texts.message, "utf16le"),
    Buffer.from(texts.message).toString("hex"),
    ...["", "1", "12"].map((start) => Buffer.from(`${start}${texts.message}!`).toString("base64")),
  ];
  for (const leak of leaks) {
    writeFileSync(join(server.dir, "leak"), leak);
    expect(readable(Object.values(texts))).toEqual([texts.message]);
  }
});
