import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Going } from "../../protocol/Going";
import type { Piece } from "../../protocol/Piece";
import { initSync } from "../../wasm/inn_wasm";
import { AiError } from "../ai";
import { inSteps, isCovered } from "../chat/groups";
import { headings } from "../chat/stamps";
import { closeAll, gathered, type Seat } from "./testing.svelte";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
afterEach(closeAll);

test("one goes off alone, and both places go on by themselves without a word of the other", async () => {
  const inn = await gathered(["“A gull,” says nobody. [Next: Tom]", "“Good riddance.” [Next: Una]"]);
  const { story, tom, una, sam, toms, known, people, isRead, settled, open, playing } = inn;
  await inn.playing.story.save([], (now) => ({ ...now, narrator: { ...now.narrator, style: { beside_cast: { speaks: "when_needed" } } } }));
  const all = people(sam);
  await tom.says("SALTWATER, thinks Tom.", false, await inn.to("The harbour"));
  await isRead("SALTWATER");
  await vi.waitFor(() => expect(people(toms)).toEqual(new Set([toms])));
  all.delete(toms);
  expect(people(sam)).toEqual(all);
  expect(known("SALTWATER")).toEqual(new Set([toms]));
  expect(inn.line("SALTWATER").stamp?.stamp).toEqual({ time: "Day 1, evening", place: "The harbour" });
  expect(playing.places.news).toContainEqual({ what: "went", who: toms });
  expect(playing.places.news).toContainEqual({ what: "split" });

  await una.says("GRAVELPIT, mutters Una.");
  await isRead("GRAVELPIT");
  expect(known("GRAVELPIT")).toEqual(all);
  // The first message after they parted carries the whole time and place.
  expect(inn.line("GRAVELPIT").stamp?.stamp).toEqual({ time: "Day 1, evening", place: "The common room" });
  await vi.waitFor(() => expect(inn.inn.asked.length).toBeGreaterThanOrEqual(2), { timeout: 9000 });
  const about = (word: string) => inn.inn.asked.filter((asked) => asked.includes(word));
  expect(about("SALTWATER").length).toBeGreaterThan(0);
  expect(about("GRAVELPIT").length).toBeGreaterThan(0);
  expect(about("SALTWATER").filter((asked) => asked.includes("GRAVELPIT"))).toEqual([]);
  expect(about("GRAVELPIT").join()).not.toMatch(/harbour/i);
  expect(story.stamp?.place).toBe("The common room");

  await settled();
  expect(await open(una)).toContain("GRAVELPIT");
  expect(await open(una)).not.toContain("SALTWATER");
  expect(await open(tom)).toContain("SALTWATER");
  expect(await open(tom)).not.toContain("GRAVELPIT");
  expect((await tom.look()).stamp?.place).toBe("The harbour");
  expect((await tom.look()).stage).toEqual([]);
}, 20_000);

test("the id of a hidden place or of somebody elsewhere does nothing, and no name is refused", async () => {
  const inn = await gathered();
  const { story, tom, una, sam, toms, unas, isRead, known, people, settled, mine, mill, shared, to, osric } = inn;
  const everybody = people(sam);
  const placeOf = async ({ id }: Piece): Promise<Going> => ({ to: { place: await inn.inn.shared.idOf(`place/${id}`) }, with: [] });
  const ways: [string, Going][] = [
    ["To the mine.", await placeOf(mine)],
    ["Nowhere.", { to: { place: crypto.randomUUID() }, with: [] }],
    ["With a stranger.", { to: { named: "The ford" }, with: [crypto.randomUUID()] }],
  ];
  for (const [words, way] of ways) {
    await tom.says(words, false, way);
    await isRead(words);
    expect(known(words)).toEqual(everybody);
    expect(inn.line(words).stamp).toBeNull();
    expect(story.saved!.elsewhere).toEqual([]);
  }
  // One that he has heard of works by its id.
  await tom.says("To the mill.", false, await placeOf(mill));
  await isRead("To the mill.");
  expect(inn.line("To the mill.").stamp?.stamp.place).toBe("Old Mill");
  await vi.waitFor(() => expect(people(toms)).toEqual(new Set([toms])));
  // Osric is no longer with him.
  await tom.says("Come, Osric.", false, await to("The ford", osric));
  await isRead("Come, Osric.");
  expect(inn.line("Come, Osric.").stamp?.stamp.place ?? "Old Mill").toBe("Old Mill");
  expect(people(toms)).toEqual(new Set([toms]));

  // A hidden name and a new one give the same answer.
  await tom.says("I dig.", false, await to("quill mine"));
  await una.says("I swim.", false, await to("Some lake"));
  await isRead("I swim.");
  await vi.waitFor(() => expect(people(unas)).toEqual(new Set([unas])));
  await settled();
  const placed = async (who: Seat, words: string) => {
    const { branch } = await who.look();
    const { stamp, present } = branch.find(({ text }) => text === words)!;
    return [stamp?.stamp.place, present];
  };
  expect(await placed(tom, "I dig.")).toEqual(["quill mine", { known: [await shared(toms)] }]);
  expect(await placed(una, "I swim.")).toEqual(["Some lake", { known: [await shared(unas)] }]);
}, 20_000);

