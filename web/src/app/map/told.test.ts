import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import type { LedgerSettings } from "../../protocol/LedgerSettings";
import type { MapPlace } from "../../protocol/MapPlace";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { Playing } from "../chat/playing.svelte";
import { pretendData } from "../chat/testing";
import { initSync } from "../../wasm/inn_wasm";
import { MapPage } from "./page.svelte";
import { partedRecords } from "./testing";

beforeAll(() => {
  initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") });
});

/** The story as it is played, with its map open beside it. */
async function open({ after = 1, secret = false, players = false } = {}) {
  const { records, story: id, self, other } = await partedRecords(secret, after);
  const { data, store } = pretendData();
  await store.saveAll(records);
  const { content } = records.at(-1)!;
  const before = content as SavedRoleplay;
  const ledger: LedgerSettings = { ...before.ledger, runs: "on_request" };
  // Whoever left is not in the scene any more.
  const cast = before.cast.map((one) => (one.piece === other ? { ...one, place: "away" as const } : one));
  const story = { ...before, ledger, cast };
  const change = (more: Partial<SavedRoleplay>) =>
    data.save({ id, collection: "chat", parent: null, content: { ...story, ...more } });
  await change({});
  const isShared = () => players;
  const playing = new Playing({ data, id, models: () => [], fallback: () => null, isShared });
  const page = new MapPage(data, id);
  await Promise.all([playing.open(), page.open()]);
  /** What the voice of the persona is told of the one who left. */
  const told = () => {
    const name = playing.story.nameOf({ character: other });
    const moment = playing.story.moment(playing.story.saved!.newest)!;
    // Somebody away is only told of when they were just spoken of.
    const last = moment.whole.at(-1)!;
    const whole = [...moment.whole.slice(0, -1), { ...last, text: `Where is ${name}?` }];
    return playing.ledger.tell({ character: self }, 900, { ...moment, whole }).join("\n");
  };
  const shown = () => page.crowd.people.find((one) => one.id === other);
  /** Where an AI hears that one can go, by the ways on the map. */
  const ways = () => playing.story.momentNow?.ways ?? [];
  return { page, told, shown, ways, change, story };
}

test("the AI is told the same as the map shows, on the way and there", async () => {
  const under = await open({ after: 1 });
  expect(under.page.nameOf(under.shown()!.heading!.to as MapPlace)).toBe("Greywether Pass");
  expect(under.told()).toContain("on the way to Greywether Pass");
  const there = await open({ after: 30 });
  expect(there.page.nameOf(there.shown()!.place as MapPlace)).toBe("Greywether Pass");
  expect(there.told()).toContain("at Greywether Pass by now");
});

test("a change of the map or of a place counts from the next reply on", async () => {
  const { page, told, shown, change, story } = await open({ after: 1 });
  page.begin();
  page.take([{ map: { name: null, distance: "near", look: null } }]);
  await page.maps.flush();
  await expect.poll(told).toContain("at Greywether Pass by now");
  expect(shown()?.heading).toBeUndefined();
  await page.rename(shown()!.place as MapPlace, "Broken Pass");
  // The line still has the old name, and a character hears no other.
  await expect.poll(told).toContain("Greywether Pass (there by now)");
  // Without a map it is the bare line.
  await change({ map: { ...story.map, on: false } });
  await expect.poll(told).toContain("on the way to Greywether Pass");
  expect(told()).not.toContain("by now");
});

test("a way that only the user sees is in no prompt", async () => {
  const { page, told, shown } = await open({ after: 1, secret: true });
  const before = told();
  expect(before).not.toContain("Pass");
  expect(shown()?.heading).toBeUndefined();
  await page.showEveryone(true);
  await expect.poll(() => shown()?.heading).toBeDefined();
  expect(told()).toBe(before);
});

test("a way that is drawn counts from the next reply on, and one's own place is not told to players", async () => {
  for (const players of [false, true]) {
    const { page, ways, change, story } = await open({ players });
    expect(ways()).toEqual([]);
    page.begin();
    const [inn, pass] = ["The Lantern Inn", "Greywether Pass"].map(
      (name) => page.ground.spots.find(({ place }) => page.nameOf(place) === name)!.place,
    ) as [MapPlace, MapPlace];
    page.join(inn, pass);
    page.addPlace();
    const { place: unnamed } = page.picked as { place: MapPlace };
    page.join(inn, unnamed);
    await page.maps.flush();
    await expect.poll(() => ways().length).toBe(2);
    await page.rename(unnamed, "Old Mill");
    await page.maps.flush();
    const [from, to] = [inn, pass].map((one) => one.slice("piece:".length)) as [string, string];
    const both = [{ from, to: { piece: to } }, { from: to, to: { piece: from } }];
    const own = { from, to: { named: "Old Mill" } };
    await expect.poll(ways).toEqual(players ? both : [...both, own]);
    await change({ map: { ...story.map, on: false } });
    await expect.poll(ways).toEqual([]);
  }
});
