// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { playPlain } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const words = (text: string) => ({ kind: "message" as const, seed: crypto.randomUUID(), content: { text } });

test("a message taken away by the host from before somebody came is no gap for them", async () => {
  const { host, letIn, rekey, server, record } = await playPlain();
  const [first, second] = await host.write([words("one"), words("two")]);
  await rekey();
  const una = await letIn("Una");
  await host.write([words("three")]);
  await host.write([{ kind: "message", id: second!, content: undefined }]);
  // And one that the server emptied, as when somebody leaves.
  const known = record.records.get(first!)!;
  record.records.set(first!, { ...known, blob: null, version: 2, seq: ++record.seq });
  await una.pull();
  expect(una.messages().map(({ content }) => content)).toEqual([{ text: "three" }]);
  expect(una.messages().some(({ id }) => una.isGapBefore(id))).toBe(false);
  await host.pull();
  expect(host.messages().map(({ state }) => state)).toEqual(["emptied", "removed", "open"]);
  expect(server.sent.length).toBeGreaterThan(0);
});

test("a gap shows at the very beginning, in the middle and after a new key", async () => {
  for (const missing of [0, 1, 2]) {
    const { host, letIn, rekey, server } = await playPlain();
    const tom = await letIn("Tom");
    const ids: string[] = [];
    ids.push(...(await host.write([words("one")])));
    ids.push(...(await host.write([words("two")])));
    await rekey();
    ids.push(...(await host.write([words("three")])), ...(await host.write([words("four")])));
    server.hide = (account, one) => (account === "Tom" && one.id === ids[missing] ? undefined : one);
    await tom.refresh();
    await tom.pull();
    expect(tom.messages().filter(({ id }) => tom.isGapBefore(id)).map(({ id }) => id)).toEqual([ids[missing + 1]]);
  }
});

test("messages in another order show as a gap", async () => {
  const { host, letIn, record } = await playPlain();
  const tom = await letIn("Tom");
  const [one, two] = await host.write([words("one"), words("two"), words("three")]);
  const [a, b] = [record.records.get(one!)!, record.records.get(two!)!];
  record.records.set(a.id, { ...a, place: b.place }).set(b.id, { ...b, place: a.place });
  await tom.pull();
  expect(tom.messages().some(({ id }) => tom.isGapBefore(id))).toBe(true);
});

test("an older version never comes back, and nobody writes in somebody else's name", async () => {
  const { host, letIn, record } = await playPlain();
  const tom = await letIn("Tom");
  const [id] = await host.write([words("one")]);
  const old = record.records.get(id!)!;
  await host.write([{ kind: "message", id: id!, content: { text: "one, better" } }]);
  await tom.pull();
  record.records.set(id!, { ...old, seq: ++record.seq });
  await tom.pull();
  expect(tom.get(id!)?.content).toEqual({ text: "one, better" });
  // Not even with a server that takes it.
  await expect(tom.write([{ kind: "message", id: id!, content: { text: "mine" } }])).rejects.toThrow();
  const seed = "x";
  const [mine] = await tom.write([{ kind: "message", seed, content: { text: "me" } }]);
  record.records.set(mine!, { ...record.records.get(mine!)!, author: host.player });
  const again = await letIn("Una", "from the beginning");
  await again.pull();
  expect(again.get(mine!)?.author).toBe(tom.player);
});

test("what is for one player is given to nobody else, and nobody notices", async () => {
  const { host, letIn, server } = await playPlain();
  const [tom, una] = [await letIn("Tom"), await letIn("Una", "from the beginning")];
  await host.write([words("one")]);
  await Promise.all([tom.pull(), una.pull()]);
  const before = JSON.stringify(await server.as("Una").changes({ story: host.seat.story, private: false, since: 0 }));
  await host.write([{ kind: "ledger", seed: "s", only: tom.player, content: { secret: "a key in the boot" } }]);
  await tom.pull();
  expect(tom.all("ledger")).toMatchObject([{ state: "open", content: { secret: "a key in the boot" } }]);
  const after = JSON.stringify(await server.as("Una").changes({ story: host.seat.story, private: false, since: 0 }));
  expect(after).toBe(before);
  await una.pull();
  expect(una.all("ledger")).toEqual([]);
});
