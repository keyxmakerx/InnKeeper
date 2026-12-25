import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { initSync } from "../../wasm/inn_wasm";
import type { Choice } from "../ai/mine.svelte";
import { quiet } from "../chat/athome";
import { MOST_NOTICED, Playing } from "../chat/playing.svelte";
import { playInn, pretendData } from "../chat/testing";
import { allOffers, Taste } from "./taste.svelte";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const service = (base_url: string): Choice => {
  const id = crypto.randomUUID();
  const own = { id, base_url, kind: "open_ai", key: "", model: "m" } as never;
  return { ref: { service: { own: id }, model: "m" }, target: { own }, name: "m", service: "S", context_tokens: null };
};
const near = service("http://127.0.0.1:8080/v1");
const away = service("https://ai.example/v1");
const SAM = crypto.randomUUID();

async function mine() {
  const { data, store } = pretendData();
  const taste = new Taste(data);
  await taste.loaded;
  const stored = () => [...store.items.values()].filter(({ collection }) => collection === "settings");
  return { taste, data, store, stored };
}
const saved = (taste: Taste) => vi.waitFor(() => expect(taste.unsaved).toBe(false));

test("a service gets nothing before the user says yes to it, and nothing after a no", async () => {
  const { taste } = await mine();
  taste.add({ kind: "enjoyed", code: "animals" });
  expect(taste.for(SAM, away)).toEqual([]);
  taste.allow(away.ref.service, true);
  expect(taste.for(SAM, away)).toEqual([{ from: "offer", code: "animals" }]);
  expect(taste.for(SAM, near)).toEqual([]);
  taste.allow(away.ref.service, false);
  expect(taste.for(SAM, away)).toEqual([]);
});

test("a line that was noticed at home stays with an AI at home until the user changes that", async () => {
  const { taste } = await mine();
  for (const one of [near, away]) taste.allow(one.ref.service, true);
  taste.notice({ code: "clues", home: true });
  taste.answer(true);
  expect(taste.for(SAM, near)).toHaveLength(1);
  expect(taste.for(SAM, away)).toEqual([]);
  taste.edit(taste.lines[0]!.id, { home: false });
  expect(taste.for(SAM, away)).toHaveLength(1);
});

test("a line can count for one persona, and one without words for none", async () => {
  const { taste } = await mine();
  taste.allow(away.ref.service, true);
  taste.add({ kind: "enjoyed", text: "old machines", only: SAM });
  taste.add({ kind: "tired_of", text: "  " });
  expect(taste.for(SAM, away)).toEqual([{ from: "own", kind: "enjoyed", text: "old machines" }]);
  expect(taste.for(crypto.randomUUID(), away)).toEqual([]);
});

test("one thing waits at a time, does nothing by itself, and a no is for good", async () => {
  const { taste } = await mine();
  taste.allow(away.ref.service, true);
  taste.notice({ code: "jokes", home: false });
  taste.notice({ code: "clues", home: false });
  expect(taste.waiting?.code).toBe("jokes");
  expect(taste.looksForMore).toBe(false);
  expect(taste.for(SAM, away)).toEqual([]);
  taste.answer(false);
  taste.notice({ code: "jokes", home: false });
  taste.notice({ code: "not_one_of_ours", home: false });
  expect(taste.waiting).toBeNull();
  taste.setNotices(false);
  taste.notice({ code: "clues", home: false });
  expect(taste.waiting).toBeNull();
});

test("it is one record of the settings, comes back, and goes as a whole", async () => {
  const { taste, data, stored } = await mine();
  taste.add({ kind: "enjoyed", code: "jokes" });
  taste.notice({ code: "clues", home: true });
  taste.answer(false);
  taste.allow(away.ref.service, true);
  await vi.waitFor(() => expect(JSON.stringify(stored())).toContain("clues"));
  await saved(taste);
  expect(stored()).toHaveLength(1);
  const other = new Taste(data);
  await other.loaded;
  expect(other.lines).toEqual(taste.lines);
  expect(other.mayGet(away.ref.service)).toBe(true);
  await taste.clear();
  expect(stored()).toEqual([]);
  expect(taste.isEmpty).toBe(true);
});

test("a record that somebody else made cannot bring anything odd in", async () => {
  const { taste, store } = await mine();
  const lines = [{ id: "a", kind: "enjoyed", code: null, text: "x".repeat(9000) }, { id: "a", kind: "enjoyed" }, { id: "b", kind: "loved" }, 7, null];
  await store.saveAll([{ collection: "settings", content: { about: "taste", lines, services: [null, 3, {}], waiting: 4, refused: "x" } }]);
  await vi.waitFor(() => expect(taste.lines).toHaveLength(1));
  expect(taste.lines[0]).toMatchObject({ home: true, only: null });
  expect(taste.lines[0]!.text.length).toBeLessThan(100);
  expect(taste.waiting).toBeNull();
});

