import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync } from "svelte";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { initSync } from "../../wasm/inn_wasm";
import { decide, makePicture, type Readers } from "../ai";
import { Story } from "../chat/story.svelte";
import type { HostBook } from "./book";
import { gate } from "./gate";
import { closeAll, later, sit } from "./testing.svelte";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

afterEach(closeAll);

test("the characters answer somebody else by themselves, once", async () => {
  const { inn, says, isRead, pause } = await sit(["“Come in,” says Marta. [Next: Sam]"]);
  await pause();
  expect(inn.asked).toHaveLength(0);
  await says("Tom knocks twice.");
  await isRead("Come in");
  expect(inn.asked[0]).toContain("Tom knocks twice.");

  await pause();
  expect(inn.asked).toHaveLength(1);
});

test("what comes in while a reply is being written is answered after it", async () => {
  let finish!: (words: string) => void;
  const waits = new Promise<string>((done) => (finish = done));
  const { inn, says, isRead, pause, playing } = await sit([{ waits }, "“And?” [Next: Tom]"]);
  await says("Good evening.");
  await vi.waitFor(() => expect(inn.asked).toHaveLength(1), { timeout: 4000 });
  await says("A room, please.");
  await isRead("A room, please.");
  finish("“Evening.” [Next: Tom]");
  await vi.waitFor(() => expect(inn.asked).toHaveLength(2), { timeout: 9000 });
  await vi.waitFor(() => expect(playing.stretch).toBeUndefined(), { timeout: 4000 });
  expect(playing.story.branch.slice(-4).map(({ text }) => text)).toEqual(["Good evening.", "A room, please.", "“Evening.”", "“And?”"]);
  await pause();
  expect(inn.asked).toHaveLength(2);
}, 20_000);

test("the host's own message stays when it is sent while somebody else's comes in", async () => {
  const { inn, tom, playing, pause } = await sit(["“Welcome,” says Marta. [Next: Tom]"]);
  const { data } = inn;
  const save = data.saveAll.bind(data);
  vi.spyOn(data, "saveAll").mockImplementation(async (drafts, ...more) => {
    if (JSON.stringify(drafts).includes("Sam nods.")) await pause(200);
    return save(drafts, ...more);
  });
  // Just before the characters would answer Tom.
  const { places } = playing;
  const follow = places.follow.bind(places);
  let sent: Promise<void> | undefined;
  vi.spyOn(places, "follow").mockImplementation(async (...about) => {
    await follow(...about);
    sent ??= playing.send(undefined);
  });
  playing.draft = "Sam nods.";
  await tom.says("Tom bows.");
  await vi.waitFor(() => expect(sent).toBeDefined(), { timeout: 4000 });
  await sent;
  await vi.waitFor(() => expect(playing.story.branch.at(-1)!.text).toContain("Welcome"), { timeout: 9000 });
  await pause();
  expect(playing.story.branch.slice(-3).map(({ text }) => text)).toEqual(["Tom bows.", "Sam nods.", "“Welcome,” says Marta."]);
  expect(inn.asked).toHaveLength(1);
  expect(inn.asked[0]).toContain("Sam nods.");
}, 20_000);

test("an answer that waits comes after whatever has been written meanwhile", async () => {
  const { table, toms, playing } = await sit(["It is late."]);
  const { story } = playing;
  toms.typing();
  await vi.waitFor(() => expect(table.quiet).toBe(false));
  playing.draft = "What time is it?";
  await playing.send("everyone");
  // Saved on another device.
  const bell = story.message({ from: { persona: story.saved!.playing }, name: "Sam", text: "A bell rings." });
  await story.save([bell], (now) => ({ ...now, newest: bell.id }));
  toms.stopTyping();
  await vi.waitFor(() => expect(story.branch.at(-1)!.text).toBe("It is late."), { timeout: 9000 });
  expect(story.branch.slice(-3).map(({ text }) => text)).toEqual(["What time is it?", "A bell rings.", "It is late."]);
}, 15_000);