test("the words of a player open no hidden place, and a message of the host's side there does", async () => {
  // Nobody answers them until the host tries again.
  const inn = await gathered([new AiError("unreachable"), "Dark and wet. [Next: Tom]"]);
  const { story, tom, una, unas, mine, mill, isRead, settled, to, playing } = inn;
  const parent = story.saved!.books.at(-1)!;
  const inside = (text: string) => [{ id: crypto.randomUUID(), title: "Inside", text, reader: "everyone" as const, locked: false, place: null, shows: null }];
  const shaft: Piece = { ...mill, id: crypto.randomUUID(), name: "Deep Shaft", summary: "It goes down.", sections: inside("Silver.") };
  const picture = await inn.inn.data.savePicture("", new Uint8Array(200));
  const plan = crypto.randomUUID();
  const floor = "00000000-0000-0000-0000-000000000000";
  await inn.inn.data.saveAll([
    { id: mine.id, collection: "lore", parent, content: { ...mine, sections: inside("Gold."), picture } },
    { id: shaft.id, collection: "lore", parent, content: shaft },
    { id: plan, collection: "map", parent: story.id, content: { id: plan, name: "Below", inside: `piece:${mine.id}`, spots: [{ place: `piece:${shaft.id}`, at: [500, 500], floor }] } as never },
  ]);
  await settled();
  const held = () => JSON.stringify([tom, una].map((one) => (["story", "cast", "ledger"] as const).map((kind) => one.shared.all(kind).map(({ content }) => content))));
  const says = async (words: string, named?: string) => {
    await tom.says(words, false, named ? await to(named, unas) : null);
    await isRead(words);
    await vi.waitFor(() => expect(playing.stuck?.failure).toBeDefined(), { timeout: 4000 });
    await settled();
    expect(held()).not.toMatch(/Quill Mine|Deep Shaft|Gold|Silver|goes down|Below/);
    expect(held()).not.toContain(await inn.inn.shared.idOf(`place/${mine.id}`));
    expect(held()).not.toContain(await inn.inn.shared.idOf(`place/${shaft.id}`));
  };
  await says("I try the shaft.", "deep shaft");
  await says("I try the mine.", "quill mine");
  await says("Hello?");
  expect((await una.look()).stamp?.place).toBe("quill mine");

  playing.retry(playing.stuck);
  await isRead("Dark and wet.");
  await settled();
  expect(held()).toMatch(/Quill Mine/);
  expect(held()).toMatch(/Gold/);
  expect(held()).not.toMatch(/Silver/);
}, 20_000);

