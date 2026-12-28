import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { Playing } from "../chat/playing.svelte";
import { playInn, pretendData } from "../chat/testing";
import { LONGEST_LEVEL, OwnLevels, readLevels, saveLevel } from "./levels.svelte";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const content = { about: "levels", form: 1, sfw: "", nsfw: "", edge: "" };

test("one level is written, and the others stay", async () => {
  const { data } = pretendData();
  expect(await readLevels(data)).toEqual({ sfw: "", nsfw: "", edge: "" });
  await saveLevel(data, "sfw", "Long walks.");
  await saveLevel(data, "edge", "Old houses.");
  expect(await readLevels(data)).toEqual({ sfw: "Long walks.", nsfw: "", edge: "Old houses." });
  await saveLevel(data, "sfw", "x".repeat(LONGEST_LEVEL + 5));
  expect((await readLevels(data)).sfw).toHaveLength(LONGEST_LEVEL);
  expect(await data.list("settings")).toHaveLength(1);
});

test("what does not open is empty, and nothing older is taken in its place", async () => {
  const { data, store } = pretendData();
  // From the copy of another account.
  await data.save({ collection: "settings", content: { ...content, sfw: "From a copy." } });
  expect((await readLevels(data)).sfw).toBe("From a copy.");
  await saveLevel(data, "sfw", "");
  expect((await readLevels(data)).sfw).toBe("");

  await saveLevel(data, "sfw", "Mine.");
  const id = await data.idFor("levels");
  store.items.set(id, { ...store.items.get(id)!, state: "locked" } as never);
  expect(await readLevels(data)).toEqual({ sfw: "", nsfw: "", edge: "" });
});

test("what a newer InnKeeper wrote is not used, and not written over", async () => {
  const { data } = pretendData();
  const newer = { ...content, form: 2, sfw: "Long walks." };
  await data.save({ id: await data.idFor("levels"), collection: "settings", content: newer });
  expect((await readLevels(data)).sfw).toBe("");
  await expect(saveLevel(data, "sfw", "Mine.")).rejects.toThrow();
  const [kept] = await data.list("settings");
  expect(kept).toMatchObject({ content: newer });
  await data.save({ id: await data.idFor("levels"), collection: "settings", content: { ...content, sfw: 7, nsfw: null } });
  expect(await readLevels(data)).toEqual({ sfw: "", nsfw: "", edge: "" });
});

test("what is typed is saved by itself, also when the page goes at once", async () => {
  const { data, store } = pretendData();
  const own = new OwnLevels(data);
  await own.loaded;
  own.write("nsfw", "Long");
  own.write("nsfw", "Long walks.");
  expect(own.isWaiting).toBe(true);
  // Something else that is saved meanwhile takes nothing back.
  await saveLevel(data, "sfw", "From another device.");
  await own.loaded;
  expect(own.notes).toEqual({ sfw: "From another device.", nsfw: "Long walks.", edge: "" });
  own.close();
  await vi.waitFor(async () =>
    expect(await readLevels(data)).toEqual({ sfw: "From another device.", nsfw: "Long walks.", edge: "" }),
  );

  const next = new OwnLevels(data);
  await next.loaded;
  store.fails = true;
  next.write("edge", "Old houses.");
  await next.flush();
  expect([next.unsaved, next.isWaiting]).toEqual([true, true]);
  store.fails = false;
  await next.flush();
  expect([next.unsaved, next.isWaiting]).toEqual([false, false]);
  expect((await readLevels(data)).edge).toBe("Old houses.");
  next.close();
});

test("only the text of the level that counts goes along, and none once the story is open to others", async () => {
  const inn = await playInn();
  await saveLevel(inn.data, "sfw", "Long walks.");
  await saveLevel(inn.data, "edge", "Old houses.");
  await inn.story.save([], (now) => ({ ...now, level: "sfw" }));
  let isShared = false;
  const levels = new OwnLevels(inn.data);
  const playing = new Playing({ ...inn.options, isShared: () => isShared, levels });
  await playing.open();
  const said = async (words: string) => {
    inn.answers.push("Rain.");
    playing.draft = words;
    const before = inn.asked.length;
    await playing.send(undefined);
    await vi.waitFor(() => expect(inn.asked.length).toBeGreaterThan(before));
    await vi.waitFor(() => expect(playing.writing).toBeUndefined());
    return JSON.stringify(inn.asked.slice(before));
  };
  const first = await said("Hello.");
  expect(first).toContain("Long walks.");
  expect(first).not.toContain("Old houses.");

  // A change counts from the next reply on.
  await saveLevel(inn.data, "sfw", "Quiet evenings.");
  await levels.loaded;
  const second = await said("And now?");
  expect(second).toContain("Quiet evenings.");
  expect(second).not.toContain("Long walks.");

  isShared = true;
  expect(playing.momentHere?.levels).toBeUndefined();
  playing.close();
  levels.close();
});

test("a text that was taken out does not come back when the lock changes", async () => {
  const { data, store } = pretendData();
  const idFor = data.idFor;
  // Another lock makes other ids of the same words, and what is stored keeps its own.
  const lock = (key: string) => {
    store.idFor = (what: string) => idFor(`${key} ${what}`);
  };
  for (const key of ["b", "c", "d", "e", "f", "g"]) {
    const old = `Written before ${key}.`;
    await saveLevel(data, "edge", old);
    lock(key);
    expect((await readLevels(data)).edge).toBe(old);
    await saveLevel(data, "edge", "");
    lock(`${key}, once more`);
    expect((await readLevels(data)).edge).toBe("");
    expect(await data.list("settings")).toHaveLength(1);
  }
});
