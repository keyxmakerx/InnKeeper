import type { Piece } from "../../protocol/Piece";
import { wishFor } from "./encounters";
import { addEvents, eventsIn, rememberEvents, waitsFor } from "./happens";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { initSync } from "../../wasm/inn_wasm";
import { AiError, type stream } from "../ai";
import type { Preview } from "./playing.svelte";
import { wholeText } from "./sent";
import { newPersona } from "../characters/personas";
import { groupOf, inSteps, isCovered, peopleIn } from "./groups";
import { describeMoment } from "./painting";
import { emptiedIn, headings, heldIn, saidElsewhere, stampedNext, stampFor, stampIn } from "./stamps";
import { StoryPlaces } from "./places.svelte";
import { type Answer, playInn } from "./testing";
import { Suggesting } from "../suggest/suggesting.svelte";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

type Inn = Awaited<ReturnType<typeof playInn>>;
const YOURS = "\n[Next: Sam]";
const LENAS = "\n[Next: Lena]";
const at = (place: string, words: string, next = "Sam") =>
  `[Now: Day 1, evening | ${place}]\n${words}\n[Next: ${next}]`;
const later = (ms = 3000) => vi.advanceTimersByTimeAsync(ms);

async function say({ playing }: Inn, text = playing.draft) {
  playing.draft = text;
  const sent = playing.send(undefined);
  await later();
  await sent;
}

/** The inn, with a map. The user plays Sam, and Lena is another of theirs. */
async function withLena(answers: Answer[] = []) {
  const inn = await playInn([at("The common room", "Marta looks up."), ...answers]);
  const { story, store, playing, who } = inn;
  const lena = newPersona("Lena", "Quick.");
  await store.saveAll([{ id: lena.id, collection: "persona", parent: null, content: lena }]);
  // Who answers is tried in the engine. Here one reply follows each message.
  await story.save([], (now) => ({
    ...now,
    narrator: { ...now.narrator, style: { beside_cast: { speaks: "when_asked" as const } } },
    map: { ...now.map, on: true, seed: 7 },
  }));
  await playing.play(lena.id);
  await playing.play(inn.persona.id);
  await say(inn, "Good evening.");
  const known = (one: SavedMessage) => (one.present as { known: string[] }).known;
  const [marta, osric, pim] = [who.Marta, who.Osric, who.Pim].map((one) => one.character) as [string, string, string];
  return { ...inn, places: playing.places, sam: inn.persona.id, lena: lena.id, marta, osric, pim, known };
}
type Both = Awaited<ReturnType<typeof withLena>>;

/** Sam goes to the harbour with Osric. Lena stays with the others. */
async function apart(answers: Answer[] = ["The waves are high." + YOURS]) {
  const inn = await withLena(answers);
  const { playing, places, lena, marta, pim } = inn;
  playing.draft = places.goTo("The harbour", "");
  for (const one of [lena, marta, pim]) places.take(one, false);
  await say(inn);
  return inn;
}
const lenas = ({ story, lena }: Both) => groupOf(story.saved!, lena);

test("whoever stays is a group of their own, and hears nothing", async () => {
  const inn = await apart();
  const { story, sam, lena, marta, osric, pim, known, asked, places } = inn;
  expect(story.stage).toEqual([osric]);
  expect(new Set(peopleIn(story.saved!, lenas(inn)))).toEqual(new Set([lena, marta, pim]));
  const [sent, reply] = story.branch.slice(-2) as [SavedMessage, SavedMessage];
  expect(new Set(known(sent))).toEqual(new Set([sam, osric]));
  expect(new Set(known(reply))).toEqual(new Set([sam, osric]));
  expect(story.stamp?.place).toBe("The harbour");
  expect(story.stampIn(lenas(inn))?.place).toBe("The common room");
  expect(places.news).toContainEqual({ what: "split" });
  expect(asked.at(-1)).toContain("I go to the harbour.");
});