test("whoever is taken along can stay, and then knows nothing of the way", async () => {
  const inn = await gathered(["The waves are WHITEHAIRED. [Next: Una]"]);
  const { story, tom, una, sam, toms, unas, marta, isRead, people, known, settled, to, playing, open } = inn;
  await tom.says("Come along, says Tom.", false, await to("The harbour", unas, marta, sam));
  await isRead("Come along");
  await vi.waitFor(() => expect(people(toms)).toEqual(new Set([sam, toms, unas, marta])));
  expect(playing.places.news).toContainEqual(expect.objectContaining({ what: "moved", place: "The harbour" }));
  await isRead("WHITEHAIRED");
  await settled();
  expect((await una.look()).stamp?.place).toBe("The harbour");
  const { id } = (await una.look()).branch.find(({ text }) => text.startsWith("Come along"))!;

  await vi.waitFor(() => expect(una.table.waiting).toBeUndefined());
  await una.table.wish({ stay: id });
  await vi.waitFor(() => expect(people(unas)).toEqual(new Set([unas])), { timeout: 4000 });
  expect(people(toms)).toEqual(new Set([sam, toms, marta]));
  expect(known("Come along")).toEqual(new Set([sam, toms, marta]));
  expect(known("WHITEHAIRED")).not.toContain(unas);
  expect(playing.places.news).toContainEqual({ what: "stayed", who: unas });
  await settled();
  expect(await open(una)).not.toContain("WHITEHAIRED");
  expect((await una.look()).stamp?.place).toBe("The common room");

  // The host stays too, and is with her again.
  const move = playing.places.news.find((one) => one.what === "moved")!;
  await playing.places.stays(move.message, sam);
  await vi.waitFor(() => expect(people(sam)).toEqual(new Set([sam, unas])));
  // Whoever has written there was there.
  const theirs = (await tom.look()).branch.find(({ text }) => text.startsWith("Come along"))!.id;
  await tom.table.wish({ stay: theirs });
  await inn.pause();
  expect(people(toms)).toEqual(new Set([toms, marta]));
  expect(story.saved!.elsewhere).toHaveLength(1);
}, 20_000);

test("they meet again, and then both halves are told", async () => {
  const inn = await gathered(["“Salt.” [Next: Tom]", "“Pah.” [Next: Una]", "“There you are!” [Next: Tom]"]);
  const { story, tom, una, sam, toms, unas, isRead, people, settled, to, playing } = inn;
  await playing.story.save([], (now) => ({ ...now, narrator: { ...now.narrator, style: { beside_cast: { speaks: "when_needed" } } } }));
  await tom.says("SALTWATER, thinks Tom.", false, await to("The harbour"));
  await isRead("SALTWATER");
  await una.says("GRAVELPIT, mutters Una.");
  await isRead("“Pah.”");
  const asked = inn.inn.asked.length;
  await una.says("I look for him.", false, await to("harbour", ...[...people(sam)].filter((one) => one !== sam && one !== unas)));
  await isRead("I look for him.");
  await vi.waitFor(() => expect(people(unas)).toContain(toms), { timeout: 4000 });
  expect(people(sam)).toEqual(new Set([sam]));
  expect(story.saved!.elsewhere).toHaveLength(1);
  await vi.waitFor(() => expect(inn.inn.asked.length).toBeGreaterThan(asked), { timeout: 9000 });
  expect(inn.inn.asked.at(-1)).toContain("GRAVELPIT");
  await settled();
  expect((await tom.look()).stage).toContain(await inn.shared(unas));

  // Going back finds who was where.
  const before = inn.line("“Pah.”");
  await playing.goBack(before);
  expect(people(toms)).toEqual(new Set([toms]));
  expect(people(sam)).toContain(unas);
  await playing.goOn();
  expect(people(toms)).toContain(unas);
}, 30_000);

