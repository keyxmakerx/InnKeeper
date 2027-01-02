// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { LedgerChange } from "../../protocol/LedgerChange";
import type { Piece } from "../../protocol/Piece";
import { playInn } from "../chat/testing";
import { loadVault } from "../data/testing";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { modelsOf } from "./testing";
import { nameFor, type OutfitWish } from "./worn";

loadVault();

let ai: PretendAi;
let talk: Talk;
beforeEach(async () => {
  ai = await PretendAi.start();
});
afterEach(() => {
  // None of this is for an AI.
  expect(ai.asked).toHaveLength(0);
  talk.close();
  ai.stop();
});

const wears = (whose: string, piece: string, more: Partial<LedgerChange> = {}): LedgerChange => ({ whose, line: { piece }, now: "worn", secret: false, by_hand: true, ...more });

async function inn() {
  const played = await playInn();
  const { story, store, data, who } = played;
  const [marta, osric, sam] = [who.Marta.character, who.Osric.character, story.saved!.playing];
  const all = [marta, osric, sam];
  const say = async (known: string[], ...changes: LedgerChange[]) => {
    const message = { ...story.message({ from: "narrator", name: "", text: "Snow falls.", present: { known } }), ledger: { read: 0, changes } };
    await story.save([message], (now) => ({ ...now, newest: message.id }));
  };
  await story.save([], (now) => ({ ...now, ledger: { ...now.ledger, runs: "by_itself" } }));
  const [service] = story.saved!.readers;
  if (!service || !("own" in service)) throw new Error("no service");
  talk = new Talk({ data, models: modelsOf([ai.choice(service.own)]), has: () => true, screen: () => ({ name: "play", story: story.id }), onsignedout: () => {} });
  const offered = async () => (await talk.outfitless()).map(({ id, clothes }) => [id, clothes]);
  const original = (id: string): Piece => {
    const item = store.items.get(id);
    if (item?.state !== "open") throw new Error("it is gone");
    return item.content as Piece;
  };
  return { ...played, marta, osric, sam, all, say, offered, original };
}
const wish = (more: Partial<OutfitWish> = {}): OutfitWish => ({ id: crypto.randomUUID(), name: "Everyday", clothes: "apron, boots (muddy)", everywhere: false, ...more });

test("only what somebody wears now and the person may see is offered", async () => {
  const { marta, osric, sam, all, say, offered } = await inn();
  expect(await offered()).toEqual([]);
  await say(all, wears(marta, "apron"), wears(marta, "boots", { now: "muddy" }), wears(marta, "cap", { now: "off" }), wears(marta, "hidden knife", { secret: true }), wears(sam, "scarf"));
  expect(await offered()).toEqual(expect.arrayContaining([[marta, "apron, boots (muddy)"], [sam, "scarf"]]));
  // Nobody hears that there is something which they may not see.
  await say(all, wears(osric, "stolen crown", { secret: true }));
  expect(await offered()).toHaveLength(2);
  await say([marta, osric], wears(osric, "false beard"));
  await say(all);
  expect((await offered()).map(([id]) => id)).not.toContain(osric);
  await say([osric, sam]);
  expect((await offered()).map(([id]) => id)).not.toContain(marta);
});

test("for this story alone, the original stays as it is, and it can be taken back", async () => {
  const { story, marta, all, say, offered, original } = await inn();
  await say(all, wears(marta, "apron"));
  const before = original(marta);
  const [worn] = await talk.outfitless();
  const made = wish();
  expect(await talk.saveOutfit(worn!, made)).toBe("");
  const here = () => story.pieceHere(marta)!.voice!.ledger.outfits;
  await vi.waitFor(() => expect(here()).toEqual([{ id: made.id, name: "Everyday", pieces: [{ name: "apron", state: "worn" }, { name: "boots", state: "muddy" }] }]));
  expect(original(marta)).toEqual(before);
  await vi.waitFor(async () => expect(await offered()).toEqual([]));
  expect(await talk.undoOutfit(worn!, made)).toBe("");
  await vi.waitFor(() => expect(here()).toEqual([]));
});

test("for every story it goes onto the original, without a mark for what leaves with nothing", async () => {
  // The inn is an example of ours, and nobody else wrote in it.
  const { marta, all, say, offered, original } = await inn();
  await say(all, wears(marta, "apron"));
  expect(original(marta).drafted_from_private).toBe(false);
  const [worn] = await talk.outfitless();
  const made = wish({ everywhere: true });
  expect(await talk.saveOutfit(worn!, made)).toBe("");
  expect(original(marta)).toMatchObject({ drafted_from_private: false, drafted_from_outside: false });
  expect(original(marta).voice!.ledger.outfits.map(({ name }) => name)).toEqual(["Everyday"]);
  await vi.waitFor(async () => expect(await offered()).toEqual([]));
  expect(await talk.undoOutfit(worn!, made)).toBe("");
  expect(original(marta).voice!.ledger.outfits).toEqual([]);
});

test("text by others in the story leaves its mark", async () => {
  const { story, marta, all, say, original } = await inn();
  await say(all, wears(marta, "apron"));
  await story.save([], (now) => ({ ...now, drafted_from_outside: true }));
  const [worn] = await talk.outfitless();
  expect(await talk.saveOutfit(worn!, wish({ everywhere: true }))).toBe("");
  expect(original(marta)).toMatchObject({ drafted_from_private: false, drafted_from_outside: true });
});

test("what does not fit is said, and nothing is saved", async () => {
  const { marta, all, say, original } = await inn();
  await say(all, wears(marta, "apron"));
  const before = original(marta);
  const [worn] = await talk.outfitless();
  const everywhere = true;
  expect(await talk.saveOutfit(worn!, wish({ everywhere, name: " " }))).toContain("a name first");
  expect(await talk.saveOutfit(worn!, wish({ everywhere, clothes: "" }))).toContain("a comma");
  expect(await talk.saveOutfit(worn!, wish({ everywhere, clothes: "a".repeat(31) }))).toContain("a comma");
  expect(original(marta)).toEqual(before);
  expect(await talk.saveOutfit(worn!, wish({ everywhere }))).toBe("");
  expect(await talk.saveOutfit(worn!, wish({ everywhere, clothes: "cape" }))).toContain("an outfit with that name");
});

test("“Not now” counts in this story, and can be taken back", async () => {
  const { story, marta, all, say, offered } = await inn();
  await say(all, wears(marta, "apron"));
  expect(await talk.leaveClothes([marta], story.id, true)).toEqual([marta]);
  await vi.waitFor(() => expect(story.saved!.clothes_left).toEqual([marta]));
  await vi.waitFor(async () => expect(await offered()).toEqual([]));
  expect(await talk.leaveClothes([marta], story.id, false)).toEqual([marta]);
  await vi.waitFor(async () => expect(await offered()).toHaveLength(1));
});

test("the place is the name to begin with, if it is short enough", () => {
  expect([nameFor("The Lantern Inn"), nameFor(""), nameFor("x".repeat(31))]).toEqual(["The Lantern Inn", "Everyday", "Everyday"]);
});