test("the screen goes to one's other persona, and each place goes on by itself", async () => {
  const inn = await apart(["The waves are high." + YOURS, "Marta shrugs." + LENAS, "A gull cries." + YOURS]);
  const { playing, story, sam, lena, asked, known } = inn;
  await playing.play(lena);
  expect(story.saved?.playing).toBe(lena);
  expect(groupOf(story.saved!, sam)).not.toBeNull();
  expect(story.stamp?.place).toBe("The common room");
  await say(inn, "Where did he go?");
  // The first message after they parted carries the whole time and place.
  expect(story.branch.at(-2)?.stamp?.stamp).toEqual({ time: "Day 1, evening", place: "The common room" });
  expect(known(story.branch.at(-1)!)).not.toContain(sam);
  expect(asked.at(-1)).toContain("Where did he go?");
  expect(asked.at(-1)).not.toContain("harbour");
  expect(asked.at(-1)).not.toContain("The waves are high");

  await playing.play(sam);
  await say(inn, "Look at that.");
  expect(asked.at(-1)).toContain("The waves are high");
  expect(asked.at(-1)).not.toContain("Where did he go?");
  expect(asked.at(-1)).not.toContain("Marta shrugs");
  // Both are the user's own, so nothing is covered.
  expect(story.branch.some(isCovered(story.saved!))).toBe(false);
});

test("the story to read says where it goes on, once it has been in two places", async () => {
  const inn = await apart(["The waves are high." + YOURS, "Marta shrugs." + LENAS, "A gull cries." + YOURS]);
  const { playing, story, sam, lena } = inn;
  const said = (covered: (one: SavedMessage) => boolean = () => false, stamps = story.saved!.stamps) => {
    const all = headings({ ...story.saved!, stamps }, story.branch, inSteps(story.branch, covered));
    return story.branch.flatMap(({ id, text }) => (all.has(id) ? [[all.get(id), text]] : []));
  };
  await playing.play(lena);
  await say(inn, "Where did he go?");
  await playing.play(sam);
  await say(inn, "Look at that.");
  const inside = "Day 1, evening, The common room";
  const outside = "Day 1, evening, The harbour";
  const last = [outside, "I go to the harbour."];
  expect(said().slice(-3)).toEqual([last, [inside, "Where did he go?"], [outside, "Look at that."]]);
  expect(said(undefined, "background")).toEqual([]);
  // What is covered names no place, and nothing is said twice because of it.
  const isLenas = ({ text }: SavedMessage) => ["Where did he go?", "Marta shrugs."].includes(text);
  expect(said(isLenas).at(-1)).toEqual(last);
});

test("a message from the other place says where it was said, whoever is played", async () => {
  const inn = await apart(["The waves are high." + YOURS, "Marta shrugs." + LENAS]);
  const { playing, story, sam, lena } = inn;
  const said = (text: string, stamps = story.saved!.stamps) => {
    const { id } = story.branch.find((one) => one.text === text)!;
    return saidElsewhere(heldIn({ ...story.saved!, stamps }, story.branch).get(id), story.stamp);
  };
  await playing.play(lena);
  expect(said("The waves are high.")).toBe("The harbour");
  await say(inn, "Where did he go?");
  await playing.play(sam);
  expect(said("Marta shrugs.")).toBe("The common room");
  expect(said("The waves are high.")).toBeUndefined();
  expect(said("Marta shrugs.", "background")).toBeUndefined();

  const there = { time: "Midnight", place: "The common room" };
  expect(saidElsewhere(there, { time: "Dawn", place: "The harbour" })).toBe("Midnight, The common room");
  expect(saidElsewhere(there, { time: "Dawn", place: "the common room" })).toBeUndefined();
  expect(saidElsewhere(undefined, there)).toBeUndefined();
});

test("a story that never split says nothing of where it goes on", async () => {
  const inn = await withLena([at("The harbour", "They all walk down.")]);
  const { story } = inn;
  await say(inn, "Come along.");
  expect(story.stamp?.place).toBe("The harbour");
  for (const may_split of [false, true]) {
    const saved = { ...story.saved!, may_split };
    expect(headings(saved, story.branch, inSteps(story.branch, () => false)).size).toBe(0);
  }
});

test("that two places cost more is said when the group splits up, not when the story is opened", async () => {
  const inn = await apart(["The waves are high." + YOURS, "A gull cries." + YOURS]);
  const { places, playing } = inn;
  const split = { what: "split" };
  await say(inn, "Look.");
  expect(places.news).not.toContainEqual(split);
  const options = (places as unknown as { options: ConstructorParameters<typeof StoryPlaces>[0] }).options;
  const again = new StoryPlaces(options);
  await again.open();
  again.sent(false);
  expect(again.news).toEqual([]);
  again.close();
  playing.close();
});