test("the story to read says to each player where it goes on, and nothing of where they were not", async () => {
  const inn = await gathered(["“Salt.” [Now: Midnight | The harbour] [Next: Tom]", "“Pah.” [Next: Una]", "“Brr.” [Now: Midnight | The common room] [Next: Tom]"]);
  const { story, tom, una, isRead, settled, to } = inn;
  await story.save([], (now) => ({ ...now, narrator: { ...now.narrator, style: { beside_cast: { speaks: "when_needed" } } } }));
  await tom.says("SALTWATER, thinks Tom.", false, await to("The harbour"));
  await isRead("“Salt.”");
  await una.says("GRAVELPIT, mutters Una.");
  await isRead("“Pah.”");
  const read = async (who: Seat) => {
    const { saved, branch } = await who.look();
    const all = headings(saved!, branch, inSteps(branch, isCovered(saved!)));
    return branch.flatMap(({ id, text }) => (all.has(id) ? [[all.get(id), text.split(/[ ,]/)[0]]] : []));
  };
  await settled();
  const evening = "Day 1, evening, The common room";
  const toms = [["Day 1, evening, The harbour", "SALTWATER"], ["Midnight, The harbour", "“Salt.”"]];
  expect(await read(una)).toEqual([[evening, "They"]]);
  expect(await read(tom)).toEqual([[evening, "They"], ...toms]);

  // The story takes him back there. Una has not read how late it is by now.
  await tom.says("BACKAGAIN, thinks Tom.");
  await isRead("“Brr.”");
  await vi.waitFor(() => expect(story.saved!.elsewhere).toEqual([]), { timeout: 4000 });
  await una.says("Phone, one moment.", true);
  await isRead("Phone, one");
  await settled();
  expect(await read(una)).toEqual([[evening, "They"]]);
  expect(await read(tom)).toEqual([[evening, "They"], ...toms, [evening, "“Brr.”"]]);
}, 30_000);

test.each(
  ["the reply first", "the way back first", "by the player", "hidden"].flatMap((how) => [
    { how, when: "earlier" },
    { how, when: "after it" },
  ]),
)(
  "whoever came back stays there once the messages that say so are gone: $how, and Una speaks $when",
  async ({ how, when }) => {
    const inn = await gathered(["“Salt.” [Now: Midnight | The harbour] [Next: Tom]", "“Pah.” [Next: Una]", "“Brr.” [Next: Tom]", "“Ach.” [Next: Tom]"]);
    const { story, tom, una, isRead, settled, to, line } = inn;
    await story.save([], (now) => ({ ...now, narrator: { ...now.narrator, style: { beside_cast: { speaks: "when_needed" } } } }));
    await tom.says("SALTWATER, thinks Tom.", false, await to("The harbour"));
    await isRead("“Salt.”");
    await una.says("GRAVELPIT, mutters Una.");
    await isRead("“Pah.”");
    await settled();
    await tom.says("BACKAGAIN, says Tom.", false, await to("The common room"));
    await isRead("“Brr.”");
    await vi.waitFor(() => expect(story.saved!.elsewhere).toEqual([]), { timeout: 4000 });
    await settled();
    // What she says is said there too, before they are gone or after it.
    const says = async () => {
      await una.says("HELLO, says Una.");
      await isRead("HELLO");
      await settled();
    };
    if (when === "earlier") await says();
    const [back, reply] = [line("BACKAGAIN"), line("“Brr.”")];
    if (how === "hidden") for (const { id } of [reply, back]) await story.hide(id, true);
    else if (how === "by the player") {
      const words = (await tom.look()).branch.find(({ text }) => text.startsWith("BACKAGAIN"))!;
      await tom.store.remove(words.id);
      await inn.inn.store.meet();
      await vi.waitFor(() => expect(story.find(back.id)!.text).toBe(""), { timeout: 4000 });
      await story.delete(line("“Brr.”"));
    } else for (const { id } of how === "the reply first" ? [reply, back] : [back, reply]) await story.delete(story.find(id)!);
    await settled();
    expect(story.stamp?.place).toBe("The common room");
    if (when === "after it") await says();
    for (const who of [tom, una]) {
      const { saved, branch, stamp } = await who.look();
      expect(stamp?.place).toBe("The common room");
      const hello = branch.find(({ text }) => text.startsWith("HELLO"))!;
      const all = headings(saved!, branch, inSteps(branch, isCovered(saved!)));
      expect([hello.stamp?.stamp.place ?? "The common room", all.get(hello.id) ?? "The common room"].join()).not.toContain("harbour");
    }
    expect(story.stamp?.place).toBe("The common room");
  },
  30_000,
);

