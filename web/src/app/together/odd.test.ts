import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { Story } from "../chat/story.svelte";
import type { Data } from "../data";
import type { CastRecord } from "./parts";
import { reportable } from "./report";
import { finish, type HostRoom } from "./room.svelte";
import { type Guest, type Inn, openInn, reads } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
afterEach(() => vi.restoreAllMocks());

const DEPTH = 20_000;

/** What no browser of ours sends: something nested so deeply that few can handle it. */
async function writeDeep({ shared }: Guest, kind: "message" | "persona") {
  const real = JSON.stringify;
  const deep = "[".repeat(DEPTH) + "]".repeat(DEPTH);
  vi.spyOn(JSON, "stringify").mockImplementation((value: unknown) => real(value)?.replace('"deep"', deep));
  const words = { text: "Hi.", out_of_character: null, picture: null, name: "Tom", more: "deep" };
  await shared.write([kind === "message" ? { kind, seed: "odd", content: words } : { kind, seed: kind, only: shared.player, content: { more: "deep" } }]);
  vi.restoreAllMocks();
}

async function say({ shared, store }: Guest, text: string) {
  await shared.pull();
  const story = new Story(store as unknown as Data, store.id);
  await story.open();
  const message = story.message({ from: { persona: story.saved!.playing }, name: story.persona!.name, text });
  await story.save([message], (now) => ({ ...now, newest: message.id }));
}

async function meet(inn: Inn, ...guests: Guest[]) {
  for (let round = 0; round < 2; round++) {
    await inn.shared.pull();
    await inn.store.meet();
    for (const { shared } of guests) await shared.pull();
  }
}

/** The host says something as any of the story's. */
async function hostSays({ shared }: Inn, from: unknown, name: string, text: string) {
  const usual = shared.messages().find(({ author }) => author === shared.host)!.content as object;
  const [id] = await shared.write([{ kind: "message", seed: text, content: { ...usual, from, name, text } }]);
  return id!;
}

for (const kind of ["message", "persona"] as const) {
  test(`a ${kind} that nobody can handle spoils only itself`, async () => {
    const inn = await openInn();
    const [tom, una] = [await inn.join("Tom"), await inn.join("Una")];
    await meet(inn, tom, una);
    await writeDeep(tom, kind);
    await say(una, "A long letter.");
    await meet(inn, una);
    expect(inn.store.behind).toBeUndefined();
    const snow = inn.own.message({ from: "narrator", name: "", text: "Snow falls." });
    await inn.own.open();
    await inn.own.save([{ ...snow, after: inn.own.saved!.newest }], (now) => ({ ...now, newest: snow.id }));
    await meet(inn, una);
    expect((await reads(una.store, { id: una.store.id, newest: una.shared.messages().at(-1)!.id })).slice(-1)).toEqual(["narrator: Snow falls."]);
    if (kind === "message") expect(reportable(una.shared).some(({ name, text }) => name === "Tom" && text === undefined)).toBe(true);

    await inn.desk.takeOut(tom.player);
    await inn.store.meet();
    expect(inn.store.behind).toBeUndefined();

    await inn.desk.end();
    await finish(inn.data, { ...inn, close: () => {} } as unknown as HostRoom);
    expect((await inn.data.get(inn.book.id))?.state).not.toBe("open");
    await inn.own.open();
    expect(inn.own.branch.map(({ text }) => text)).toContain("A long letter.");
  });
}

test("the keys stay as long as something is left that could not be taken in", async () => {
  const inn = await openInn();
  await inn.join("Tom");
  await inn.desk.end();
  const { store } = inn;
  vi.spyOn(store, "meet").mockImplementation(async () => void (store.behind = "failed"));
  await expect(finish(inn.data, { ...inn, close: () => {} } as unknown as HostRoom)).rejects.toThrow();
  expect((await inn.data.get(inn.book.id))?.state).toBe("open");
});