test("a reply that waits to be shown keeps nobody in another place waiting", async () => {
  let say = (_: string) => {};
  const slow = new Promise<string>((done) => (say = done));
  const inn = await apart(["The waves are high." + YOURS]);
  const { playing, story, answers } = inn;
  answers.push("Osric counts the boats.", { waits: slow }, "Marta shrugs." + LENAS);
  playing.talk(2);
  await later(500);
  expect(playing.coming).toBeDefined();
  playing.draft = "Hm";
  say("A bell rings far out.");
  await later(500);
  playing.answer(lenas(inn));
  await later();
  const texts = () => story.branch.map(({ text }) => text);
  expect(texts()).toContain("Marta shrugs.");
  expect(texts()).not.toContain("A bell rings far out.");
  expect(playing.coming).toMatchObject({ text: "A bell rings far out." });
  playing.draft = "";
  await later();
  const bell = story.branch.find(({ text }) => text === "A bell rings far out.")!;
  // Whoever is elsewhere has not heard it.
  expect(inn.known(bell)).not.toContain(inn.lena);
  expect(playing.failure).toBeUndefined();
});

test("two places take turns, and a message in one does not cut off the other", async () => {
  const inn = await apart([
    "The waves are high." + YOURS,
    { begins: "Marta begins to tell what she knows of him" },
    "A gull cries." + YOURS,
  ]);
  const { playing, story, sam, lena, asked } = inn;
  await playing.play(lena);
  await say(inn, "Tell me about him.");
  expect(playing.writing?.text).toContain("Marta begins to tell what she knows of him");
  await playing.play(sam);
  expect(playing.stretch).toBeUndefined();
  await say(inn, "Look at that.");
  expect(playing.failure).toBeUndefined();
  // One reply at a time. This one waits.
  expect(playing.stretch).toBeDefined();
  expect(asked.filter((one) => one.includes("Look at that."))).toHaveLength(0);
  expect(playing.writing?.text).toContain("Marta begins to tell what she knows of him");

  await playing.play(lena);
  const stopped = playing.stop();
  await later();
  await stopped;
  const texts = story.branch.slice(-4).map(({ text }) => text);
  expect(texts).toEqual(["Tell me about him.", "Look at that.", "Marta begins to tell what she knows of him", "A gull cries."]);
  // They hang together in one line.
  expect(story.branch.at(-1)?.after).toBe(story.branch.at(-2)?.id);
  expect(asked.at(-1)).not.toContain("Marta begins to tell what she knows of him");
});

test("what is typed in one place holds nobody in another", async () => {
  const inn = await apart([
    "The waves are high." + YOURS,
    at("The common room", "Marta talks.", "Pim Hallow"),
    ...Array<string>(8).fill("On and on.\n[Next: Marta]"),
  ]);
  const { playing, story, sam, lena } = inn;
  await story.save([], (now) => ({ ...now, talk: { ...now.talk, pause: 1 } }));
  await playing.play(lena);
  playing.talk();
  await later(200);
  await playing.play(sam);
  playing.draft = "I am still thinking";
  const before = story.branch.length;
  await later(5000);
  expect(story.branch.length).toBeGreaterThan(before);
  expect(playing.draft).toBe("I am still thinking");
  expect(playing.stretch).toBeUndefined();
});

test("coming to where the others are makes them one group again", async () => {
  const inn = await apart(["The waves are high." + YOURS, "Marta looks up again." + YOURS]);
  const { playing, places, story, lena, marta, asked, known } = inn;
  playing.draft = places.goTo("The common room", "");
  await say(inn);
  expect(story.saved?.elsewhere).toEqual([]);
  expect(story.stage).toEqual(expect.arrayContaining([lena, marta]));
  expect(places.news).toContainEqual(expect.objectContaining({ what: "met" }));
  expect(known(story.branch.at(-1)!)).toContain(lena);
  expect(asked.at(-1)).toContain("I go to the common room.");

  // Not yet, after all.
  await places.notYet(places.news.find((one) => one.what === "met")!);
  expect(groupOf(story.saved!, lena)).not.toBeNull();
});