test("the lines stay in sight until they are deleted, and if that fails", async () => {
  const { taste, store, stored } = await mine();
  taste.add({ kind: "enjoyed", code: "jokes" });
  await vi.waitFor(() => expect(stored()).toHaveLength(1));
  await saved(taste);
  const { remove } = store;
  store.remove = async () => {
    throw new Error("the disk is full");
  };
  await taste.clear();
  expect([taste.lines.length, taste.unsaved]).toEqual([1, true]);

  let go: (() => void) | undefined;
  store.remove = async (id) => {
    await new Promise<void>((done) => (go = done));
    await remove(id);
  };
  const cleared = taste.clear();
  await vi.waitFor(() => expect(go).toBeDefined());
  expect(taste.lines).toHaveLength(1);
  go!();
  await cleared;
  expect([taste.lines.length, taste.unsaved, stored().length]).toEqual([0, false, 0]);
});

// While playing

/** The narrator beside the cast answers everything that Sam says, for all have gone out. */
async function atInn(replies = 40) {
  const inn = await playInn(Array.from({ length: replies }, (_, at) => `Snow falls on roof ${at}.`), { limit: 5, pause: 0 });
  const taste = new Taste(inn.data);
  await taste.loaded;
  Object.assign(inn.options, { taste });
  const beside = { beside_cast: { speaks: "first_each_round" } } as const;
  await inn.story.save([], (now) => ({
    ...now,
    turns: { ...now.turns, most: 1 },
    narrator: { ...now.narrator, style: beside },
    cast: now.cast.map((member) => ({ ...member, place: "nearby" as const })),
  }));
  taste.add({ kind: "enjoyed", code: "animals" });
  return { ...inn, taste };
}
type Inn = Awaited<ReturnType<typeof atInn>>;
async function say({ playing }: Pick<Inn, "playing">, text: string) {
  playing.draft = text;
  const sent = playing.send(undefined);
  await later(1000);
  await sent;
  await later(quiet.ms + 1000);
}
const CUE = "let an animal turn up";
/** Sam's messages before this one, without asking anybody. */
async function told({ story, persona }: Inn, many: number, change: Partial<SavedMessage> = {}) {
  for (let at = 0; at < many; at++) {
    const mine = story.message({ from: { persona: persona.id }, name: "Sam", text: `Marked word ${at}.`, ...(at === 0 && change) }, story.branch.at(-1)!.id);
    await story.save([mine], (now) => ({ ...now, newest: mine.id }));
    const reply = story.message({ from: "narrator", name: "", text: `The fire burns, ${at}.` }, mine.id);
    await story.save([reply], (now) => ({ ...now, newest: reply.id }));
  }
}

test("the narrator is asked for it now and then, once its service may get it", async () => {
  const inn = await atInn();
  for (let at = 0; at < 8; at++) await say(inn, `Hello ${at}.`);
  expect(inn.asked).toHaveLength(8);
  expect(inn.asked.join()).not.toContain(CUE);
  inn.taste.allow(inn.model.ref.service, true);
  for (let at = 0; at < 20; at++) await say(inn, `Hello again ${at}.`);
  const given = inn.asked.filter((asked) => asked.includes(CUE));
  expect(given.length).toBeGreaterThanOrEqual(2);
  expect(given.length).toBeLessThanOrEqual(5);
  // Switched off for this story.
  await inn.story.save([], (now) => ({ ...now, taste: false }));
  const before = inn.asked.length;
  for (let at = 0; at < 8; at++) await say(inn, `And again ${at}.`);
  expect(inn.asked.slice(before).join()).not.toContain(CUE);
});

test("what it noticed waits on its page, and nothing shows in the story", async () => {
  const inn = await atInn();
  inn.noticed.push("M4: 2, 5");
  await told(inn, 19);
  expect(inn.noticing).toEqual([]);
  await say(inn, "I look at the odd key.");
  expect(inn.noticing).toHaveLength(1);
  expect(inn.noticing[0]).toContain("odd key");
  // Once for each time that it is due.
  inn.taste.notice({ code: "clues", home: false });
  const { waiting } = inn.taste;
  inn.taste.answer(false);
  await say(inn, "I turn it over.");
  expect(inn.noticing).toHaveLength(1);
  expect(waiting).toMatchObject({ code: "clues" });
  expect(inn.asked.join()).not.toMatch(/riddle|clue/i);
  const { failure, ended } = inn.playing.groupAt(null);
  expect(failure).toBeUndefined();
  expect(ended?.why).not.toBe("stopped");
});

test("nothing is looked for after a hint, with others, switched off, or while one waits", async () => {
  const cases: ((inn: Inn) => unknown)[] = [
    (inn) => inn.taste.setNotices(false),
    (inn) => inn.taste.notice({ code: "jokes", home: true }),
    (inn) => Object.assign(inn.options, { isShared: () => true }),
    (inn) => inn.story.save([], (now) => ({ ...now, taste: false })),
    (inn) => inn.story.save([], (now) => ({ ...now, readers: [] })),
  ];
  for (const change of cases) {
    const inn = await atInn();
    await told(inn, 19);
    await change(inn);
    await say(inn, "I look at the odd key.");
    expect(inn.noticing).toEqual([]);
  }
  const inn = await atInn();
  await told(inn, 19, { hints: [{ hint: crypto.randomUUID(), what: "given" }] });
  await say(inn, "I look at the odd key.");
  expect(inn.noticing).toEqual([]);
});

