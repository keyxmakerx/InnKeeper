import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, expect, test } from "vitest";
import { FIRST_FLOOR, firstMap } from "../../engine/map";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { StoryMap } from "../../protocol/StoryMap";
import { toasts } from "../../ui/toasts.svelte.ts";
import { initSync } from "../../wasm/inn_wasm";
import { copyExample, examples } from "../characters/examples";
import { newPersona } from "../characters/personas";
import { recordsOf } from "../characters/records";
import { beginFrom } from "../chat/begin";
import { saveBegun } from "../chat/save-begun";
import { pretendData } from "../chat/testing";
import { OffPageMap } from "./off-page.svelte";
import { MapPage } from "./page.svelte";
import { seedOf } from "./scene.svelte";

beforeAll(() => {
  initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") });
});
beforeEach(() => void (toasts.now = undefined));

/** The inn as a scene with a map, and what begins a story from it. */
async function inn(lines = "add place: Stable north of The Lantern Inn\nadd river") {
  const { store, data } = pretendData();
  const pictures = new Map<string, { of: string; bytes: Uint8Array }>();
  Object.assign(store, {
    loadPicture: async (id: string) => {
      const found = pictures.get(id);
      if (!found) throw new Error("there is none");
      return found.bytes;
    },
    savePicture: async (of: string, bytes: Uint8Array) => {
      const id = crypto.randomUUID();
      pictures.set(id, { of, bytes });
      return id;
    },
  });
  const records = recordsOf(await copyExample(examples[0]!, []));
  const scene = records.at(-1)!.content as Scene;
  const persona = newPersona("Sam", "Tall.");
  await store.saveAll([...records, { id: persona.id, collection: "persona", parent: null, content: persona }]);
  if (lines) {
    const map = (await OffPageMap.open(data, { scene: scene.id }))!;
    expect(map.propose(lines, "", false, false).problems).toEqual([]);
    expect(await map.keep()).toBe(true);
    map.close();
  }
  const maps = async (of: string) =>
    (await data.list<StoryMap>("map", of)).flatMap((one) => (one.state === "open" ? [one.content] : []));
  const begin = async () => {
    const cast = new Map(records.flatMap(({ id, content }) => [[id, content as Piece] as const]));
    const made = beginFrom(scene, persona, scene.openings[0], cast);
    await saveBegun(data, scene, made);
    const saved = await data.get<SavedRoleplay>(made.roleplay.id);
    if (saved?.state !== "open") throw new Error("no story");
    return { made: made.roleplay, saved: saved.content };
  };
  return { store, data, scene, pictures, maps, begin };
}

test("a story begins with a copy of the scene's map, and neither changes the other", async () => {
  const { data, scene, maps, begin } = await inn();
  const before = await maps(scene.id);
  const { saved } = await begin();
  const [first] = await maps(saved.id);
  expect(first).toEqual({ ...before[0], id: firstMap(saved.id) });
  expect(saved.map.seed).toBe(seedOf(scene.id));

  const page = new MapPage(data, saved.id);
  await page.open();
  const there = () => page.ground.spots.map(({ place }) => page.nameOf(place));
  expect(there()).toContain("Stable");
  page.takeOff({ place: "loose:stable" });
  await page.maps.flush();
  page.close();
  expect((await maps(saved.id))[0]).not.toEqual(first);
  expect(await maps(scene.id)).toEqual(before);
  expect(toasts.now).toBeUndefined();
});

test("everything lies where it lay on the scene's map", async () => {
  const { data, scene, begin } = await inn();
  const drawn = async (map: MapPage) => {
    await map.open();
    const { spots, sown, things } = map.ground;
    map.close();
    return { spots, sown, things };
  };
  const theirs = (await OffPageMap.open(data, { scene: scene.id }))!.page;
  const { saved } = await begin();
  const [one, two] = [theirs.ground, await drawn(new MapPage(data, saved.id))];
  expect(two).toEqual({ spots: one.spots, sown: one.sown, things: one.things });
});

test("the rooms of a house come along, also on another floor", async () => {
  const { scene, store, maps, begin } = await inn();
  const [map] = await maps(scene.id);
  const floors = [FIRST_FLOOR, crypto.randomUUID()].map((id) => ({ id, name: "", picture: null }));
  const house = { ...map!, id: crypto.randomUUID(), inside: "loose:stable" as const, floors, spots: [], shapes: [] };
  await store.saveAll([{ id: house.id, collection: "map", parent: scene.id, content: house }]);
  const { saved } = await begin();
  const copies = await maps(saved.id);
  const inside = copies.find((one) => one.inside);
  expect(copies).toHaveLength(2);
  expect(inside).toEqual({ ...house, id: inside!.id });
  expect([house.id, map!.id]).not.toContain(inside!.id);
  expect(toasts.now).toBeUndefined();
});

test("a scene without a map changes nothing", async () => {
  const { scene, maps, begin } = await inn("");
  const { made, saved } = await begin();
  expect(await maps(saved.id)).toEqual([]);
  expect(saved.map).toEqual(made.map);
  expect(saved.map.seed).not.toBe(seedOf(scene.id));
});

test("the pictures on it are copied too, each for its own map", async () => {
  const { data, scene, pictures, maps, begin, store } = await inn();
  const [map] = await maps(scene.id);
  const picture = await data.savePicture(map!.id, new Uint8Array([1, 2]));
  const floors = [{ id: FIRST_FLOOR, name: "", picture }];
  await store.saveAll([{ id: map!.id, collection: "map", parent: scene.id, content: { ...map!, floors, look: "painted" } }]);

  const { saved } = await begin();
  const [copy] = await maps(saved.id);
  const its = copy!.floors[0]!.picture!;
  expect(its).not.toBe(picture);
  expect(pictures.get(its)).toEqual({ of: copy!.id, bytes: new Uint8Array([1, 2]) });

  // The story begins without them, and says so.
  pictures.delete(picture);
  const { saved: again } = await begin();
  expect((await maps(again.id))[0]!.floors[0]!.picture).toBeNull();
  expect(toasts.now?.text).toContain("drawn without them");
});

test("a map that does not open stays behind, and the story begins and says so", async () => {
  const { scene, store, maps, begin } = await inn();
  const [map] = await maps(scene.id);
  const damaged = { id: crypto.randomUUID(), collection: "map" as const, parent: scene.id };
  store.items.set(damaged.id, { ...damaged, synced: true, state: "damaged" });
  const { saved } = await begin();
  expect(await maps(saved.id)).toEqual([{ ...map, id: firstMap(saved.id) }]);
  expect(toasts.now?.text).toContain("could not be copied whole");
});