test("a reply takes all along, and whom the user plays can stay", async () => {
  const inn = await withLena([at("The harbour", "Everybody runs to the harbour.")]);
  const { playing, places, story, sam, lena, marta, asked, known } = inn;
  await say(inn, "What is that noise?");
  const moved = places.news.find((one) => one.what === "moved")!;
  expect(places.couldStay(moved)).toContain(sam);
  await places.leaveBehind(moved, [sam, lena]);
  const reply = story.branch.at(-1)!;
  expect(known(reply)).not.toContain(sam);
  expect(known(reply)).not.toContain(lena);
  // Nobody is played there, so nothing goes on there.
  expect(story.saved?.elsewhere).toEqual([]);
  expect(story.stage).toEqual([lena]);
  expect(story.stage).not.toContain(marta);
  expect(places.news).toEqual([]);
  expect(isCovered(story.saved!)(reply)).toBe(true);
  // The story is where they are, for them and for the AI.
  expect(story.stamp?.place).toBe("The common room");
  await say(inn, "Gone, all of them.");
  const said = story.branch.find(({ text }) => text === "Gone, all of them.")!;
  expect(said.stamp?.stamp.place).toBe("The common room");
  expect(asked).not.toHaveLength(0);
  expect(playing.failure).toBeUndefined();
});

test("whoever stays forgets what was made of it", async () => {
  const inn = await withLena([
    at("The harbour", "Marta is at the harbour.", "Osric Vane"),
    ...Array<string>(8).fill("The code is lantern."),
  ]);
  const { playing, places, story, pim } = inn;
  playing.memory.close();
  await say(inn, "What is that noise?");
  const moved = places.news.find((one) => one.what === "moved")!;
  const from = story.branch.findIndex(({ id }) => id === moved.message);
  const heard = story.branch.slice(from).map(({ id }) => id);
  const act = vi.spyOn(playing.memory, "act");
  await places.leaveBehind(moved, [pim]);
  expect(act).toHaveBeenCalledWith({ type: "unheard", who: pim, messages: heard });
});

test("going back finds who was where", async () => {
  const inn = await apart(["The waves are high." + YOURS, "Marta looks up again." + YOURS]);
  const { playing, places, story, lena, osric } = inn;
  const parted = story.branch.at(-1)!;
  playing.draft = places.goTo("The common room", "");
  await say(inn);
  expect(story.saved?.elsewhere).toEqual([]);
  await playing.goBack(parted);
  expect(groupOf(story.saved!, lena)).not.toBeNull();
  expect(story.stage).toEqual([osric]);
  // And to before they parted.
  await playing.goBack(story.branch[2]!);
  expect(story.saved?.elsewhere).toEqual([]);
  expect(story.stage).toContain(lena);
});

test("with the switch off everybody comes along", async () => {
  const inn = await withLena();
  const { places, story, lena, marta } = inn;
  await story.save([], (now) => ({ ...now, may_split: false }));
  expect(places.company).toContain(marta);
  expect(places.company).not.toContain(lena);
});

test("only what nobody of one's own has heard is covered, and in a row it is one step", async () => {
  const inn = await withLena();
  const { story, sam, marta } = inn;
  const line = (present: SavedMessage["present"], from: SavedMessage["from"] = { character: marta }) =>
    story.message({ from, name: "", text: "Hm.", present });
  const covered = isCovered(story.saved!);
  expect(story.branch.some(covered)).toBe(false);
  const lines = [
    line({ known: [sam, marta] }),
    line({ known: [marta] }),
    line({ known: [marta] }),
    line("unknown"),
    line({ known: [] }, { persona: sam }),
    line({ known: [marta] }),
  ];
  expect(inSteps(lines, covered).map(({ covered, lines }) => [covered, lines.length])).toEqual([
    [false, 1],
    [true, 2],
    [false, 1],
    [false, 1],
    [true, 1],
  ]);
});

