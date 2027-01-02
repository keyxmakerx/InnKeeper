import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { forLedger, RoleplayLedger } from "../../engine/ledger";
import { initSync } from "../../wasm/inn_wasm";
import { type Answer, playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

const YOURS = "\n[Next: Sam]";

/** A story without a map, with Osric close by and not in the scene. */
async function inn(answers: Answer[], shared = false) {
  const it = await playInn(answers);
  it.options.isShared = () => shared;
  const [marta, osric] = [it.who.Marta.character, it.who.Osric.character];
  await it.story.save([], (now) => ({
    ...now,
    cast: now.cast.map((one) => (one.piece === osric ? { ...one, place: "nearby" as const } : one)),
  }));
  const { playing, story } = it;
  const until = async (work: Promise<unknown>) => {
    await vi.advanceTimersByTimeAsync(3000);
    await work;
  };
  const say = (text: string) => {
    playing.draft = text;
    return until(playing.send(undefined));
  };
  const known = (at = -1) => (story.branch.at(at)!.present as { known: string[] }).known;
  return { ...it, places: playing.places, until, say, known, marta, osric };
}

test("a reply brings somebody in, and they have heard it", async () => {
  const { say, places, story, known, osric } = await inn([`Osric opens the door.\n[Here: Sam, Marta, Pim, Osric]${YOURS}`, `Hm.${YOURS}`]);
  await say("Is Osric out there?");
  expect(story.branch.at(-1)!.text).toBe("Osric opens the door.");
  expect(story.stage).toContain(osric);
  expect(known()).toContain(osric);
  // What was said before they came they do not know.
  expect(known(-2)).not.toContain(osric);
  expect(places.news).toMatchObject([{ what: "came", who: osric }]);
});

test("being named brings nobody in", async () => {
  const { say, places, story, osric } = await inn([`Osric is at sea.${YOURS}`]);
  await say("Is Osric out there?");
  expect(story.stage).not.toContain(osric);
  expect(places.news).toEqual([]);
});

test("whoever the user speaks to comes in and answers, and can be kept out", async () => {
  const { say, places, story, known, osric, playing } = await inn([`"Morning."${YOURS}`, `Hm.${YOURS}`]);
  await say('I walk in. "Morning, Osric."');
  expect(story.stage).toContain(osric);
  // They heard it, and nobody else answers.
  expect(known(-2)).toContain(osric);
  expect(story.branch.at(-1)!.from).toEqual({ character: osric });
  const [came] = places.news;
  if (came?.what !== "came") throw new Error("nobody came");
  expect(came.who).toBe(osric);
  await playing.delete(story.branch.at(-1)!);
  await places.notYet(came);
  expect(story.stage).not.toContain(osric);
  expect(known()).not.toContain(osric);
  // Kept out, they don't come at the next word either.
  await say('"Osric?"');
  expect(story.stage).not.toContain(osric);
});

test("whoever is only talked about, or is away, does not come in", async () => {
  const { say, story, osric } = await inn([`Aye.${YOURS}`, `Hm.${YOURS}`]);
  await say('"Where is Osric today?"');
  expect(story.stage).not.toContain(osric);
  await story.save([], (now) => ({
    ...now,
    cast: now.cast.map((one) => (one.piece === osric ? { ...one, place: "away" as const } : one)),
  }));
  await say('"Osric?"');
  expect(story.stage).not.toContain(osric);
});

test("in a story with others the host lets in whom somebody calls", async () => {
  const { say, places, story, osric } = await inn([`Aye.${YOURS}`], true);
  await say('"Morning, Osric."');
  expect(story.stage).not.toContain(osric);
  expect(places.news).toMatchObject([{ what: "waits", who: osric }]);
});

test("whoever did not come after all has heard nothing, and does not come straight back", async () => {
  const comes = `Osric opens the door.\n[Here: Sam, Marta, Pim, Osric]${YOURS}`;
  const { say, places, story, known, osric } = await inn([comes, comes]);
  await say("Is Osric out there?");
  const [came] = places.news;
  if (came?.what !== "came") throw new Error("nobody came");
  await places.notYet(came);
  expect(story.stage).not.toContain(osric);
  expect(known()).not.toContain(osric);
  expect(places.news).toEqual([]);
});

test("whoever leaves has heard the reply, hears no more, and can be kept", async () => {
  const { say, places, story, known, marta, osric } = await inn([
    `"Good night."\n[Here: Sam, Pim, Osric]${YOURS}`,
    `The fire cracks.${YOURS}`,
  ]);
  await story.bring(osric);
  await say("Sleep well, Marta.");
  expect(known()).toContain(marta);
  expect(story.stage).not.toContain(marta);
  // They are close by and may come back.
  expect(story.saved!.cast.find(({ piece }) => piece === marta)?.place).toBe("nearby");
  const [left] = places.news;
  if (left?.what !== "left") throw new Error("nobody left");
  await places.notYet(left);
  expect(story.stage).toContain(marta);
});

test("those who stay behind are out of the scene once the story moves on without them", async () => {
  const { say, places, story, known, marta, osric, who } = await inn([
    `[Now: Evening | The common room]\nThe fire cracks.${YOURS}`,
    `[Now: Later | The bedroom]\nThe door closes.\n[Here: Sam, Osric]${YOURS}`,
  ]);
  await story.bring(osric);
  await say("Hm.");
  expect(story.stage).toContain(marta);
  await say("Osric and I go up to my room.");
  expect(story.stage).not.toContain(marta);
  expect(story.stage).toContain(osric);
  // They heard that the others go, and nothing of what is said there.
  expect(known(-2)).toContain(marta);
  expect(known()).not.toContain(marta);
  expect(places.news.filter(({ what }) => what !== "moved")).toMatchObject([{ what: "left" }, { what: "left" }]);
  // One of them came along after all.
  const left = places.news.find(({ what }) => what === "left");
  if (left?.what !== "left") throw new Error("nobody left");
  await places.notYet(left);
  expect(story.stage).toContain(left.who);
  expect(known()).toContain(left.who);
  expect([marta, who.Pim.character].filter((one) => story.stage.includes(one))).toEqual([left.who]);
});

test("whoever came along after all has heard nothing of what was said in another place", async () => {
  const { say, places, story, known, marta, osric, who } = await inn([
    `[Now: Evening | The common room]\nThe fire cracks.${YOURS}`,
    `[Now: Later | The bedroom]\nThe door closes.\n[Here: Sam, Osric]${YOURS}`,
  ]);
  await story.bring(osric);
  await say("Hm.");
  await say("Osric and I go up to my room.");
  // Those in another place go on meanwhile.
  const pim = who.Pim.character;
  const elsewhere = story.message({ from: { character: pim }, name: "", text: "He is not to know.", present: { known: [pim] } });
  await story.save([elsewhere], (now) => ({ ...now, newest: elsewhere.id }));
  const left = places.news.find((one) => one.what === "left" && one.who === marta);
  if (left?.what !== "left") throw new Error("Marta did not leave");
  await places.notYet(left);
  expect(known(-2)).toContain(marta);
  expect(known()).toEqual([pim]);
});

test("whoever is missing in two replies in a row has left, a reply written again aside", async () => {
  const alone = `The fire cracks.\n[Here: Sam, Pim]${YOURS}`;
  const { say, playing, until, story, marta } = await inn([alone, alone, alone]);
  await say("Hm.");
  await until(playing.rewrite(story.branch.at(-1)!));
  await vi.advanceTimersByTimeAsync(3000);
  expect(story.stage).toContain(marta);
  await say("Quiet tonight.");
  expect(story.stage).not.toContain(marta);
});

test("whoever is sent out stays out when a reply is written again, and can be called back", async () => {
  const comes = `Osric opens the door.\n[Here: Sam, Marta, Pim, Osric]${YOURS}`;
  const { say, playing, places, until, story, known, osric } = await inn([comes, `Only the wind.${YOURS}`, comes]);
  await say("Is Osric out there?");
  expect(story.stage).toContain(osric);
  const back = await playing.sendOut(osric);
  expect(story.stage).not.toContain(osric);
  expect(story.saved!.cast.find(({ piece }) => piece === osric)?.place).toBe("away");
  // They were there until now, so they keep what they have heard.
  expect(known()).toContain(osric);
  expect(places.news).toEqual([]);

  await until(playing.rewrite(story.branch.at(-1)!));
  await vi.waitFor(() => expect(story.branch.at(-1)!.text).toBe("Only the wind."));
  await playing.flip(story.branch.at(-1)!, 1);
  expect(story.branch.at(-1)!.text).toBe("Osric opens the door.");
  expect(story.stage).not.toContain(osric);

  await back!();
  expect(story.stage).toContain(osric);
});

test("nobody can be sent out who is not there, nor whom the user plays", async () => {
  const { playing, story, osric } = await inn([]);
  expect(await playing.sendOut(osric)).toBeUndefined();
  expect(await playing.sendOut(story.saved!.playing)).toBeUndefined();
});

test("a reply that is written again has moved nobody yet", async () => {
  const { say, playing, until, places, story, known, osric } = await inn([
    `Osric opens the door.\n[Here: Sam, Marta, Pim, Osric]${YOURS}`,
    `Only the wind.${YOURS}`,
  ]);
  await say("Is Osric out there?");
  await until(playing.rewrite(story.branch.at(-1)!));
  await vi.advanceTimersByTimeAsync(3000);
  await vi.waitFor(() => expect(story.branch.at(-1)!.text).toBe("Only the wind."));
  expect(story.stage).not.toContain(osric);
  expect(known()).not.toContain(osric);
  expect(places.news).toEqual([]);
  // With the first version he is there again.
  await playing.flip(story.branch.at(-1)!, 1);
  expect(story.branch.at(-1)!.text).toBe("Osric opens the door.");
  expect(story.stage).toContain(osric);
  await playing.flip(story.branch.at(-1)!, 2);
  expect(story.stage).not.toContain(osric);
});

test("what is true of somebody who came only with the old version is told to nobody else", async () => {
  const { say, playing, story, known, osric, marta } = await inn([
    `Osric opens the door.\n[Here: Sam, Marta, Pim, Osric]${YOURS}`, `The wind howls.${YOURS}`, `Hm.${YOURS}`]);
  await say("Is Osric out there?");
  expect(known()).toContain(osric);
  // The user writes down what everybody there can see.
  const seen = { whose: osric, line: { other: "Carries" }, now: "a bloody axe", secret: false, by_hand: true };
  await story.alter(story.branch.at(-1)!.id, (now) => ({ ...now, ledger: { read: null, changes: [seen] } }));
  void playing.rewrite(story.branch.at(-1)!);
  await vi.advanceTimersByTimeAsync(5000);
  expect(story.branch.at(-1)!.text).toBe("The wind howls.");
  expect(known()).not.toContain(osric);
  const core = new RoleplayLedger(story.saved!.ledger);
  core.setChat(0, story.told.map(forLedger));
  const read = (reader: Parameters<typeof core.page>[1]) => core.page(osric, reader).lines.map(({ now }) => now);
  expect(read("narrator")).toEqual(["a bloody axe"]);
  expect(read({ character: osric })).toEqual(["a bloody axe"]);
  expect(read({ character: marta })).toEqual([]);
  core.close();
});

test("in a story with others the host lets them in", async () => {
  const { say, places, story, known, osric } = await inn([`Osric opens the door.\n[Here: Sam, Marta, Pim, Osric]${YOURS}`], true);
  await say("Is Osric out there?");
  expect(story.stage).not.toContain(osric);
  expect(known()).not.toContain(osric);
  const [waits] = places.news;
  if (waits?.what !== "waits") throw new Error("nobody waits");
  await places.letIn(waits);
  expect(story.stage).toContain(osric);
});

test("taking back a talk takes back who came", async () => {
  const line = (n: number) => `Hm ${n}.\n[Next: ${n % 2 ? "Pim" : "Marta"}]`;
  const { playing, story, osric } = await inn([
    line(1), `Osric opens the door.\n[Here: Sam, Marta, Pim, Osric]\n[Next: Marta]`, line(3), line(4), `Hm.\n[Next: nobody]`]);
  playing.talk(5);
  for (let i = 0; i < 60; i++) await vi.advanceTimersByTimeAsync(1000);
  expect(story.stage).toContain(osric);
  await playing.takeBack();
  expect(story.stage).not.toContain(osric);
});

test("going back to where somebody left finds them gone", async () => {
  const { say, playing, story, marta } = await inn([
    `"Good night."\n[Here: Sam, Pim]${YOURS}`, `The fire cracks.${YOURS}`, `Hm.${YOURS}`]);
  await say("Sleep well, Marta.");
  expect(story.stage).not.toContain(marta);
  const left = story.branch.at(-1)!;
  await say("What a night.");
  await playing.goBack(left);
  expect(story.branch.at(-1)!.id).toBe(left.id);
  expect(story.stage).not.toContain(marta);
});

test("going back before somebody came", async () => {
  const { say, playing, story, osric } = await inn([`Hm.${YOURS}`, `Osric opens the door.\n[Here: Sam, Marta, Pim, Osric]${YOURS}`]);
  await say("Hello.");
  const first = story.branch.at(-1)!;
  await say("Is Osric out there?");
  expect(story.stage).toContain(osric);
  await playing.goBack(first);
  expect(story.stage).not.toContain(osric);
});
