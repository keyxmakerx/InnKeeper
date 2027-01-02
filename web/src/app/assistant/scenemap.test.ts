// @vitest-environment node
import { afterEach, beforeEach, expect, test } from "vitest";
import { openScene } from "../../engine";
import { openRoleplay } from "../../engine/saved";
import { besideCast } from "../chat/begin";
import { newPersona } from "../characters/personas";
import { loadVault } from "../data/testing";
import { OffPageMap } from "../map/off-page.svelte";
import { onMap } from "./onmap.svelte";
import { type Move, PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { modelsOf, person, section, Store } from "./testing";
loadVault();
const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11", AWAY = "b81d0c5e-1f0a-4b7e-8c22-5a9e7d3f6c02";
let ai: PretendAi, store: Store;
beforeEach(async () => { ai = await PretendAi.start(); store = new Store(); });
afterEach(() => { ai.stop(); onMap.map = undefined; });
const open = (service: string, name: string) => new Talk({ data: store.data, models: modelsOf([ai.choice(service, name)]), has: () => true, screen: () => ({ name: "start" }), onsignedout: () => {} });
async function run(talk: Talk, moves: Move[], doing: () => Promise<unknown>) {
  ai.moves = moves; const asked: string[] = []; let over = false;
  const it = doing().finally(() => (over = true));
  while (!over) { if (talk.question) { asked.push(talk.question.things.map((t) => t.name).join()); talk.reply(true); } await new Promise((d) => setTimeout(d, 2)); }
  await it; return asked;
}
test("an AI that may not read a story is not told without a question what another took from it onto a scene's map", async () => {
  const robin = newPersona("Robin", "");
  const vera = person("Vera", { sections: [section("Secret", "Buried in the Crypt of Saint Odile.")] });
  store.put("persona", robin);
  store.put("character", vera);
  store.put("chat", openRoleplay(JSON.stringify({
    id: crypto.randomUUID(), name: "Fog", personas: [{ id: robin.id, kind: "persona" }], playing: robin.id,
    narrator: { style: "voices_everyone" }, seed: 1, readers: [{ own: HOME }], cast: [{ piece: vera.id, place: "stage" }],
  })));
  const quay = openScene({ id: crypto.randomUUID(), name: "Quay", narrator: besideCast() });
  store.put("scene", quay);
  const map = (await OffPageMap.open(store.data, { scene: quay.id }))!;
  onMap.map = map;
  const mill = async (service: string) => {
    const talk = open(service, service);
    const asked = await run(talk, ["add place: Mill"], () => talk.askMap("Add a mill"));
    map.drop();
    talk.close();
    return asked;
  };
  expect(await mill(AWAY)).toEqual([]);

  const talk = open(HOME, "Home");
  await run(talk, [{ search: { words: "vera" } }, { read: { ref: "character-1" } }, "Read."], () => talk.send("Read Vera"));
  await run(talk, ["add place: Crypt of Saint Odile"], () => talk.askMap("Put her grave on it"));
  map.drafting.lines = map.drafting.lines.map((one) => ({ ...one, on: true }));
  expect(await map.keep()).toBe(true);
  talk.close();
  expect(await mill(AWAY)).toEqual(["Quay"]);
  // Whoever may read every story is not in question.
  expect(await mill(HOME)).toEqual([]);

  // The other one goes on with a talk in which the map was told.
  const both = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME, "Home"), ai.choice(AWAY, "Away")]), has: () => true, screen: () => ({ name: "start" }), onsignedout: () => {} });
  both.use(ai.choice(HOME, "Home").ref);
  expect(await run(both, [{ map: {} }, "It has the Crypt of Saint Odile."], () => both.send("Look at the map"))).toEqual([]);
  both.use(ai.choice(AWAY, "Away").ref);
  expect(await run(both, ["Yes."], () => both.send("Is it good?"))).toEqual(["Quay"]);
  // One yes is enough.
  expect(await run(both, ["Yes."], () => both.send("Sure?"))).toEqual([]);
  both.close();

  // To have read the scene is not to have had its map.
  const reader = open(AWAY, "Away");
  expect(await run(reader, [{ search: { words: "quay", kind: "scene" } }, "Read."], () => reader.send("Read the scene Quay"))).toEqual([]);
  expect(await run(reader, [{ map: {} }, "Seen."], () => reader.send("Look at the map"))).toEqual(["Quay"]);
  reader.close();
  map.close();
});