test("a persona who has just come in is where the others are with whom they stay", async () => {
  const inn = await playInn([at("The common room", "Marta looks up."), "The waves are high." + YOURS, "Marta nods." + YOURS]);
  const { story, store, playing, persona, asked } = inn;
  const { places } = playing;
  await story.save([], (now) => ({ ...now, map: { ...now.map, on: true, seed: 7 } }));
  await say(inn, "Good evening.");
  const lena = newPersona("Lena", "Quick.");
  await store.saveAll([{ id: lena.id, collection: "persona", parent: null, content: lena }]);
  await playing.play(lena.id);
  await playing.play(persona.id);
  playing.draft = places.goTo("The harbour", "");
  for (const one of places.company) places.take(one, false);
  await say(inn);
  expect(story.stampIn(groupOf(story.saved!, lena.id))?.place).toBe("The common room");
  await playing.play(lena.id);
  expect(story.stamp?.place).toBe("The common room");
  await say(inn, "Where is everybody?");
  const sent = story.branch.find(({ text }) => text === "Where is everybody?")!;
  expect(sent.stamp?.stamp.place).toBe("The common room");
  expect(asked.at(-1)).toContain("The common room");
  expect(asked.at(-1)).not.toContain("harbour");
});

test("in a story with others somebody is let in at the place where they are", async () => {
  const inn = await apart(["The waves are high." + YOURS, ...Array<string>(12).fill("Hm." + YOURS)]);
  const { playing, places, story, lena, marta, sam } = inn;
  inn.options.isShared = () => true;
  // Marta leaves the inn for the harbour, where Sam is.
  await playing.play(lena);
  await playing.ledger.change(marta, { id: "to", name: "Heading to", text: "the harbour" });
  expect(story.stage).not.toContain(marta);
  await playing.play(sam);
  const waits = () => places.news.find((one) => one.what === "waits");
  for (let round = 0; round < 8 && !waits(); round++) await say(inn, `Wave ${round}.`);
  const waiting = waits()!;
  expect(waiting).toMatchObject({ who: marta });
  expect(places.elsewhere(waiting)).toBeUndefined();
  await playing.play(lena);
  expect(places.elsewhere(waiting)).toBe("The harbour");
  await places.letIn(waiting);
  expect(story.stage).not.toContain(marta);
  expect(peopleIn(story.saved!, groupOf(story.saved!, sam))).toContain(marta);
});

test("a reply is stamped where it was written, also if the user has gone to the other place", async () => {
  let finish = (_words: string) => {};
  const waits = new Promise<string>((done) => (finish = done));
  const inn = await apart([{ waits }]);
  const { playing, story, sam, lena, known } = inn;
  expect(playing.writing).toBeDefined();
  await playing.play(lena);
  finish("The waves are high." + YOURS);
  await later();
  const reply = story.branch.find(({ text }) => text.startsWith("The waves"))!;
  expect(known(reply)).toContain(sam);
  // The message before it says it already.
  expect(reply.stamp).toBeNull();
  expect(groupOf(story.saved!, sam)).not.toBeNull();
  expect(story.stamp?.place).toBe("The common room");
});

test("whoever is elsewhere says when something there waits for the user", async () => {
  const inn = await apart([new AiError("unreachable"), "Hm." + YOURS]);
  const { playing, sam, lena } = inn;
  expect(playing.needsYou(sam)).toBe(true);
  await playing.play(lena);
  expect(playing.needsYou(sam)).toBe(true);
  expect(playing.needsYou(lena)).toBe(false);
});