test("one leaves the story while they are apart, and nobody is told what they alone knew", async () => {
  const inn = await gathered(["“Salt.” [Next: Tom]"]);
  const { story, tom, una, sam, toms, isRead, people, to, marta, playing } = inn;
  await tom.says("SALTWATER, thinks Tom.", false, await to("The harbour", marta));
  await isRead("“Salt.”");
  expect(people(toms)).toEqual(new Set([toms, marta]));
  await inn.inn.book.change((now) => ({ ...now, people: now.people.map((one) => (one.name === "Tom" ? { ...one, gone: true } : one)) }));
  await inn.inn.store.meet();
  await vi.waitFor(() => expect(story.saved!.elsewhere).toEqual([]));
  expect(people(sam)).not.toContain(toms);
  expect(people(sam)).not.toContain(marta);
  await vi.waitFor(() => expect(JSON.stringify(playing.places.news)).not.toContain(toms));
  const asked = inn.inn.asked.length;
  await una.says("Where is he?");
  await vi.waitFor(() => expect(inn.inn.asked.length).toBeGreaterThan(asked), { timeout: 9000 });
  expect(inn.inn.asked.at(-1)).toContain("Where is he?");
  expect(playing.stuck).toBeUndefined();
}, 20_000);

test("what goes wrong in another place is the host's to put right", async () => {
  const inn = await gathered([new AiError("unreachable"), "“Salt.” [Next: Tom]"]);
  const { tom, isRead, to, playing, marta } = inn;
  await tom.says("SALTWATER, thinks Tom.", false, await to("The harbour", marta));
  await vi.waitFor(() => expect(playing.stuck?.failure).toBeDefined(), { timeout: 9000 });
  expect(playing.failure).toBeUndefined();
  playing.retry(playing.stuck);
  await isRead("“Salt.”");
  expect(playing.stuck).toBeUndefined();
}, 20_000);

test("neither the host nor somebody who leaves saves over the other", async () => {
  const inn = await gathered();
  const { story, tom, sam, toms, marta, isRead, people, known, inn: { store } } = inn;
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  // While it is being worked out where Tom goes, a reply is saved and Marta goes away.
  const slow = store as unknown as { goes: (...about: unknown[]) => Promise<unknown> };
  const goes = slow.goes.bind(store);
  let saved: Promise<void> | undefined;
  slow.goes = async (...about) => {
    const way = await goes(...about);
    const reply = story.message({ from: "narrator", name: "", text: "A log falls." });
    saved ??= story.save([reply], (now) => ({
      ...now,
      newest: reply.id,
      cast: now.cast.map((one) => (one.piece === marta ? { ...one, place: "away" } : one)),
    }));
    await wait(30);
    return way;
  };
  await tom.says("I go.", false, await inn.to("The harbour"));
  await isRead("I go.");
  await saved;
  await isRead("A log falls.");
  expect(people(toms)).toEqual(new Set([toms]));
  expect(known("I go.")).toEqual(new Set([toms]));
  expect(people(sam)).not.toContain(marta);
  slow.goes = goes;

  // The other way round: Tom comes back while the host's own change is on its way.
  const saveAll = store.saveAll.bind(store);
  store.saveAll = async (drafts) => {
    void store.meet();
    await wait(60);
    return saveAll(drafts);
  };
  await tom.says("Back again.", false, await inn.to("The common room"));
  await story.save([], (now) => ({ ...now, name: "The long night" }));
  store.saveAll = saveAll;
  await isRead("Back again.");
  await vi.waitFor(() => expect(story.saved!.elsewhere).toEqual([]), { timeout: 4000 });
  expect(story.saved!.name).toBe("The long night");
  expect(people(sam)).toContain(toms);
}, 20_000);

test("an arrival that is deleted before anybody follows it holds nobody up", async () => {
  const inn = await gathered(["“Evening.” [Next: Tom]"]);
  const { inn: { store }, tom, isRead } = inn;
  store.arrived = [{ id: crypto.randomUUID(), left: [] }];
  await tom.says("Good evening.");
  await isRead("Good evening.");
  await isRead("“Evening.”");
  expect(store.arrived).toEqual([]);
}, 20_000);