test("every line has words", () => {
  expect(allOffers().length).toBeGreaterThan(20);
  expect(allOffers().every(({ words }) => words.length > 0)).toBe(true);
});

test("the list is in its own record alone, and only the narrator's service is sent a line", async () => {
  const inn = await atInn();
  inn.taste.allow(inn.model.ref.service, true);
  inn.taste.add({ kind: "enjoyed", text: "marked_line" });
  inn.noticed.push("M4: 2, 5");
  await told(inn, 19);
  for (let at = 0; at < 6; at++) await say(inn, `Hello ${at}.`);
  expect(inn.noticing).toHaveLength(1);
  inn.taste.answer(false);
  await saved(inn.taste);
  await later(100);
  const records = [...inn.store.items.values()];
  const holding = records.filter((one) => /marked_line|"clues"|"animals"/.test(JSON.stringify(one)));
  // So nothing that is made from a story, such as a share or a file, can hold it.
  expect(holding.map(({ collection }) => collection)).toEqual(["settings"]);
  const beside = [inn.noticing, inn.read, inn.remembering, inn.questions, inn.directing, inn.forms];
  expect(JSON.stringify(beside)).not.toContain("marked_line");
});

/** Plays with a service elsewhere that is slow to say what the user enjoys, or fails. */
async function slowly(isBad: boolean) {
  const inn = await atInn(60);
  Object.assign(inn.model.target, away.target);
  let asked = 0;
  const kinds: unknown[] = [];
  const { stream } = inn.options;
  const slow: typeof stream = async function* (target, chat, readers, signal) {
    if (chat.params?.max_tokens === MOST_NOTICED) {
      asked++;
      // Not to think about it, where the model can leave that.
      kinds.push(chat.background);
      await new Promise((done) => setTimeout(done, 6000));
      if (isBad) throw new Error("no");
    }
    yield* stream(target, chat, readers, signal);
  };
  Object.assign(inn.options, { stream: slow });
  // It takes the stream when it is made.
  inn.playing.close();
  const playing = new Playing(inn.options);
  await playing.open();
  const { story } = playing;
  await told({ ...inn, story }, 19);
  return { playing, asked: () => asked, kinds };
}

test.each([
  { isBad: false, gap: 1500 },
  { isBad: true, gap: 9000 },
])("it asks once, however quick the user is and whether it fails: $isBad", async ({ isBad, gap }) => {
  const { playing, asked, kinds } = await slowly(isBad);
  for (let at = 0; at < 6; at++) {
    playing.draft = `I look ${at}.`;
    const sent = playing.send(undefined);
    await later(gap);
    await sent;
  }
  await later(20_000);
  expect(asked()).toBe(1);
  expect(kinds).toEqual(["form"]);
});

test("the scene director is asked if it is calm only when the narrator is next", async () => {
  const run = async (speaks: "first_each_round" | "when_needed") => {
    const inn = await atInn(60);
    inn.taste.allow(inn.model.ref.service, true);
    const place = speaks === "when_needed" ? ("stage" as const) : ("nearby" as const);
    await inn.story.save([], (now) => ({
      ...now,
      narrator: { ...now.narrator, style: { beside_cast: { speaks } } },
      cast: now.cast.map((member) => ({ ...member, place })),
    }));
    await inn.direct({ marks: false });
    let calm = 0;
    for (let at = 0; at < 14; at++) {
      const before = inn.directing.length;
      await say(inn, `Marta, how are you ${at}?`);
      if (!inn.directing.slice(before).some(({ asks }) => asks.some((one) => /calm/i.test(one)))) continue;
      calm++;
      expect(inn.story.branch.at(-1)!.from).toBe("narrator");
    }
    return calm;
  };
  await run("when_needed");
  expect(await run("first_each_round")).toBeGreaterThan(0);
});

test("a narrator whom the scene director picks makes room for nothing, for nobody asked if it is calm", async () => {
  const inn = await atInn();
  const { story, who, taste } = inn;
  taste.allow(inn.model.ref.service, true);
  await story.save([], (now) => ({
    ...now,
    talk: { ...now.talk, pause: 3 },
    narrator: { ...now.narrator, style: { beside_cast: { speaks: "when_needed" } } },
    cast: now.cast.map((member) => ({ ...member, place: "stage" as const })),
  }));
  await inn.direct({ marks: false });
  let narrated = 0;
  for (let at = 0; at < 16; at++) {
    for (const from of [who.Marta, who.Pim]) {
      const said = story.message({ from, name: "", text: `It is late, ${at}.` }, story.branch.at(-1)!.id);
      await story.save([said], (now) => ({ ...now, newest: said.id }));
    }
    inn.directions.push({ "Who should speak": "Narrator" });
    await say(inn, `What a night, ${at}.`);
    inn.directions.length = 0;
    if (story.branch.at(-1)!.from === "narrator") narrated++;
  }
  expect(narrated).toBeGreaterThan(10);
  expect(inn.asked.join()).not.toContain(CUE);
});