test("no kind of request in one place holds a word from the other", async () => {
  // Without a word about who is next, an AI is asked.
  const inn = await apart(["HARBOURMARK, and waves.", ...Array<string>(12).fill("Hm.")]);
  const { playing, story, sam, lena, osric, marta, asked, questions, directing, model } = inn;
  await later(20_000);
  const pictured: string[] = [];
  const paint = async (id: string) => {
    const ask: typeof stream = async function* (_target, chat) {
      pictured.push(chat.messages.map(({ content }) => content).join("\n"));
      yield { type: "delta", text: "Description: A low room." };
    };
    await describeMoment(story, id, model, ask, new AbortController().signal);
  };
  const all = [asked, questions, pictured] as const;
  /** Everything that is asked for in one place. */
  const everything = async (words: string, who: string): Promise<string[]> => {
    const from = [...all.map(({ length }) => length), directing.length];
    await story.save([], (now) => ({ ...now, director: { ...now.director, model: null } }));
    await say(inn, words);
    playing.talk();
    await later(20_000);
    expect(questions.length).toBeGreaterThan(from[1]!);
    await inn.direct();
    playing.talk();
    await later(8000);
    const stopped = playing.stop();
    await later();
    await stopped;
    expect(directing.length).toBeGreaterThan(from[3]!);
    playing.draft = "((What do you think?))";
    await say(inn);
    const last = story.branch.findLast(({ present }) => present !== "unknown" && present.known.includes(who));
    await paint(last!.id);
    expect(pictured.length).toBeGreaterThan(from[2]!);
    const previews = (["narrator", { character: who }] as const).map((voice) =>
      wholeText(playing.preview(voice) as Preview),
    );
    for (const one of previews) expect(one).toContain(words);
    const directed = directing.slice(from[3]).map((one) => JSON.stringify(one));
    return [...all.flatMap((list, index) => list.slice(from[index])), ...directed, ...previews];
  };

  await playing.play(lena);
  const inside = await everything("INNMARK, says Lena.", marta);
  expect(inside.filter((one) => /HARBOURMARK|harbour/i.test(one))).toEqual([]);
  await playing.play(sam);
  const outside = await everything("Sam looks at the sea.", osric);
  expect(outside.filter((one) => one.includes("INNMARK"))).toEqual([]);
  expect(outside.some((one) => one.includes("HARBOURMARK"))).toBe(true);
}, 20_000);

test("what a suggestion for one place is made from holds nothing of the other", async () => {
  const inn = await apart(["HARBOURMARK, and waves." + YOURS, "INNMARK, says Marta." + LENAS]);
  const { playing, model, lena, sam } = inn;
  const sent: string[] = [];
  const ask: typeof stream = async function* (_target, chat) {
    sent.push(chat.messages.map(({ content }) => content).join("\n"));
    yield { type: "delta", text: "I nod." };
  };
  const suggest = async () => {
    const options = { playing, models: () => [model], fallback: () => model.ref, tuningOf: () => null };
    const instead = vi.spyOn(playing, "stream").mockImplementation(ask);
    await new Suggesting(options).suggest();
    instead.mockRestore();
    playing.draft = "";
    return sent.pop()!;
  };
  expect(await suggest()).toContain("HARBOURMARK");
  await playing.play(lena);
  await say(inn, "And now?");
  const inside = await suggest();
  expect(inside).toContain("INNMARK");
  expect(inside).not.toContain("HARBOURMARK");
  await playing.play(sam);
  expect(await suggest()).not.toContain("INNMARK");
});

test("lore that was chosen for one place is not told in the other", async () => {
  const inn = await apart([
    "The waves are high." + YOURS,
    "Osric counts the boats.",
    "A gull cries over the pier.",
    "Somebody lights a lamp far out.",
    "The rope creaks.",
  ]);
  const { playing, story } = inn;
  await inn.direct();
  inn.lore.push("The white hare");
  playing.talk();
  await later(6000);
  const stopped = playing.stop();
  await later();
  await stopped;
  expect(inn.loreAsked.length).toBeGreaterThan(0);
  const at = (group: string | null) => playing.director.loreFor(story.moment(story.branch.at(-1)!.id, undefined, group)!);
  expect(at(null)).toBeDefined();
  expect(at(lenas(inn))).toBeUndefined();
});

test("a hint of a wish is given only where the one who wishes it is", async () => {
  const HINT = "somebody hums a dance tune";
  const inn = await apart(["The waves are high." + YOURS, "Marta shrugs." + LENAS, "A gull cries." + YOURS]);
  const { playing, story, store, sam, lena, persona, asked } = inn;
  const hints = [HINT, "somebody holds out a hand"].map((text) => ({ id: crypto.randomUUID(), text }));
  const wish = { id: crypto.randomUUID(), text: "To be asked to dance", on: true, covered: false, hints };
  const { collection, parent } = store.items.get(sam)!;
  await store.saveAll([{ id: sam, collection, parent, content: { ...persona, wishes: [wish] } }]);
  await vi.waitFor(() => expect(story.persona?.wishes).toHaveLength(1));
  for (let at = 0; at < 12; at++) {
    const from = at % 2 ? inn.who.Osric : { persona: sam };
    const said = story.message({ from, name: "", text: `They count the boats, ${at}.` });
    await story.save([said], (now) => ({ ...now, newest: said.id }));
  }
  await playing.play(lena);
  await say(inn, "And now?");
  expect(asked.at(-1)).toContain("And now?");
  expect(asked.at(-1)).not.toContain(HINT);
  await playing.play(sam);
  await say(inn, "What a night.");
  expect(asked.at(-1)).toContain("What a night.");
  expect(asked.at(-1)).toContain(HINT);
  expect(story.branch.filter(({ hints }) => hints.length > 0)).toHaveLength(1);
});