test("they wait while somebody writes, and what is asked out of character waits for the host", async () => {
  const { inn, tom, table, toms, says, isRead, pause, playing, conductor } = await sit(["“Oh.” [Next: Sam]", "An hour.", "“Tired?” [Next: Sam]"]);
  toms.typing();
  await vi.waitFor(() => expect(table.quiet).toBe(false));
  playing.draft = "Sam looks up.";
  await playing.send(undefined);
  await pause();
  expect(inn.asked).toHaveLength(0);
  expect(playing.stretch).toBeDefined();
  toms.stopTyping();
  await vi.waitFor(() => expect(inn.asked).toHaveLength(1), { timeout: 9000 });
  // Tom's question comes after what he has read.
  await vi.waitFor(() => expect(JSON.stringify(tom.shared.all("message"))).toContain("Oh."));
  await says("How long is this story?", true);
  await isRead("How long");
  await pause();
  expect(inn.asked).toHaveLength(1);
  expect(playing.unanswered).toBe(true);
  expect(conductor.question).toMatchObject({ who: "Tom", ask: expect.any(Function) });
  conductor.question!.ask!();
  await isRead("An hour.");
  expect(conductor.question).toBeUndefined();

  // The story can go on without an answer. The host still reads that somebody asked.
  await says("And how old is it?", true);
  await isRead("how old");
  await says("Tom yawns.");
  await isRead("“Tired?”");
  expect(conductor.question).toEqual({ who: "Tom", drop: expect.any(Function) });
  conductor.question!.drop();
  expect(conductor.question).toBeUndefined();
}, 30_000);

test("a wish presses the host's own buttons, and does nothing while they pause", async () => {
  const { inn, tom, toms, says, pause, playing } = await sit(["“Yes?” [Next: Sam]", "“Here.” [Next: Sam]"]);
  playing.hold();
  await says("Marta?");
  const { cast } = tom.store.cast.find(({ cast }) => cast.name.startsWith("Osric"))!;
  const osric = { reply: { character: cast.id } };
  await toms.wish(osric);
  await pause();
  expect(inn.asked).toHaveLength(0);
  expect(playing.chosen).toBeUndefined();
  playing.hold();
  flushSync();
  await vi.waitFor(() => expect(inn.asked).toHaveLength(1), { timeout: 4000 });
  await pause();
  // Neither words of a player's own nor somebody who is not there.
  await toms.wish({ nudge: "Say what is in the cellar" });
  await toms.wish({ reply: { character: crypto.randomUUID() } });
  await pause();
  expect(inn.asked).toHaveLength(1);
  expect(playing.push).toBeUndefined();
  // He is called by the id that Tom's screen has for him, which is not the host's.
  expect(cast.id).not.toBe(inn.who.Osric.character);
  await toms.wish(osric);
  await vi.waitFor(() => expect(inn.asked).toHaveLength(2), { timeout: 4000 });
  await vi.waitFor(() => expect(playing.story.branch.at(-1)?.from).toEqual(inn.who.Osric), { timeout: 4000 });
});

test("everybody writes once first, if the host wants it so", async () => {
  const { inn, conductor, says, isRead, pause, playing } = await sit(["“All here?” [Next: Sam]", "“Well.” [Next: Sam]"]);
  await inn.book.change((now) => ({ ...now, everyone_first: true }));
  await inn.store.meet();
  await says("Tom sits down.");
  await isRead("Tom sits");
  await pause();
  expect(inn.asked).toHaveLength(0);
  expect(conductor.first).toEqual(["you"]);
  playing.draft = "Sam sits down too.";
  await playing.send(undefined);
  await isRead("All here?");
  playing.draft = "Sam drums on the table.";
  await playing.send(undefined);
  await pause();
  expect(conductor.first).toEqual(["Tom"]);
  expect(inn.asked).toHaveLength(1);
  conductor.goOn();
  await isRead("Well.");
});

test("an AI service that somebody has not allowed gets nothing, also if the host allows it", async () => {
  const { inn, tom, table, pause, playing } = await sit(["“Hm.” [Next: Sam]"]);
  const { service } = inn.model.ref;
  await tom.store.agree((now) => ({ ...now, services: [] }));
  await inn.shared.pull();
  await inn.store.meet();
  await vi.waitFor(() => expect(playing.story.saved!.readers).toEqual([]));
  playing.draft = "Hello?";
  await playing.send(undefined);
  await vi.waitFor(() => expect(playing.asking).toBeDefined());
  await playing.allow();
  await pause();
  expect(inn.asked).toHaveLength(0);
  expect(playing.asking).toBeUndefined();
  await vi.waitFor(() => expect(table.asked).toMatchObject([{ service, missing: ["Tom"] }]));
  await vi.waitFor(() => expect(tom.store.asked.services).toMatchObject([{ name: "Attic" }]));
  await tom.store.agree((now) => ({ ...now, services: tom.store.asked.services }));
  await vi.waitFor(() => expect(playing.story.saved!.readers).toEqual([service]), { timeout: 4000 });
});