test("what could not be saved comes in once it can, and is followed once", async () => {
  const inn = await gathered();
  const { story, playing, tom, toms, to, people, pause, isRead, inn: { data, store } } = inn;
  const follow = vi.spyOn(playing.places, "follow");
  const saveAll = data.saveAll.bind(data);
  let failed = 0;
  const saving = vi.spyOn(data, "saveAll").mockImplementation(async (drafts) => {
    if (!JSON.stringify(drafts).includes("I go.")) return saveAll(drafts);
    failed++;
    throw new Error("the disk is full");
  });
  await tom.says("I go.", false, await to("The harbour"));
  await vi.waitFor(() => expect(failed).toBeGreaterThan(0));
  await pause();
  expect(store.behind).toBe("failed");
  expect(store.arrived).toEqual([]);
  expect(story.saved!.elsewhere).toEqual([]);

  saving.mockRestore();
  await tom.says("The gulls cry.");
  await isRead("The gulls cry.");
  await vi.waitFor(() => expect(store.arrived).toEqual([]));
  await vi.waitFor(() => expect(store.behind).toBeUndefined());
  const words = story.branch.filter(({ name }) => name === "Tom").map(({ text }) => text);
  expect(words).toEqual(["I go.", "The gulls cry."]);
  expect(people(toms)).toEqual(new Set([toms]));
  const followed = follow.mock.calls.filter(([{ name }]) => name === "Tom");
  expect(followed.map(([{ text }]) => text)).toEqual(["I go.", "The gulls cry."]);
}, 20_000);

test("nobody goes to a place while its name in this story does not open", async () => {
  const inn = await gathered();
  const { story, playing, tom, mill, line, settled, isRead, inn: { store, items, shared } } = inn;
  playing.hold();
  await story.changeHere(mill.id, (now) => ({ ...now, name: "Grey Mill" }));
  const said = story.message({ from: "narrator", name: "", text: "The Grey Mill grinds." });
  await story.save([said], (now) => ({ ...now, newest: said.id }));
  await settled();
  const [version] = [...items.values()].filter(({ collection }) => collection === "own");
  items.set(version!.id, { ...version!, state: "damaged" } as never);

  await tom.says("I go.", false, { to: { place: await shared.idOf(`place/${mill.id}`) }, with: [] });
  await vi.waitFor(() => expect(store.behind).toBe("unsure"));
  expect(story.branch.at(-1)!.text).toBe("The Grey Mill grinds.");
  expect(JSON.stringify([...items.values()])).not.toContain("I go.");

  items.set(version!.id, version!);
  await store.meet();
  await isRead("I go.");
  expect(line("I go.").stamp?.stamp.place).toBe("Grey Mill");
}, 20_000);

test("a place with the longest name can be gone to, typed or on the map", async () => {
  const inn = await gathered();
  const { story, playing, tom, mill, line, settled, isRead, to, inn: { store, shared } } = inn;
  playing.hold();
  const [typed, drawn] = ["The harbour ", "The mill "].map((name) => name.padEnd(200, "x")) as [string, string];
  await story.changeHere(mill.id, (now) => ({ ...now, name: drawn }));
  const said = story.message({ from: "narrator", name: "", text: `They speak of ${drawn}.` });
  await story.save([said], (now) => ({ ...now, newest: said.id }));
  await settled();
  const mapped: Going = { to: { place: await shared.idOf(`place/${mill.id}`) }, with: [] };
  for (const [words, going, place] of [["I go.", await to(typed), typed], ["I go on.", mapped, drawn]] as const) {
    await tom.says(words, false, going);
    await isRead(words);
    expect(line(words).stamp?.stamp.place).toBe(place);
    await tom.says(`After: ${words}`);
    await isRead(`After: ${words}`);
    await vi.waitFor(() => expect(store.behind).toBeUndefined());
    await settled();
    expect((await tom.look()).stamp?.place).toBe(place);
  }
}, 20_000);