test("a list in the Ledger that is written anew takes nothing along to the other place", async () => {
  // Goes everywhere by chance, but the same way each time.
  let seed = Number(process.env.SEED ?? 5);
  const chance = (below: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % below;
  };
  const inn = await withLena();
  const { playing, story, places, sam, lena, changes, known } = inn;
  await story.save([], (now) => ({ ...now, ledger: { ...now.ledger, runs: "by_itself" } }));
  const names = ["Marta Quill", "Osric Vane", "Pim Hallow"];
  /** What each thing was called when it was hidden, and by which message. */
  const things = new Map<string, string>();
  /** An AI that gives every list back whole, with all it was shown. */
  const whole = (asked: string) => {
    const shown = [...new Set(asked.match(/pebble\d+/g))];
    return Object.fromEntries(names.map((name) => [name, { hidden: shown, carries: shown.slice(0, 2) }]));
  };
  let told = 0;
  for (let round = 0; round < 24; round++) {
    await playing.play(chance(2) ? sam : lena);
    const thing = `pebble${round}`;
    if (chance(2)) {
      const to = ["The harbour", "The common room", "The mill"][chance(3)]!;
      if (to !== story.stamp?.place) {
        playing.draft = places.goTo(to, "");
        for (const one of story.stage) if (chance(2)) places.take(one, false);
      }
    }
    const here = names[chance(3)]!;
    const text = `${playing.draft}\n\n${here} hides ${thing} in a boot.`.trim();
    changes.splice(0, changes.length, ...Array.from({ length: 9 }, () => whole));
    await say(inn, text);
    await playing.ledger.read(true);
    const sent = story.branch.findLast((one) => one.text.includes(thing));
    things.set(thing, sent!.id);

    for (const who of [sam, lena]) {
      await playing.play(who);
      const group = new Set([who, ...story.stage]);
      const voices = [...story.stage].map((character) => ({ character }));
      for (const voice of ["narrator" as const, ...voices]) {
        const sentThen = wholeText(playing.preview(voice) as Preview);
        for (const [name, message] of things) {
          if (!new RegExp(`${name}\\b`).test(sentThen)) continue;
          told += 1;
          const heard = known(story.find(message)!);
          expect(heard.some((one) => group.has(one)), `${name} in round ${round}`).toBe(true);
        }
      }
    }
  }
  expect(told).toBeGreaterThan(100);
  const kept = story.branch.flatMap(({ ledger }) => ledger.changes);
  // Several things on one line, or no list was ever written anew.
  expect(kept.some(({ now }) => (String(now).match(/pebble/g) ?? []).length > 2)).toBe(true);
}, 60_000);

test("once a message is gone, the next one says what held there and not where one of them came from", async () => {
  const { story, sam, lena } = await withLena();
  const base = story.branch.at(-1)!;
  const ids = Object.fromEntries([..."abcdef"].map((name) => [name, crypto.randomUUID()]));
  const nameOf = (id: string) => Object.keys(ids).find((name) => ids[name] === id);
  const line = (name: string, known: string[], place?: string): SavedMessage => ({
    ...base,
    id: ids[name]!,
    present: { known },
    stamp: place ? { stamp: { time: "", place }, by_hand: false } : null,
  });
  // Sam goes to the mill, and then to Lena, who is at the harbour.
  const branch = [
    line("a", [sam], "The mill"),
    line("b", [lena], "The harbour"),
    line("c", [sam, lena]),
    line("d", [sam], "The barn"),
    line("e", [lena]),
    line("f", [sam]),
  ];
  const saved = { ...story.saved!, may_split: true };
  const next = (gone: string) => {
    const one = stampedNext(saved, branch, [ids[gone]!]);
    return one && [nameOf(one.id), one.stamp!.stamp.place];
  };
  expect(next("a")).toEqual(["c", "The harbour"]);
  expect(next("b")).toEqual(["c", "The harbour"]);
  expect(next("c")).toBeUndefined();
  expect(next("d")).toEqual(["f", "The barn"]);
});