test("somebody who begins to write is heard before the next of the characters", async () => {
  const { inn, table, toms, says, isRead, pause, playing } = await sit(["“Oh.” [Next: Osric Vane]", "“Well.” [Next: Sam]"]);
  await playing.story.save([], (now) => ({ ...now, talk: { ...now.talk, pause: 2 } }));
  await says("Tom knocks twice.");
  await vi.waitFor(() => expect(inn.asked).toHaveLength(1));
  await isRead("Oh.");
  toms.typing();
  await vi.waitFor(() => expect(table.quiet).toBe(false));
  await pause(2500);
  expect(inn.asked).toHaveLength(1);
  toms.stopTyping();
  await vi.waitFor(() => expect(inn.asked).toHaveLength(2), { timeout: 9000 });
}, 20_000);

test("“Let them talk” ends sooner if somebody else asked for it", async () => {
  const words = ["amber", "birch", "cellar", "dusk", "ember", "frost", "gable", "hearth", "iron", "jug", "kettle", "ladle", "moss", "nail", "oak"];
  const answers = words.map((word, at) => `“${word} and ${word}, I say, the ${words.at(-at - 1)} too.” [Next: ${at % 2 ? "Marta Quill" : "Osric Vane"}]`);
  const { inn, toms, playing } = await sit(answers);
  await playing.story.save([], (now) => ({ ...now, talk: { ...now.talk, limit: 30, pause: 0 } }));
  await vi.waitFor(() => expect(toms.waiting).toBeUndefined());
  await toms.wish("talk");
  await vi.waitFor(() => expect(playing.ended).toMatchObject({ why: "number", talk: true }), { timeout: 15_000 });
  expect(inn.asked).toHaveLength(10);
}, 20_000);

test("nothing goes to an AI once somebody is in who has not agreed, also before this window hears of it", async () => {
  const { inn, playing } = await sit();
  const { readers } = playing.story.saved!;
  const seen: Readers[] = [];
  const spy = async function* (_target: unknown, _chat: unknown, given: Readers) {
    seen.push(given);
  };
  const say = async (_target: unknown, _said: unknown, given: Readers) => (seen.push(given), new ArrayBuffer(0));
  const asks = gate(inn.store, { stream: spy as never, decide, makePicture, speak: say });
  const { stream } = asks;
  const send = async () => {
    for await (const _ of stream({} as never, {} as never, readers));
    await asks.speak({} as never, {} as never, readers);
  };
  await send();
  // As another window saves it. The news of it is late.
  const { items } = inn.data as unknown as { items: Map<string, { content: HostBook }> };
  const item = items.get(inn.book.id)!;
  const [tom] = item.content.people;
  const other = { ...tom!, player: crypto.randomUUID(), agreed: { services: [], explicit: false } };
  items.set(inn.book.id, { ...item, content: { ...item.content, people: [tom!, other] } });
  await send();
  expect(seen).toEqual([readers, readers, [], []]);
  expect(readers).toHaveLength(1);
});

test("what somebody else writes sets off an event before it is answered, once", async () => {
  const { inn, says, isRead, playing } = await sit(["“To the roof!” [Next: Sam]", "“Higher!” [Next: Sam]"]);
  const { story } = playing;
  const like = [...story.pieces.values()][0]!;
  const words = { any: ["flood"], also: [], also_rule: "all", exact_case: false, whole_words: true, patterns: false, look_back: 1 } as const;
  const plan = { starts: [{ words }], lasts: null, outcomes: [], again: "never" };
  const event = { ...like, id: crypto.randomUUID(), name: "High water", voice: null, spoiler: false, plan } as unknown as Piece;
  await inn.store.saveAll([{ id: event.id, collection: "lore", parent: story.books[0]!.book.id, content: event }]);
  await vi.waitFor(() => expect(JSON.stringify(story.books)).toContain("High water"));

  await says("Tom shouts: “The flood is coming!”");
  await isRead("To the roof!");
  expect(inn.asked[0]).toContain("Happening now, High water");
  await says("Tom shouts again: “The flood!”");
  await isRead("Higher!");
  const steps = story.branch.flatMap(({ name, events }) => events.map(({ change }) => [name, change]));
  expect(steps).toEqual([["Tom", "started"]]);
  expect(inn.store.arrived).toEqual([]);
});

