import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { CloseMenus } from "../../protocol/CloseMenus";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { closeAsks } from "../../engine";
import { initSync } from "../../wasm/inn_wasm";
import { type CloseProblem, emptyMenus, withClose, closeOf } from "../close/close.svelte";
import { storyOf } from "./scene";
import { type Answer, playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const BEGINS = "one small thing to come closer to Sam";
const MARK = "MARKER";

type Inn = Awaited<ReturnType<typeof playInn>>;

/** Sam and Marta are alone, both grown, and have talked for a while. */
async function alone(answers: Answer[], change: (menus: CloseMenus) => void = () => {}) {
  const inn = await playInn(answers);
  const { store, story, persona, who, pieces } = inn;
  for (const one of [persona, ...pieces.values()]) {
    const { collection, parent } = store.items.get(one.id)!;
    await store.saveAll([{ id: one.id, collection, parent, content: { ...one, age: 35 } }]);
  }
  await vi.waitFor(() => expect(story.persona?.age).toBe(35));
  await story.save([], (now) => ({
    ...now,
    level: "nsfw",
    turns: { ...now.turns, most: 1 },
    narrator: { ...now.narrator, style: "none" },
    cast: now.cast.map((one) => ({ ...one, place: one.piece === who.Marta.character ? "stage" : "away" })),
  }));
  for (let at = 0; at < 12; at++) {
    const from = at % 2 ? who.Marta : { persona: persona.id };
    const said = story.message({ from, name: "", text: `They talk about the weather, ${at}.` }, story.branch.at(-1)!.id);
    await story.save([said], (now) => ({ ...now, newest: said.id }));
  }
  const menus = emptyMenus();
  menus.word = "Lantern moon";
  menus.nsfw.choices.first_move = "either";
  menus.nsfw.fields = [{ id: crypto.randomUUID(), name: "Nerves", text: `${MARK} laughs`, when: "any", who: null, every_time: true }];
  change(menus);
  const close: { menus: CloseMenus; loaded: Promise<void>; problem: CloseProblem | undefined } = { menus, loaded: Promise.resolve(), problem: undefined };
  Object.assign(inn.options, { close });
  return { ...inn, close };
}
async function say({ playing }: Pick<Inn, "playing">, text: string) {
  playing.draft = text;
  const sent = playing.send(undefined);
  await later(5000);
  await sent;
}
const began = ({ story }: Pick<Inn, "story">) => story.branch.filter((one) => one.first_move);

test("whoever may begin is told so once, and the reply says so, in another version too", async () => {
  const inn = await alone(["She moves closer.", "She sits down.", "Good.", "Yes."]);
  await say(inn, "The rain is loud.");
  expect(inn.asked[0]).toContain(BEGINS);
  expect(inn.asked[0]).toContain(`- Nerves: ${MARK} laughs`);
  expect(began(inn).map(({ text }) => text)).toEqual(["She moves closer."]);
  await inn.playing.rewrite(began(inn)[0]!);
  await later(5000);
  expect(inn.asked[1]).toContain(BEGINS);
  expect(began(inn).map(({ text }) => text)).toEqual(["She sits down."]);
  await say(inn, "It is.");
  expect(inn.asked[2]).not.toContain(BEGINS);
  expect(began(inn)).toHaveLength(1);
  // No helper is told of it.
  expect(JSON.stringify([inn.read, inn.remembering, inn.questions, inn.forms, inn.directing])).not.toContain(MARK);
});

test("the word of one's own ends it", async () => {
  const inn = await alone(["She lets go."]);
  await say(inn, "lantern moon");
  expect(inn.asked[0]).toContain("Sam has just said no to what Marta");
  expect(inn.asked[0]).not.toContain(BEGINS);
  expect(inn.asked[0]).not.toContain(MARK);
  expect(began(inn)).toEqual([]);
});

test.each<[string, (inn: Awaited<ReturnType<typeof alone>>) => void]>([
  ["can't be read", (inn) => void (inn.close.problem = "unread")],
  ["are in a story with others", (inn) => void (inn.options.isShared = () => true)],
])("menus that %s count for nothing", async (_, change) => {
  const inn = await alone(["Hm."]);
  change(inn);
  await say(inn, "The rain is loud. Lantern moon.");
  expect(inn.asked[0]).not.toContain(BEGINS);
  expect(inn.asked[0]).not.toContain(MARK);
  expect(inn.asked[0]).not.toContain("has just said no");
  expect(began(inn)).toEqual([]);
});

test("a story in which nothing is set is asked for as before", async () => {
  const [one, other] = [await alone(["Hm."], (menus) => void Object.assign(menus, emptyMenus())), await alone(["Hm."])];
  Object.assign(other.options, { close: undefined });
  await say(one, "The rain is loud.");
  await say(other, "The rain is loud.");
  expect(one.asked[0]).toBe(other.asked[0]);
  expect(one.story.branch.at(-1)).not.toHaveProperty("first_move");
});

test("a theme that waits for a yes is asked about once it has been close, and not before", async () => {
  const inn = await alone([], (menus) => void (menus.edge.themes = [{ id: crypto.randomUUID(), text: "a game with rules", how: "ask_first" }]));
  await inn.story.save([], (now) => ({ ...now, level: "edge" }));
  const asks = () => closeAsks(storyOf(inn.playing.momentHere!, 1));
  expect(asks()).toBeNull();
  for (let at = 0; at < 12; at++) {
    const from = at % 2 ? inn.who.Marta : { persona: inn.persona.id };
    const said = inn.story.message({ from, name: "", text: at ? `The snow, ${at}.` : "I kiss her." }, inn.story.branch.at(-1)!.id);
    await inn.story.save([said], (now) => ({ ...now, newest: said.id }));
    if (!at) expect(asks()).toBeNull();
  }
  expect(asks()).toBe(inn.close.menus.edge.themes[0]!.id);
});

test("a line about somebody who turned out to be another is about that one", async () => {
  const inn = await alone([]);
  const [stranger, marta] = [crypto.randomUUID(), inn.who.Marta.character];
  const moment = inn.playing.momentHere!;
  const close = structuredClone(inn.close.menus);
  close.nsfw.fields[0]!.who = stranger;
  const told = storyOf({ ...moment, same: [{ piece: stranger, is: marta }], close }, 1);
  expect(told.close?.nsfw.fields[0]?.who).toBe(marta);
  expect(close.nsfw.fields[0]!.who).toBe(stranger);
});

test("somebody may begin in one story only, and a deleted first move stays one", async () => {
  const inn = await alone(["She moves closer.", "Hm."], (menus) => void (menus.nsfw.choices.first_move = null));
  const close = closeOf(inn.story.saved!);
  const people = [{ piece: inn.who.Marta.character, may_begin: true, text: "" }];
  await inn.story.save([], (now) => withClose(now, { ...close, people }));
  await say(inn, "The rain is loud.");
  expect(inn.asked[0]).toContain(BEGINS);
  const [first] = began(inn) as [SavedMessage];
  await inn.playing.delete(first);
  await later(5000);
  await say(inn, "And cold.");
  expect(inn.asked.at(-1)).not.toContain(BEGINS);
});
