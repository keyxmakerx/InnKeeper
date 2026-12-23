import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { FIRST_FLOOR, type Knowing } from "../../engine/map";
import type { MapSettings } from "../../protocol/MapSettings";
import type { StoryMap } from "../../protocol/StoryMap";
import { initSync } from "../../wasm/inn_wasm";
import { pretendData } from "../chat/testing";
import type { Data } from "../data";
import { Maps } from "./maps.svelte";

beforeAll(() => {
  initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") });
});
beforeEach(() => void vi.useFakeTimers());

const story = crypto.randomUUID();
const settings: MapSettings = { on: true, seed: 7, everyone: false, homes: [] };
const knowing: Knowing = {
  places: [
    { place: "loose:the bakery", near: null, been: true, open: true },
    { place: "loose:the harbour", near: "loose:the bakery", been: true, open: true },
  ],
  ways: [["loose:the bakery", "loose:the harbour"]],
};

function begin(data: Data, saveHomes = async () => true) {
  return new Maps(data, story, {
    settings: () => settings,
    same: () => [],
    knowing: () => knowing,
    saveHomes,
  });
}
async function open() {
  const { data, store } = pretendData();
  const maps = begin(data);
  await maps.open();
  return { data, store, maps };
}
const storedMaps = async (data: Data) => {
  const items = await data.list<StoryMap>("map", story);
  return items.flatMap((item) => (item.state === "open" ? [item.content] : []));
};
const at = (x: number, y: number) => ({ exactly: [x, y] as [number, number] });
const spotOf = (maps: Maps, place: string) =>
  maps.ground(maps.first).spots.find((one) => one.place === place)?.at;

test("a story without a stored map has one that draws itself, and nothing is saved for that", async () => {
  const { maps, data } = await open();
  expect(maps.atlas.maps).toHaveLength(1);
  expect(maps.ground(maps.first).spots).toHaveLength(2);
  await maps.flush();
  expect(await storedMaps(data)).toEqual([]);
});

test("a change shows at once, is saved a moment later, and Undo takes it back", async () => {
  const { maps, data } = await open();
  const before = spotOf(maps, "loose:the harbour");
  maps.change(maps.first, [
    { move: { item: { place: "loose:the harbour" }, to: at(3000, 3000) } },
  ]);
  expect(spotOf(maps, "loose:the harbour")).toEqual([3000, 3000]);
  expect(await storedMaps(data)).toEqual([]);
  await vi.advanceTimersByTimeAsync(600);
  expect(await storedMaps(data)).toMatchObject([{ id: maps.first }]);
  maps.undo();
  expect(maps.canUndo).toBe(false);
  expect(spotOf(maps, "loose:the harbour")).toEqual(before);
  await maps.flush();
  // Another device may be storing the first map just now, so it is not deleted.
  expect(await storedMaps(data)).toMatchObject([{ id: maps.first, spots: [] }]);
});

test("a whole stroke is one step, also if it did nothing at first", async () => {
  const { maps } = await open();
  maps.change(maps.first, [
    { thing: { id: crypto.randomUUID(), thing: "rock", form: "", at: "anywhere", floor: FIRST_FLOOR } },
  ]);
  const paint = (points: [number, number][]) =>
    maps.change(
      maps.first,
      [
        {
          paint: {
            id: "11111111-1111-4111-8111-111111111111",
            paint: { ground: "water", form: "", colour: "", wipe: false },
            area: { stroke: { points, width: 200 } },
            floor: FIRST_FLOOR,
            belongs: null,
          },
        },
      ],
      "one",
    );
  paint([]);
  paint([[500, 500]]);
  paint([[500, 500], [900, 500]]);
  expect(maps.ground(maps.first).shapes).toHaveLength(1);
  maps.undo();
  expect(maps.ground(maps.first).shapes).toEqual([]);
  expect(maps.ground(maps.first).things).toHaveLength(1);
  maps.undo();
  expect(maps.ground(maps.first).things).toEqual([]);
});

test("a map inside a place is stored, and Undo deletes it again", async () => {
  const { maps, data } = await open();
  const id = crypto.randomUUID();
  maps.change(maps.first, [{ map_of: { place: "loose:the bakery", id, name: "The bakery" } }]);
  await maps.flush();
  expect((await storedMaps(data)).map((one) => one.id).sort()).toEqual([id, maps.first].sort());
  maps.undo();
  await maps.flush();
  expect((await storedMaps(data)).map((one) => one.id)).toEqual([maps.first]);
});