test("what was deleted before its turn came holds up nobody", async () => {
  const { inn, says, isRead } = await sit(["“Yes?” [Next: Sam]"]);
  inn.store.arrived = [{ id: crypto.randomUUID(), left: [] }];
  await says("Marta?");
  await isRead("Yes?");
  expect(inn.store.arrived).toEqual([]);
});

test("whoever is where the scene goes comes in only once the host says so", async () => {
  let osric = "";
  const at = (place: string) => ({ stamp: { time: "Day 1, evening", place }, by_hand: true });
  // Osric has left before Tom's story begins, and Tom has never met him.
  const { inn, tom, playing, pause } = await sit(["[Now: Day 2, morning | The harbour]\nThe boats lie still. [Next: Sam]"], async (own) => {
    const { cast, playing } = own.saved!;
    osric = [...own.pieces.values()].find(({ name }) => name.startsWith("Osric"))!.id;
    const all = [...cast.map(({ piece }) => piece), playing];
    const old = own.branch.map((one) => ({ ...one, present: { known: all }, stamp: at("The common room") }));
    const made = own.message({ from: { persona: playing }, name: "Sam", text: "They speak of the old man." }, old.at(-1)!.id);
    const said = { ...made, present: { known: all.filter((one) => one !== osric) }, stamp: at("The common room") };
    await own.save([...old, said], (now) => ({
      ...now,
      newest: said.id,
      map: { ...now.map, on: true, seed: 7 },
      cast: now.cast.map((one) => (one.piece === osric ? { ...one, place: "away" } : one)),
    }));
    return { from: said.id, opened: said.id };
  });
  const toms = async () => {
    await pause(200);
    await inn.store.meet();
    await tom.shared.pull();
    return tom.store.cast.map(({ cast }) => cast.name);
  };
  const before = await toms();
  expect(before.join()).not.toContain("Osric");

  await playing.ledger.change(osric, { id: "to", name: "Heading to", text: "the harbour", secret: true });
  playing.draft = playing.places.goTo("The harbour", "");
  await playing.send(undefined);
  const waits = () => playing.places.news.find((one) => one.what === "waits");
  for (let round = 0; round < 7 && !waits(); round++) {
    await pause(200);
    playing.draft = `Snow ${round}.`;
    await playing.send(undefined);
  }
  expect(waits()).toMatchObject({ who: osric });
  expect(playing.story.stage).not.toContain(osric);
  expect(await toms()).toEqual(before);

  await playing.places.letIn(waits()!);
  await vi.waitFor(async () => expect((await toms()).join()).toContain("Osric"), { timeout: 4000 });
}, 30_000);

test("the chat and the page of its map do not save over each other", async () => {
  const { inn, playing } = await sit();
  const map = new Story(inn.data, playing.story.id);
  later(() => map.close());
  await map.open();
  const talks = Array.from({ length: 6 }, (_, at) => [
    playing.story.save([], (now) => ({ ...now, talk: { ...now.talk, limit: 10 + at } })),
    map.save([], (now) => ({ ...now, map: { ...now.map, seed: 100 + at } })),
  ]);
  await Promise.all(talks.flat());
  const { content } = (await inn.data.get<SavedRoleplay>(map.id)) as { content: SavedRoleplay };
  expect([content.talk.limit, content.map.seed]).toEqual([15, 105]);
});

test("pressing send twice says it once", async () => {
  const { playing } = await sit(["“Welcome.” [Next: Sam]"]);
  playing.draft = "Sam nods.";
  await Promise.all([playing.send(undefined), playing.send(undefined)]);
  expect(playing.story.branch.filter(({ text }) => text === "Sam nods.")).toHaveLength(1);
}, 20_000);
