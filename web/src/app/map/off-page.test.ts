import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import { newPiece } from "../../engine";
import { firstMap } from "../../engine/map";
import type { Item } from "../data";
import type { Piece } from "../../protocol/Piece";
import type { Scene } from "../../protocol/Scene";
import type { StoryMap } from "../../protocol/StoryMap";
import { initSync } from "../../wasm/inn_wasm";
import { copyExample, examples } from "../characters/examples";
import { recordsOf } from "../characters/records";
import { pretendData } from "../chat/testing";
import { OffPageMap } from "./off-page.svelte";

beforeAll(() => {
  initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") });
});

/** The inn as a scene, with a mine that is a spoiler. */
async function inn() {
  const records = recordsOf(await copyExample(examples[0]!, []));
  const book = records.find(({ collection }) => collection === "lorebook")!.id;
  const mine: Piece = { ...newPiece({ built_in: "place" }, []), name: "Silver Mine", spoiler: true };
  const scene = records.at(-1)!;
  records.splice(-1, 0, { id: mine.id, collection: "lore", parent: book, content: mine });
  return { records, scene: scene.id, content: scene.content as Scene };
}

test("a scene has a map of its own, without what is a spoiler", async () => {
  const { records, scene } = await inn();
  const { store, data } = pretendData();
  await store.saveAll(records);
  const map = (await OffPageMap.open(data, { scene }))!;
  expect(map.of).toBe(scene);
  expect(map.canChange).toBe(true);
  expect(map.tellPlaces()).toContain("The Lantern Inn");
  expect(map.tell() + map.tellPlaces()).not.toContain("Silver Mine");
  expect(map.page.crowd.people).toEqual([]);
});

const isMap = ({ collection }: Pick<Item, "collection">) => collection === "map";
const PLAN = "add place: Stable north of The Lantern Inn\nadd river";

test("what is drafted for a scene is kept below it, and only then", async () => {
  const { records, scene } = await inn();
  const { store, data } = pretendData();
  await store.saveAll(records);
  const map = (await OffPageMap.open(data, { scene }))!;
  const { shown, problems } = map.propose(PLAN, "a stable and a river", false, false);
  expect([shown, problems]).toEqual([2, []]);
  expect(map.draft?.lines).toHaveLength(2);
  expect([...store.items.values()].filter(isMap)).toEqual([]);

  expect(await map.keep()).toBe(true);
  const kept = [...store.items.values()].filter(isMap);
  expect(kept).toMatchObject([{ id: firstMap(scene), parent: scene }]);
  expect(map.draft).toBeUndefined();
  expect(map.tellPlaces()).toContain("Stable");
  map.close();
  expect([...store.items.values()].filter(isMap)).toEqual(kept);
});

test("dropping a draft leaves nothing behind", async () => {
  const { records, scene } = await inn();
  const { store, data } = pretendData();
  await store.saveAll(records);
  const map = (await OffPageMap.open(data, { scene }))!;
  map.propose(PLAN, "a stable and a river", false, false);
  expect(map.drop()).toBe("a stable and a river");
  expect(map.toSave()).toEqual([]);
  map.close();
  expect([...store.items.values()].filter(isMap)).toEqual([]);
});

test("a scene that nobody has kept yet can have a map drafted, which is saved with it", async () => {
  const { records, scene } = await inn();
  const { store, data } = pretendData();
  const map = (await OffPageMap.open(data, { scene, unsaved: () => records }))!;
  expect(map.tellPlaces()).toContain("The Lantern Inn");
  map.propose(PLAN, "a stable and a river", false, false);
  // Without its scene there is nothing to keep it below.
  expect(await map.keep()).toBe(false);
  expect(store.items.size).toBe(0);
  expect(map.draft).toBeDefined();

  await store.saveAll([...records, ...map.toSave()]);
  map.kept();
  const kept = [...store.items.values()].filter(isMap);
  expect(kept).toMatchObject([{ id: firstMap(scene), parent: scene }]);
  expect((kept[0] as { content: StoryMap }).content.suggested).toEqual(["loose:stable"]);
  await map.page.maps.flush();
  expect(map.tellPlaces()).toContain("Stable");
});

test("what another device put on the map meanwhile stays", async () => {
  const { records, scene } = await inn();
  const { store, data } = pretendData();
  await store.saveAll(records);
  const [here, there] = [(await OffPageMap.open(data, { scene }))!, (await OffPageMap.open(data, { scene }))!];
  here.propose("add place: Stable north of The Lantern Inn", "a stable", false, false);
  there.propose("add place: Mill south of The Lantern Inn", "a mill", false, false);
  expect(await there.keep()).toBe(true);
  expect(await here.keep()).toBe(true);
  expect(here.tellPlaces()).toContain("Stable");
  expect(here.tellPlaces()).toContain("Mill");
});

test.each([true, false])("what is kept of a draft marks the scene in the same save if others may have written of it: %s", async (byOthers) => {
  const { records, scene } = await inn();
  const { store, data } = pretendData();
  await store.saveAll(records);
  const saves: string[][] = [];
  const { saveAll } = data;
  data.saveAll = (drafts) => (saves.push(drafts.map(({ collection }) => collection)), saveAll.call(data, drafts));
  const map = (await OffPageMap.open(data, { scene }))!;
  const marked = () => (store.items.get(scene) as unknown as { content: Scene }).content.drafted_from_outside;
  map.propose(PLAN, "", true, byOthers);
  const { lines } = map.drafting;
  expect(map.byOthers).toBe(byOthers);
  // Nothing is ticked, so nothing is kept.
  await map.keep();
  expect(saves).toEqual([]);
  expect(marked()).toBe(false);
  map.propose(PLAN, "", true, byOthers);
  map.drafting.lines = lines.map((one) => ({ ...one, on: true }));
  expect(await map.keep()).toBe(true);
  expect(saves).toEqual([byOthers ? ["scene", "map"] : ["map"]]);
  expect(marked()).toBe(byOthers);
  map.close();
});
