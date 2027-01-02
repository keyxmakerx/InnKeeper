import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { newPiece } from "../../engine";
import { initSync } from "../../wasm/inn_wasm";
import { goesTo, isSaidCloser } from "./places.svelte";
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
  // Who answers is tried in the engine. Here one reply follows each message.
  await inn.story.save([], (now) => ({
    ...now,
    narrator: { ...now.narrator, style: { beside_cast: { speaks: "when_asked" as const } } },
    map: { ...now.map, on: true, seed: 7 },
  }));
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

test("taking back a talk leaves out whom the group met on the way", async () => {
  const inn = await inTheInn([
    "Snow.\n[Next: Sam]",
    "Cold.\n[Next: Osric]",
    "[Now: Day 1, night | The common room]\nBack in the warmth.\n[Next: Osric]",
    "Ah.\n[Next: nobody]",
  ]);
  const { playing, places, story, marta } = inn;
  playing.draft = places.goTo("The harbour", "");
  places.take(marta, false);
  await say(inn);
  const { place } = story.saved!.cast.find(({ piece }) => piece === marta)!;
  playing.talk(5);
  for (let i = 0; i < 40; i++) await vi.advanceTimersByTimeAsync(1000);
  expect(story.stage).toContain(marta);
  await playing.takeBack();
  expect(story.saved!.cast.find(({ piece }) => piece === marta)?.place).toBe(place);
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

test("the same place in other words is no other place", async () => {
  const other = ["The common room of the inn", "The mill"];
  const inn = await inTheInn(other.map((place) => at(place, "The fire cracks.")));
  const { places, story } = inn;
  const said = async () => {
    await say(inn, "Hm.");
    return places.news;
  };
  expect(await said()).toEqual([]);
  expect(story.stamp?.place).toBe("The common room of the inn");
  expect(await said()).toMatchObject([{ what: "moved" }]);
});

test("an inn stays one place by its short name, and somebody can stay outside of a room in it", async () => {
  const inn = await inTheInn([at("The Lantern", "The fire cracks."), at("The bedroom", "The door closes.")]);
  const { places, story } = inn;
  const isAt = (who: string) => places.map.crowd.people.find(({ id }) => id === who)?.place;
  await say(inn, "Hm.");
  expect(places.news).toEqual([]);
  await say(inn, "Good night.");
  const [moved] = places.news;
  if (moved?.what !== "moved") throw new Error("not moved");
  expect(moved.place).toBe("The bedroom");
  const [other] = places.couldStay(moved);
  await places.leaveBehind(moved, [other!]);
  expect(story.stage).not.toContain(other);
  // Both are in the inn, and there is no second one.
  const lantern = places.map.here!;
  expect(places.map.nameOf(lantern)).toBe("The Lantern Inn");
  expect(isAt(other!)).toBe(lantern);
  expect(places.map.ground.spots.map(({ place }) => places.map.nameOf(place)).sort()).toEqual(["Greywether Pass", "The Lantern Inn"]);
});

test("back in the room where somebody was left, they are there, and whoever went away before is not", async () => {
  const inn = await inTheInn([
    `Pim says good night and goes.${YOURS}`.replace("\n", "\n[Here: Sam, Marta Quill, Osric Vane]\n"),
    at("Upstairs corridor, The Lantern Inn", "The door closes.").replace("\n[Next", "\n[Here: Sam, Osric Vane]\n[Next"),
    at("The attic, The Lantern Inn", "Dust."),
    at("Common room, The Lantern Inn", "Porridge is on."),
  ]);
  const { places, story, known, marta, osric, who } = inn;
  const pim = who.Pim.character;
  expect(story.stage).toContain(marta);
  await say(inn, "Good night, Pim.");
  expect(story.stage).not.toContain(pim);
  await say(inn, "Osric and I go upstairs.");
  expect(story.stage).toEqual([osric]);
  await say(inn, "One more floor.");
  expect(story.stage).toEqual([osric]);
  await say(inn, "In the morning we go down again.");
  expect([...story.stage].sort()).toEqual([marta, osric].sort());
  expect(places.news).toContainEqual({ what: "came", who: marta, message: story.saved!.newest });
  // They have heard the reply that is told in their room, and nothing before it.
  expect(known()).toContain(marta);
  for (const { present } of story.branch.slice(-5, -1)) expect(present).toEqual({ known: expect.not.arrayContaining([marta]) });
  const [came] = places.news.filter((one) => one.what === "came");
  await places.notYet(came!);
  expect(known()).not.toContain(marta);
  expect(story.stage).toEqual([osric]);
});

test("whoever was left at a place that is no room has heard the reply that comes back there", async () => {
  const inn = await inTheInn([
    at("The Far Lighthouse", "The sea is loud."),
    at("Kelder Jetty", "Nets everywhere.").replace("\n[Next", "\n[Here: Sam, Osric Vane]\n[Next"),
    at("The road to the Far Lighthouse", "Grass.").replace("\n[Next", "\n[Here: Sam, Osric Vane]\n[Next"),
    at("The Far Lighthouse", "The lamp turns."),
  ]);
  const { places, story, known, marta, osric } = inn;
  await say(inn, "To the lighthouse!");
  expect(story.stage).toContain(marta);
  await say(inn, "Osric and I go down to the jetty.");
  expect(story.stage).toEqual([osric]);
  // The road there is not there yet.
  await say(inn, "Back again.");
  expect(known()).not.toContain(marta);
  await say(inn, "Here we are.");
  expect(places.news).toContainEqual({ what: "came", who: marta, message: story.saved!.newest });
  expect(known()).toContain(marta);
  for (const { present } of story.branch.slice(-5, -1)) expect(present).toEqual({ known: expect.not.arrayContaining([marta]) });
  await places.notYet(places.news.find((one) => one.what === "came")!);
  expect(known()).not.toContain(marta);
});

test("at a table with others whoever is back waits for the host, and has heard nothing until then", async () => {
  const inn = await inTheInn([
    at("The attic, The Lantern Inn", "Dust.").replace("\n[Next", "\n[Here: Sam, Osric Vane]\n[Next"),
    at("Common room, The Lantern Inn", "Porridge is on."),
  ]);
  const { places, story, known, marta } = inn;
  await say(inn, "Osric and I go upstairs.");
  expect(story.stage).not.toContain(marta);
  inn.options.isShared = () => true;
  await say(inn, "In the morning we go down again.");
  expect(places.news).toContainEqual({ what: "waits", who: marta, message: story.saved!.newest });
  expect(known()).not.toContain(marta);
});

test("a room and the house that it is in are one place, and two of its rooms are not", async () => {
  const inn = await inTheInn(
    ["The granary", "The mill", "The granary", "The mill", "The loft"].map((place) => at(place, "It creaks.")),
  );
  const { places } = inn;
  const said = async () => {
    await say(inn, "Hm.");
    return places.news.map((one) => one.what === "moved" && one.place);
  };
  expect(await said()).toEqual(["The granary"]);
  expect(await said()).toEqual(["The mill"]);
  const mill = "loose:mill";
  const made = () => places.map.maps.atlas.maps.filter((map) => !map.laid_out);
  places.map.begin();
  expect(places.map.take([{ inside: { place: "loose:granary", inside: mill } }])).toBe(true);
  expect(made()).toHaveLength(1);
  expect(await said()).toEqual([]);
  // The same when the mill has a map of its own.
  expect(places.map.take([{ map_of: { place: mill, id: crypto.randomUUID(), name: "" } }])).toBe(true);
  expect(made()).toHaveLength(2);
  expect(await said()).toEqual([]);
  expect(await said()).toEqual(["The loft"]);
});

test("names that say one place more closely, and names that do not", () => {
  const same = [
    ["The common room", "common room"],
    ["The common room", "The common room of the inn"],
    ["The common room", "The inn's common room"],
    ["Harbour", "At the old harbour"],
    ["The inn", "The inn, by the fire"],
    ["The inn", "Inside the inn"],
    ["The inn", "The cellar of the inn"],
  ] as const;
  const others = [
    ["The common room", "The kitchen"],
    ["The harbour", "The harbour tower"],
    ["The inn", "The road to Pinninn"],
    ["The mill", "The path near the mill bridge"],
    ["The inn", ""],
    ["The mill", "The road to the mill"],
    ["The inn", "The yard behind the inn"],
    ["The inn", "Outside the inn"],
    ["The hall", "The roof above the hall"],
    ["The gate", "In front of the gate"],
    ["The gate", "Next to the gate"],
    ["The gate", "Across from the gate"],
  ] as const;
  for (const [one, two] of [...same, ...others]) {
    const is = same.some((pair) => pair[0] === one && pair[1] === two);
    expect([one, two, isSaidCloser(one, two), isSaidCloser(two, one)]).toEqual([one, two, is, is]);
  }
});

const nearby = ({ story }: Inn, who: string) =>
  story.save([], (now) => ({ ...now, cast: now.cast.map((one) => (one.piece === who ? { ...one, place: "nearby" as const } : one)) }));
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

test("whoever walks along with the user stays in the scene, also where the user set out before", async () => {
  const inn = await playInn(["Marta nods.\n[Next: Sam]", "Marta waves.\n[Next: Sam]"]);
  await inn.story.save([], (now) => ({ ...now, map: { ...now.map, on: true, seed: 7 } }));
  const osric = inn.who.Osric.character;
  const own = { ...heading, who: "Sam" };
  inn.changes.push([own], [{ ...heading, who: inn.story.nameOf(inn.who.Osric) }]);
  for (const text of ["I go to the harbour.", "Come along, Osric."]) {
    inn.playing.chosen = inn.who.Marta;
    await say(inn, text);
    await inn.playing.ledger.read(true);
  }
  const noted = inn.story.branch.flatMap(({ ledger }) => ledger.changes).filter(({ line }) => line === "heading");
  expect(noted).toHaveLength(2);
  expect(inn.story.stage).toContain(osric);
  expect(inn.playing.places.news).toEqual([]);
});

test("whoever is here by the reply's own list has not left, whatever the Ledger says", async () => {
  const inn = await playInn(["Marta nods.\n[Here: Sam, Marta, Pim, Osric]\n[Next: Sam]"]);
  await inn.story.save([], (now) => ({ ...now, map: { ...now.map, on: true, seed: 7 } }));
  inn.changes.push([{ ...heading, who: inn.story.nameOf(inn.who.Osric) }]);
  inn.playing.chosen = inn.who.Marta;
  await say(inn, "Good evening.");
  expect(inn.story.branch.flatMap(({ ledger }) => ledger.changes)).toMatchObject([{ line: "heading" }]);
  expect(inn.story.stage).toContain(inn.who.Osric.character);
  expect(inn.playing.places.news).toEqual([]);
});

test("whoever is called does not come from another place on the map", async () => {
  const inn = await inTheInn(["Snow.\n[Next: Sam]", "Cold.\n[Next: Sam]"]);
  const { playing, places, story, marta } = inn;
  playing.draft = places.goTo("The harbour", "");
  places.take(marta, false);
  await say(inn);
  await story.save([], (now) => ({
    ...now,
    cast: now.cast.map((one) => (one.piece === marta ? { ...one, place: "nearby" as const } : one)),
  }));
  await say(inn, '"Marta?"');
  expect(story.stage).not.toContain(marta);
});

test("whoever is called where the user goes is there, has heard it and answers", async () => {
  const inn = await inTheInn([at("The harbour", "Gulls."), '"Show me."\n[Next: Sam]']);
  const { playing, places, story, marta, osric } = inn;
  playing.draft = places.goTo("The harbour", "");
  places.take(marta, false);
  await say(inn);
  await story.save([], (now) => ({
    ...now,
    cast: now.cast.map((one) => (one.piece === marta ? { ...one, place: "nearby" as const } : one)),
  }));
  await say(inn, "i go back to the common room. marta can you look at my hand");
  expect(story.stage).toContain(marta);
  const sent = story.branch.at(-2)!;
  expect(sent.stamp?.stamp.place).toBe("The common room");
  expect(sent.present).toEqual({ known: expect.arrayContaining([marta]) });
  expect(story.branch.at(-1)!.from).toEqual({ character: marta });
  expect(story.stage).toContain(osric);
});

test.each([
  "marta can you tell me how i get to the common room",
  "marta can you bring the lamp to the common room",
  "marta can you come over, i dont want to go to the common room",
])("nobody goes anywhere by %s", async (text) => {
  const inn = await inTheInn([at("The harbour", "Gulls."), '"Hm."\n[Next: Sam]']);
  const { playing, places, story, marta } = inn;
  playing.draft = places.goTo("The harbour", "");
  places.take(marta, false);
  await say(inn);
  await nearby(inn, marta);
  await say(inn, text);
  expect(story.stamp?.place).toBe("The harbour");
});

test("whoever is called where the Ledger has them has heard it too", async () => {
  const inn = await inTheInn(["Marta goes.\n[Next: Sam]", '"Show me."\n[Next: Sam]']);
  const { story, marta } = inn;
  inn.changes.push([{ ...heading, who: story.nameOf(inn.who.Marta) }]);
  await say(inn, "See you there.");
  await inn.playing.ledger.read(true);
  await nearby(inn, marta);
  await say(inn, "i go to the harbour. marta can you look at my hand");
  const sent = story.branch.at(-2)!;
  expect(sent.stamp?.stamp.place).toBe("the harbour");
  expect(sent.present).toEqual({ known: expect.arrayContaining([marta]) });
  expect(story.branch.at(-1)!.from).toEqual({ character: marta });
});

test("whoever came where the story did not go after all has heard nothing of it", async () => {
  const inn = await inTheInn([at("The harbour", "Gulls."), "Osric nods.\n[Next: Sam]"]);
  const { playing, places, story, who, marta, osric } = inn;
  playing.draft = places.goTo("The harbour", "");
  places.take(marta, false);
  await say(inn);
  await nearby(inn, marta);
  playing.chosen = who.Osric;
  await say(inn, "i go back to the common room. marta can you look at my hand");
  const heard = () => story.branch.slice(-2).map(({ present }) => (present as { known: string[] }).known);
  expect(heard()).toEqual([expect.arrayContaining([marta, osric]), expect.arrayContaining([marta, osric])]);

  await places.notMoved(places.news.find((one) => one.what === "moved")!);
  expect(story.stage).not.toContain(marta);
  expect(story.stampIn(null)?.place).toBe("The harbour");
  for (const known of heard()) {
    expect(known).not.toContain(marta);
    expect(known).toContain(osric);
  }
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

/** The scene director is a model that writes, and says this about where Sam is. */
async function directed(answers: Answer[]) {
  const inn = await inTheInn([...answers]);
  const { story, model, fills } = inn;
  await story.save([], (now) => ({ ...now, director: { ...now.director, model: model.ref, marks: false } }));
  const says = (words: string) => {
    fills.push((form) => {
      const [, number, rest = ""] = /Question (\d+): Where is Sam([^]*)/.exec(form) ?? [];
      const option = new RegExp(`(\\d) = ${words}`).exec(rest)?.[1];
      return `${number}: ${option}`;
    });
  };
  return { ...inn, says };
}

test("whoever the user goes away from stays behind, and the story is at the place they named", async () => {
  const inn = await directed([at("The harbour", "Gulls."), at("The common room", "Hm."), at("The harbour", "Waves."), "Cold.\n[Next: Sam]"]);
  const { says, places, story, marta, osric } = inn;
  places.news = [];
  // The harbour is known from here on.
  says("somewhere else, together");
  await say(inn, '"Come on." We walk down to the water.');
  says("somewhere else, together");
  await say(inn, "We go back to the common room.");
  expect(story.stage).toContain(marta);
  expect(places.news).toMatchObject([{ what: "moved", place: "The common room" }]);

  says("somewhere else, without");
  await say(inn, '"Back soon." I walk down to the harbour.');
  const sent = story.branch.find(({ text }) => text.includes("Back soon"))!;
  expect(sent.stamp).toEqual({ stamp: { time: "Day 1, evening", place: "The harbour" }, by_hand: true });
  expect(sent.present).toEqual({ known: expect.not.arrayContaining([marta]) });
  expect(story.stage).not.toContain(marta);
  expect(story.stage).not.toContain(osric);
  // They answer for the place where the user is now, and nobody left behind does.
  expect([{ character: marta }, { character: osric }]).not.toContainEqual(story.branch.at(-1)!.from);
  const moved = places.news.find((one) => one.what === "moved");
  const left = places.news.filter((one) => one.what === "left");
  expect(left.map(({ who }) => who)).toEqual(expect.arrayContaining([marta, osric]));

  // It was wrong: everybody is here, and has heard it.
  await places.notMoved(moved!);
  expect(story.stage).toEqual(expect.arrayContaining([marta, osric]));
  expect(story.stampIn(null)?.place).toBe("The common room");
  expect(story.find(sent.id)!.present).toEqual({ known: expect.arrayContaining([marta, osric]) });
  expect(places.news).toEqual([]);
});

test("whoever the user goes away from with a goodbye was not called, and whoever is called after that was", async () => {
  const inn = await directed(["Dark.\n[Next: Sam]", "Gulls.\n[Next: Sam]"]);
  const { says, places, story, marta } = inn;
  says("somewhere else, without");
  await say(inn, '"Wait here, Marta." I walk out into the night.');
  expect(story.stage).not.toContain(marta);
  expect(places.news).toContainEqual(expect.objectContaining({ what: "left", who: marta }));
  expect(places.called).toEqual([]);

  says("here");
  await say(inn, '"Marta, come out here!"');
  expect(places.called).toEqual([marta]);
});

test("whoever stays behind by hand with a goodbye was not called", async () => {
  const inn = await inTheInn(["Gulls.\n[Next: Sam]"]);
  const { playing, places, story, osric } = inn;
  playing.draft = places.goTo("The harbour", '"Good night, Osric!"');
  places.take(osric, false);
  await say(inn);
  expect(story.stage).not.toContain(osric);
  // They did it themselves, so there is nothing to tell them, and nothing to offer.
  expect(places.news).toEqual([]);
  expect(places.called).toEqual([]);
});

test("whoever is called at the place where the user goes alone is not left behind", async () => {
  const inn = await directed([at("The harbour", "Gulls."), '"Show me."\n[Next: Sam]']);
  const { says, places, story, marta, osric } = inn;
  inn.playing.draft = places.goTo("The harbour", "");
  places.take(marta, false);
  await say(inn);
  await story.save([], (now) => ({
    ...now,
    cast: now.cast.map((one) => (one.piece === marta ? { ...one, place: "nearby" as const } : one)),
  }));
  says("somewhere else, without");
  await say(inn, "i go back to the common room. marta can you look at my hand");
  expect(story.stage).toContain(marta);
  expect(story.stage).not.toContain(osric);
  expect(story.branch.at(-1)!.from).toEqual({ character: marta });
});

test("somebody who stays behind can come along after all", async () => {
  const inn = await directed(["Dark.\n[Next: Sam]"]);
  const { says, places, story, marta } = inn;
  says("somewhere else, without");
  await say(inn, "I walk out into the night.");
  expect(story.stage).not.toContain(marta);
  const left = places.news.find((one) => one.what === "left" && one.who === marta);
  if (left?.what !== "left") throw new Error("nobody was left");
  await places.notYet(left);
  expect(story.stage).toContain(marta);
  expect(inn.known()).toContain(marta);
});

test("who only tells of going, or says so aloud, moves nobody", async () => {
  const inn = await directed(["Hm.\n[Next: Sam]", "Aye.\n[Next: Sam]"]);
  const { says, places, story, marta, forms } = inn;
  says("still here");
  await say(inn, "I remember how I walked to the harbour.");
  expect(forms.join()).toContain("Where is Sam");
  const asked = forms.length;
  await say(inn, '"Yesterday I went to the harbour."');
  expect(forms.slice(asked).join()).not.toContain("Where is Sam");
  expect(story.stage).toContain(marta);
  expect(places.news).toEqual([]);
});

test("whoever is picked to answer does not hide that the user may have gone", async () => {
  const inn = await directed([at("The harbour", "Gulls."), at("The common room", "Hm."), "Aye.\n[Next: Sam]"]);
  const { says, places, playing, marta } = inn;
  says("somewhere else, together");
  await say(inn, "We walk down to the water.");
  says("somewhere else, together");
  await say(inn, "We go back to the common room.");
  places.news = [];
  playing.chosen = { character: marta };
  says("still here");
  await say(inn, '"Come." I walk to the harbour.');
  expect(places.news).toMatchObject([{ what: "way", place: "The harbour" }]);
});

test("a slow scene director is waited for only if the user seems to go somewhere", async () => {
  const inn = await directed(["Hm.\n[Next: Sam]", "Aye.\n[Next: Sam]"]);
  const { says, story, playing, marta } = inn;
  playing.director.took = 4000;
  says("somewhere else, without");
  await say(inn, "Evening Marta, cold out there.");
  expect(story.stage).toContain(marta);
  playing.director.took = 4000;
  says("somewhere else, without");
  await say(inn, "I walk out into the night.");
  expect(story.stage).not.toContain(marta);
});

test("without a scene director the user is asked about a place that the story knows", async () => {
  const inn = await inTheInn([at("The harbour", "Gulls."), at("The common room", "Hm."), "Ah.\n[Next: Sam]", "So.\n[Next: Sam]"]);
  const { places, story, marta } = inn;
  await say(inn, "We walk down to the water.");
  await say(inn, "We turn back.");
  await say(inn, 'I look at the harbour. "To the harbour?"');
  expect(places.news).toEqual([]);
  await say(inn, '"Come." I walk to the harbour.');
  const [way] = places.news;
  expect(places.news).toMatchObject([{ what: "way", place: "The harbour" }]);
  expect(story.stampIn(null)?.place).toBe("The common room");
  if (way?.what !== "way") throw new Error("nothing was asked");
  await places.goThere(way);
  expect(story.stampIn(null)?.place).toBe("The harbour");
  expect(story.stage).toContain(marta);
  expect(places.news).toMatchObject([{ what: "moved", place: "The harbour" }]);
});

test("a name of several words is found without its first ones", () => {
  const clock = "Ruth's clock shop";
  expect(goesTo("I walk across the street to the clock shop.", clock)).toBeGreaterThan(0);
  expect(goesTo("I go to Ruth’s clock shop", clock)).toBeGreaterThan(0);
  expect(goesTo("I look at the clock shop.", clock)).toBe(-1);
  expect(goesTo("I walk to the shop.", clock)).toBe(-1);
  expect(goesTo("I go to the innkeeper.", "The inn")).toBe(-1);
  expect(goesTo("I go to (a+)+ and wait", "(a+)+")).toBeGreaterThanOrEqual(-1);
});

test("whoever names a hidden place by chance is not told that there is one", async () => {
  const inn = await inTheInn([at("The common room", "Hm."), at("The common room", "Hm."), at("The common room", "Hm.")]);
  const { places, store, story } = inn;
  const place = (name: string, spoiler: boolean) => ({ ...newPiece({ built_in: "place" }, []), name, spoiler, summary: "Grey." });
  const lore = [place("Silver Mine", true), place("Old Quarry", false)];
  await store.saveAll(lore.map((one) => ({ id: one.id, collection: "lore" as const, parent: story.saved!.books[0]!, content: one })));
  const news = async (words: string) => {
    places.news = [];
    await say(inn, words);
    return places.news;
  };
  expect(await news("I walk to the Silver Mine.")).toEqual([]);
  expect(await news("I walk to the Old Quarry.")).toMatchObject([{ what: "way", place: "Old Quarry" }]);
  // By now it has been spoken of, and stands on the map with its name.
  expect(await news("I walk to the Silver Mine.")).toMatchObject([{ what: "way", place: "Silver Mine" }]);
});