test("a story that has split stays where it has gone, and one that never did goes back", async () => {
  const { story, sam, lena } = await withLena();
  const base = story.branch.at(-1)!;
  const [mill, harbour, met] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const line = (id: string, known: string[], place: string): SavedMessage => ({
    ...base,
    id,
    present: { known },
    stamp: { stamp: { time: "", place }, by_hand: false },
  });
  const saved = { ...story.saved!, elsewhere: [], may_split: true };
  const after = (branch: SavedMessage[], gone: string, now = saved) => {
    const left = branch.map((one) => (one.id === gone ? emptiedIn(now, branch, one) : one));
    expect(left.find(({ id }) => id === gone)).toMatchObject({ text: "", name: "", hidden: true });
    return [stampIn(now, left, null)?.place, stampFor(now, left, null)?.stamp.place];
  };
  // They were in two places, and met in a third.
  const split = [line(mill, [sam], "The mill"), line(harbour, [lena], "The harbour"), line(met, [sam, lena], "The barn")];
  expect(after(split, met)).toEqual(["The barn", "The barn"]);
  // Both were together all the time.
  const whole = split.map((one) => ({ ...one, present: { known: [sam, lena] } }));
  expect(after(whole, met)[0]).toBe("The harbour");
  expect(after(whole, met, { ...saved, may_split: false })[0]).toBe("The harbour");
  // One goes off, and says no more about it.
  const off = [line(mill, [sam, lena], "The mill"), line(harbour, [lena], "The harbour")];
  const apart = { ...saved, playing: sam, elsewhere: [{ id: crypto.randomUUID(), people: [lena] }] };
  const left = off.map((one) => (one.id === harbour ? emptiedIn(apart, off, one) : one));
  expect(stampIn(apart, left, apart.elsewhere[0]!.id)?.place).toBe("The harbour");
  expect(stampIn(apart, left, null)?.place).toBe("The mill");
});

test("a secret comes out only in the group of the one whose it is", async () => {
  const inn = await apart(["The waves are high." + YOURS, "Marta shrugs." + LENAS, "A gull cries." + YOURS]);
  const { playing, story, store, sam, lena, marta, osric, pim } = inn;
  const secret = async (whose: string, text: string) => {
    await wishFor(story, text, "later", whose);
    return eventsIn(story).find(({ plan }) => plan?.reveals?.piece === whose)!;
  };
  const begin = (event: Piece) =>
    addEvents(playing, story.branch.findLast(({ hidden }) => !hidden)!, [{ event: event.id, change: "started" }]);
  const kept = (text: string) => {
    const all = [...store.items.values()].filter(({ collection }) => collection === "memory").map((one) => JSON.stringify(one));
    const found = all.filter((one) => one.includes(text));
    return found.map((one) => [sam, lena, marta, osric, pim].filter((id) => one.includes(id)));
  };
  const [duke, thief] = [await secret(osric, "Osric is a duke."), await secret(marta, "Marta is a thief.")];
  // The newest message was heard at the harbour, by Sam and Osric.
  expect(waitsFor(story, thief)).toBe(marta);
  expect(await begin(thief)).toBe(false);
  expect(waitsFor(story, duke)).toBeUndefined();
  expect(await begin(duke)).toBe(true);
  const narrate = async () => {
    const told = story.message({ from: "narrator", name: "", text: "A rider calls it out." });
    await story.trySave([told], (now) => ({ ...now, newest: told.id }));
    await rememberEvents(playing, told.id, []);
  };

  await playing.play(lena);
  await say(inn, "Where did he go?");
  // What is told here is not what waits to be told at the harbour.
  await narrate();
  expect(kept("a duke")).toEqual([]);
  expect(waitsFor(story, thief)).toBeUndefined();
  expect(await begin(thief)).toBe(true);
  await narrate();
  expect(kept("a thief")).toEqual([[lena, marta, pim]]);
  expect(kept("a duke")).toEqual([]);
  await playing.play(sam);
  await narrate();
  expect(kept("a duke")).toEqual([[sam, osric]]);
  expect(kept("a thief")).toEqual([[lena, marta, pim]]);
});