test("what another device changes shows, and Undo does not take it back", async () => {
  const { maps, data } = await open();
  maps.change(maps.first, [{ map: { name: "Saltmarsh", distance: null, look: null } }]);
  await maps.flush();
  const other = begin(data);
  await other.open();
  expect(other.ground(maps.first).name).toBe("Saltmarsh");
  other.change(maps.first, [{ map: { name: "Kestrel", distance: null, look: null } }]);
  await other.flush();
  await vi.advanceTimersByTimeAsync(0);
  expect(maps.ground(maps.first).name).toBe("Kestrel");
  expect(maps.canUndo).toBe(false);
  // Its own saving is no change from elsewhere.
  expect(other.canUndo).toBe(true);
});

test("a map that does not open is never written over", async () => {
  const { data, store } = pretendData();
  const first = begin(data).first;
  store.items.set(first, { id: first, collection: "map", parent: story, synced: true, state: "damaged" });
  const maps = begin(data);
  await maps.open();
  expect(maps.state).toBe("damaged");
  const refused = maps.change(first, [{ map: { name: "New", distance: null, look: null } }]);
  expect(refused).toEqual([[0, "impossible"]]);
  await maps.flush();
  expect(store.items.get(first)?.state).toBe("damaged");
});

test("what could not be saved stays, says so, and is saved with the next change", async () => {
  const { maps, data, store } = await open();
  store.fails = true;
  maps.change(maps.first, [{ map: { name: "Saltmarsh", distance: null, look: null } }]);
  await maps.flush();
  expect(maps.failed).toBe(true);
  expect(maps.ground(maps.first).name).toBe("Saltmarsh");
  store.fails = false;
  await maps.flush();
  expect(maps.failed).toBe(false);
  expect(await storedMaps(data)).toMatchObject([{ name: "Saltmarsh" }]);
});

test("closing saves what was changed last and lets go of everything", async () => {
  const { maps, data } = await open();
  maps.change(maps.first, [{ map: { name: "Saltmarsh", distance: null, look: null } }]);
  maps.close();
  expect(maps.atlas.maps).toEqual([]);
  await vi.advanceTimersByTimeAsync(0);
  expect(await storedMaps(data)).toMatchObject([{ name: "Saltmarsh" }]);
});

test("a picture is kept with its map, and deleted once nothing shows it and the page is closed", async () => {
  const { data, store } = pretendData();
  const kept: [string, string[]][] = [];
  const sent: string[] = [];
  Object.assign(data, {
    savePicture: async (record: string) => {
      // The server refuses one for a record that it does not have.
      if (!store.items.has(record)) throw new Error("no such record");
      return sent[sent.push(crypto.randomUUID()) - 1]!;
    },
    keepPictures: async (record: string, used: string[]) => void kept.push([record, used]),
  });
  const maps = begin(data);
  await maps.open();
  const bytes = new Uint8Array([1]);
  const own = crypto.randomUUID();
  const keep = async (of: Maps) => {
    const picture = await of.savePicture(of.first, bytes);
    of.change(of.first, [{ own: { id: own, name: "Flag", made: { picture } } }]);
  };
  await keep(maps);
  expect(maps.saved(maps.first)?.own).toMatchObject([{ made: { picture: sent[0] } }]);
  maps.close();
  await vi.advanceTimersByTimeAsync(0);
  expect(kept).toEqual([]);

  // Another one in its place. The first stays for Undo as long as the page is open.
  const again = begin(data);
  await again.open();
  await keep(again);
  await again.flush();
  expect(kept).toEqual([]);
  again.close();
  await vi.advanceTimersByTimeAsync(0);
  expect(kept).toEqual([[again.first, [sent[1]]]]);
});

test("a picture is not sent while its map cannot be saved", async () => {
  const { data, store } = pretendData();
  const send = vi.fn();
  Object.assign(data, { savePicture: send });
  const maps = begin(data);
  await maps.open();
  store.fails = true;
  await expect(maps.savePicture(maps.first, new Uint8Array([1]))).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
