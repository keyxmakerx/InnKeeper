import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { beforeAll, beforeEach, expect, test } from "vitest";
import example from "../../../../crates/inn-vault/tests/share.json";
import { initSync, padContent } from "../../wasm/inn_wasm";
import { toBase64 } from "./bytes";
import {
  openShare,
  readShareLink,
  sealShare,
  shareFinder,
  shareLink,
  takeShareFromAddress,
} from "./share";

beforeAll(() => {
  // The page environment for these tests has an address bar but no WebCrypto.
  if (!crypto.subtle) Object.defineProperty(globalThis, "crypto", { value: webcrypto });
});
beforeEach(() => history.replaceState(null, "", "/"));

const unhex = (hex: string) => Uint8Array.from(Buffer.from(hex, "hex"));
const linkText = (hex: string) => Buffer.from(hex, "hex").toString("base64url");
const secret = linkText(example.secret);
const damaged = { code: "damaged" };

test("opens the fixed example", async () => {
  expect(await shareFinder(secret)).toBe(toBase64(unhex(example.find)));
  const opened = await openShare(secret, unhex(example.blob));
  expect(Buffer.from(opened).toString()).toBe(example.text);
});

test("refuses copies that decrypt but are not as they should be", async () => {
  for (const [name, blob] of Object.entries(example.refused)) {
    await expect(openShare(secret, unhex(blob)), name).rejects.toMatchObject(damaged);
  }
});

test("a new share opens with its own secret only", async () => {
  const content = Uint8Array.from(Buffer.from("A map of the old harbour."));
  const [one, two] = [await sealShare(content), await sealShare(content)];
  expect(Buffer.from(await openShare(one.secret, one.blob))).toEqual(Buffer.from(content));
  await expect(openShare(two.secret, one.blob)).rejects.toMatchObject(damaged);

  // Nothing links two shares of the same thing, and the size hides the length.
  expect(two.secret).not.toBe(one.secret);
  expect(two.findHash).not.toBe(one.findHash);
  expect(Buffer.from(two.blob).subarray(33, 45)).not.toEqual(Buffer.from(one.blob).subarray(33, 45));
  expect(one.blob.length).toBe(45 + 256 + 16);
  expect(Buffer.from(one.blob).includes("harbour")).toBe(false);

  const find = Buffer.from(await shareFinder(one.secret), "base64");
  const hash = await crypto.subtle.digest("SHA-256", Uint8Array.from(find));
  expect(toBase64(new Uint8Array(hash))).toBe(one.findHash);
});

test("altered, cut and lengthened copies are refused", async () => {
  const good = unhex(example.blob);
  // Check value, nonce, content, tag.
  for (const at of [1, 32, 33, 44, 45, good.length - 1]) {
    const changed = good.slice();
    changed[at]! ^= 1;
    await expect(openShare(secret, changed), `${at}`).rejects.toMatchObject(damaged);
  }
  const longer = Uint8Array.from([...good, 0]);
  for (const other of [new Uint8Array(0), good.slice(0, 40), good.slice(0, -1), longer]) {
    await expect(openShare(secret, other)).rejects.toMatchObject(damaged);
  }
  const newer = good.slice();
  newer[0] = 0x32;
  await expect(openShare(secret, newer)).rejects.toMatchObject({ code: "unsupported" });
});

test("sizes go up in the same steps as records", async () => {
  initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") });
  for (const length of [0, 252, 253, 65_532, 65_533, 200_000]) {
    const { blob } = await sealShare(new Uint8Array(length));
    expect(blob.length - 45 - 16).toBe(padContent(new Uint8Array(length)).length);
  }
});

test("a link carries the secret after the #, and nothing else is taken for one", () => {
  const link = shareLink("https://inn.example", secret);
  expect(link).toBe(`https://inn.example/#share=${secret}`);
  expect(new URL(link).pathname + new URL(link).search).toBe("/");
  expect(readShareLink(` ${link}\n`)).toBe(secret);
  // The last letter could be written four ways. Only one is right.
  const twin = secret.slice(0, -1) + String.fromCharCode(secret.charCodeAt(42) + 1);
  for (const wrong of ["", "https://inn.example/", link.slice(0, -1), `${link}A`, twin]) {
    expect(readShareLink(wrong), wrong).toBeUndefined();
    expect(readShareLink(`#share=${wrong}`), wrong).toBeUndefined();
  }
});

test("the secret leaves the address bar without a new entry in the history", () => {
  const before = history.length;
  history.replaceState(null, "", `/?from=tests#share=${secret}`);
  expect(takeShareFromAddress()).toBe(secret);
  expect(location.href).not.toContain("share");
  expect(location.search).toBe("?from=tests");
  expect(history.length).toBe(before);
  expect(takeShareFromAddress()).toBeUndefined();

  history.replaceState(null, "", `${location.origin}//name/x#share=${secret}`);
  expect(takeShareFromAddress()).toBe(secret);
  expect(location.href).toBe(`${location.origin}//name/x`);

  history.replaceState(null, "", "/#share=broken");
  expect(takeShareFromAddress()).toBeUndefined();
  expect(location.hash).toBe("");
  history.replaceState(null, "", "/#chapter-2");
  expect(takeShareFromAddress()).toBeUndefined();
  expect(location.hash).toBe("#chapter-2");
});
