import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { type Answer, playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

type Inn = Awaited<ReturnType<typeof playInn>>;
const YOURS = "\n[Next: Sam]";
const at = (place: string, words: string) => `[Now: Day 1, evening | ${place}]\n${words}${YOURS}`;

async function say({ playing }: Inn, text = playing.draft) {
  playing.draft = text;
  const sent = playing.send(undefined);
  await vi.advanceTimersByTimeAsync(3000);
  await sent;
}
/** The inn, with a map, once the story has said where it is. */
async function inTheInn(answers: Answer[] = []) {
  const inn = await playInn([at("The common room", "Marta looks up."), ...answers]);
  await inn.story.save([], (now) => ({ ...now, map: { ...now.map, on: true, seed: 7 } }));
  await say(inn, "Good evening.");
  const { playing, story, who } = inn;
  const newest = () => story.branch.at(-1)!;
  const known = () => (newest().present as { known: string[] }).known;
  return { ...inn, places: playing.places, newest, known, marta: who.Marta.character, osric: who.Osric.character };
}

test("going somewhere is sent with the message, without whoever stays", async () => {
  const inn = await inTheInn(["Snow.\n[Next: Sam]"]);
  const { playing, places, story, marta, osric } = inn;
  expect(places.news).toEqual([]);
  expect(places.company).toContain(marta);
  playing.draft = places.goTo("The harbour", "I take the lamp.");
  expect(playing.draft).toBe("I take the lamp.\n\nI go to the harbour.");
  places.take(marta, false);
  await say(inn);

  const sent = story.branch.at(-2)!;
  expect(sent.stamp).toEqual({ stamp: { time: "Day 1, evening", place: "The harbour" }, by_hand: true });
  expect(sent.present).toEqual({ known: expect.not.arrayContaining([marta]) });
  expect(inn.known()).toContain(osric);
  expect(inn.known()).not.toContain(marta);
  expect(story.stage).not.toContain(marta);
  expect(places.going).toBeUndefined();
  // They did it themselves, so there is nothing to tell them.
  expect(places.news).toEqual([]);

  // Whoever was left behind is there on the way back.
  playing.draft = places.goTo("The common room", "");
  await say(inn);
  expect(story.stage).toContain(marta);
  expect(places.news).toMatchObject([{ what: "came", who: marta }]);
  expect(inn.known()).toContain(marta);
});

test("a place with the longest name can be gone to, and the story is there", async () => {
  const inn = await inTheInn(["Snow.\n[Next: Sam]"]);
  const { playing, places, story } = inn;
  const long = "The harbour of a hundred lamps ".padEnd(200, "x");
  playing.draft = places.goTo(long, "");
  await say(inn);
  expect(story.branch.at(-2)!.stamp?.stamp.place).toBe(long);
  expect(story.branch.at(-1)!.text).toBe("Snow.");
  expect(story.stamp?.place).toBe(long);
});

test("a place whose name goes over two lines can be gone to", async () => {
  const inn = await inTheInn(["Snow.\n[Next: Sam]"]);
  const { playing, places, story } = inn;
  playing.draft = places.goTo("The old\r\n mill\n", "");
  expect(playing.draft).toBe("I go to the old mill.");
  await say(inn);
  expect(story.branch.at(-2)!.stamp?.stamp.place).toBe("The old mill");
  expect(story.branch.at(-1)!.text).toBe("Snow.");
});

test("staying after all takes back only the words that came with it", async () => {
  const { places } = await inTheInn();
  expect(places.stay(places.goTo("The harbour", "Well."))).toBe("Well.");
  const changed = `${places.goTo("The harbour", "")} Slowly.`;
  expect(places.stay(changed)).toBe(changed);
  // Another place takes the place of the first.
  const first = places.goTo("The harbour", "");
  expect(places.goTo("The mill", first)).toBe("I go to the mill.");
});

test("something said about the story moves nobody", async () => {
  const inn = await inTheInn(["Of course."]);
  const { playing, places, story } = inn;
  playing.draft = places.goTo("The harbour", "");
  const sent = playing.send({ only: "narrator" });
  await vi.advanceTimersByTimeAsync(3000);
  await sent;
  expect(story.stamp?.place).toBe("The common room");
  expect(places.going?.place).toBe("The harbour");
});

test("a reply that moves the scene says so, and somebody can have stayed", async () => {
  const inn = await inTheInn([at("The harbour", "They walk down.")]);
  const { places, story, marta, osric } = inn;
  await say(inn, "Let us go.");
  const [moved] = places.news;
  if (moved?.what !== "moved") throw new Error("not moved");
  expect(moved.place).toBe("The harbour");
  const speaker = story.branch.at(-1)!.from as { character: string };
  const other = [marta, osric].find((one) => one !== speaker.character)!;
  // Whoever spoke there is there.
  expect(places.couldStay(moved)).not.toContain(speaker.character);
  await places.leaveBehind(moved, [other]);
  expect(inn.known()).not.toContain(other);
  expect(story.stage).not.toContain(other);
  // The message before it they did hear.
  expect(story.branch.at(-2)!.present).toEqual({ known: expect.arrayContaining([other]) });
});

test("the scene can be put back where it was", async () => {
  const inn = await inTheInn([at("The harbour", "They walk down.")]);
  const { places, story } = inn;
  await say(inn, "Let us go.");
  const [moved] = places.news;
  if (moved?.what !== "moved") throw new Error("not moved");
  await places.notMoved(moved);
  expect(story.stamp?.place).toBe("The common room");
  expect(places.news).toEqual([]);
});

const heading = { message: 2, who: "Osric", line: "Heading to", now: "the harbour" };

test("whoever sets out leaves the scene, hears no more, and can be kept", async () => {
  const inn = await playInn(["Marta nods.\n[Next: Sam]"]);
  await inn.story.save([], (now) => ({ ...now, map: { ...now.map, on: true, seed: 7 } }));
  const osric = inn.who.Osric.character;
  inn.changes.push([{ ...heading, who: inn.story.nameOf(inn.who.Osric) }]);
  // Otherwise chance decides who answers, and whoever speaks has not left.
  inn.playing.chosen = inn.who.Marta;
  await say(inn, "Good evening.");
  const { places } = inn.playing;
  expect(places.news).toEqual([{ what: "left", who: osric, to: "the harbour" }]);
  expect(inn.story.stage).not.toContain(osric);

  const [left] = places.news;
  if (left?.what !== "left") throw new Error("nobody left");
  await places.notYet(left);
  expect(inn.story.stage).toContain(osric);
  expect(places.news).toEqual([]);
  const page = inn.playing.ledger.pages((id) => ({ id, name: id })).find(({ who }) => who.id === osric)!;
  expect(page.lines.map(({ name }) => name)).not.toContain("Heading to");
});

test("whoever changes their mind stays", async () => {
  const inn = await playInn(["Marta nods.\n[Next: Sam]"]);
  await inn.story.save([], (now) => ({ ...now, map: { ...now.map, on: true, seed: 7 } }));
  const who = inn.story.nameOf(inn.who.Osric);
  inn.changes.push([
    { ...heading, who },
    { ...heading, who, message: 3, now: null },
  ]);
  inn.playing.chosen = inn.who.Marta;
  await say(inn, "Good evening.");
  expect(inn.playing.places.news).toEqual([]);
  expect(inn.story.stage).toContain(inn.who.Osric.character);
});

test("whoever arrives where the persona is comes into the scene", async () => {
  const inn = await inTheInn();
  const { places, story, osric } = inn;
  const { ledger } = inn.playing;
  // On the way there, and the persona goes too.
  inn.changes.push([]);
  const line = { id: "to", name: "Heading to", text: "the harbour" };
  await ledger.change(osric, line);
  expect(story.stage).not.toContain(osric);
  inn.playing.draft = places.goTo("The harbour", "");
  await say(inn);
  for (let round = 0; round < 6 && !story.stage.includes(osric); round++) await say(inn, "Snow.");
  expect(story.stage).toContain(osric);
  const came = places.news.find((one) => one.what === "came");
  if (came?.what !== "came") throw new Error("nobody came");
  await places.notYet(came);
  expect(story.stage).not.toContain(osric);
  // They do not come again with the next message.
  await say(inn, "More snow.");
  expect(story.stage).not.toContain(osric);
});

test("in a story with others the host lets in whoever is there", async () => {
  const inn = await inTheInn();
  const { places, story, osric } = inn;
  inn.options.isShared = () => true;
  await inn.playing.ledger.change(osric, { id: "to", name: "Heading to", text: "the harbour" });
  inn.playing.draft = places.goTo("The harbour", "");
  await say(inn);
  const waits = () => places.news.find((one) => one.what === "waits");
  for (let round = 0; round < 6 && !waits(); round++) await say(inn, "Snow.");
  expect(story.stage).not.toContain(osric);
  expect(waits()).toMatchObject({ who: osric });
  await places.letIn(waits()!);
  expect(story.stage).toContain(osric);
  expect(waits()).toBeUndefined();
});

test("without a map nobody comes or goes", async () => {
  const inn = await playInn([at("The common room", "Hm."), at("The harbour", "They walk down.")]);
  await inn.story.save([], (now) => ({ ...now, map: { ...now.map, on: false } }));
  await say(inn, "Good evening.");
  await say(inn, "Let us go.");
  expect(inn.playing.places.news).toEqual([]);
});

test("closing takes everything off the page", async () => {
  const inn = await inTheInn();
  const { playing, places } = inn;
  playing.draft = places.goTo("The harbour", "");
  inn.store.close();
  expect(places.going).toBeUndefined();
  expect(places.news).toEqual([]);
  expect(places.map.crowd.people).toEqual([]);
});