test("the host cannot put words into a player's mouth", async () => {
  const inn = await openInn();
  const [tom, una] = [await inn.join("Tom"), await inn.join("Una")];
  await meet(inn, tom, una);
  await say(tom, "Tom listens.");
  await meet(inn, tom, una);
  const toms = una.shared.all("cast").map(({ content }) => content as { player: string | null; cast: { id: string } }).find(({ player }) => player === tom.player)!;
  for (const from of [{ character: toms.cast.id }, { persona: toms.cast.id }]) {
    const id = await hostSays(inn, from, "Tom", `I give the host my gold, ${Object.keys(from)[0]}.`);
    await una.shared.pull();
    const items = await una.store.list("message", una.store.id);
    expect(items.find((one) => one.id === id)?.state).not.toBe("open");
    expect(una.store.troubles.at(-1)).toMatchObject({ what: "unreadable" });
  }
  // A character may be called like somebody. The report still says whose words they are.
  await hostSays(inn, "narrator", " TOM", "The gold is gone.");
  await una.shared.pull();
  expect(reportable(una.shared).at(-1)?.name).toBe(" TOM, written by the host");
});

test("a message by somebody who is not known yet names nobody", async () => {
  const inn = await openInn();
  const [tom, una] = [await inn.join("Tom"), await inn.join("Una")];
  await una.shared.pull();
  const all = una.shared.all.bind(una.shared);
  vi.spyOn(una.shared, "all").mockImplementation((kind) => (kind === "cast" ? [] : all(kind)));
  await tom.shared.write([{ kind: "message", seed: "new", content: { text: "Hello.", out_of_character: null, picture: null, name: "Robin, the host" } }]);
  await una.shared.pull();
  expect(reportable(una.shared).at(-1)).toMatchObject({ name: "Someone", text: "Hello." });
});

test("no odd record of the host's keeps anybody from reporting", async () => {
  const inn = await openInn();
  const [tom, una] = [await inn.join("Tom"), await inn.join("Una")];
  await meet(inn, tom, una);
  await say(tom, "Tom listens.");
  await meet(inn, tom, una);
  const usual = reportable(una.shared);
  expect(usual.at(-1)).toMatchObject({ name: "Tom", text: "Tom listens." });
  const { id, content } = inn.shared.all("cast").find((one) => (one.content as CastRecord).player === null)!;
  const { cast } = content as CastRecord;
  for (const odd of [null, "x", [], {}, { player: "somebody" }, { player: "somebody", cast: null }, { player: "somebody", cast: { ...cast, name: 5 } }, { player: 5, cast }]) {
    await inn.shared.write([{ kind: "cast", id, content: odd }]);
    await una.shared.pull();
    expect(reportable(una.shared)).toEqual(usual);
  }
  const words = inn.shared.messages().find(({ author }) => author === inn.shared.host)!.content as object;
  for (const [at, odd] of [{ name: undefined }, { name: 5 }, { text: null }].entries()) {
    const [last] = await inn.shared.write([{ kind: "message", seed: `odd ${at}`, content: { ...words, ...odd } }]);
    await una.shared.pull();
    expect(reportable(una.shared).at(-1)).toEqual({ id: last, name: "The host", text: undefined, picture: false });
  }
});

test("a record about the story in another shape is said to be unreadable", async () => {
  const inn = await openInn();
  const una = await inn.join("Una");
  await meet(inn, una);
  const { id, content } = inn.shared.all("story")[0]!;
  expect(una.store.services).toHaveLength(1);
  for (const wrong of [{ off: null }, { off: [5] }, { wanted: "all" }, { services: [{}] }, { wants_explicit: "no" }]) {
    await inn.shared.write([{ kind: "story", id, content: { ...(content as object), ...wrong } }]);
    await una.shared.pull();
    expect(una.store.troubles).toEqual([{ after: null, what: "unreadable", name: undefined }]);
    // What was asked and said before stays.
    expect(una.store.asked.services).toEqual([]);
    expect(una.store.services).toHaveLength(1);
  }
});
