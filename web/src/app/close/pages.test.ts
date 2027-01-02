import { readFileSync } from "node:fs";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import type { CloseMenus } from "../../protocol/CloseMenus";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { playInn, pretendData } from "../chat/testing";
import { inTurnFor } from "../chat/one-by-one";
import { answerTheme, asks } from "./asks.svelte";
import { closeOf, emptyMenus, readClose, saveClose } from "./close.svelte";
import HerePage from "./HerePage.svelte";
import MenuPage from "./MenuPage.svelte";
import ThemeAsks from "./ThemeAsks.svelte";

beforeAll(() => void initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") }));

let page: object | undefined;
afterEach(async () => {
  if (page) await unmount(page);
  page = undefined;
  document.body.replaceChildren();
});
// biome-ignore lint/suspicious/noExplicitAny: each page has props of its own
const open = (what: any, props: object) => (page = mount(what, { target: document.body, props: props as never }));
const text = () => document.body.textContent!.replace(/\s+/g, " ");
const sees = (words: string) => vi.waitFor(() => expect(text()).toContain(words));
const button = (name: string) => [...document.querySelectorAll("button")].find((one) => one.textContent!.trim().startsWith(name))!;
const press = (one: HTMLElement) => flushSync(() => one.click());
/** One of the answers beside a question. */
function pick(question: string, answer: string) {
  const group = document.querySelector(`[aria-label="${question}"]`) ?? [...document.querySelectorAll("fieldset")].find((one) => one.textContent!.includes(question))!;
  const label = [...group.querySelectorAll("label")].find((one) => one.textContent!.trim() === answer)!;
  press(label.querySelector("input") ?? (label.control as HTMLElement));
}
function write(label: string, words: string, at = 0) {
  const box = [...document.querySelectorAll("label")].filter((one) => one.textContent!.trim().startsWith(label))[at]!.control as HTMLInputElement;
  box.value = words;
  flushSync(() => box.dispatchEvent(new Event("input", { bubbles: true })));
  box.dispatchEvent(new Event("change", { bubbles: true }));
}
const ID = "00000000-0000-4000-8000-000000000001";
const THEME = { id: ID, text: "A little jealousy", how: "ask_first" as const };
const menus = (part: Partial<CloseMenus>): CloseMenus => ({ ...emptyMenus(), ...part });
const withTheme = () => menus({ edge: { ...emptyMenus().edge, themes: [THEME] } });

test("looking at the NSFW page stores nothing, and what is picked is stored", async () => {
  const { data } = pretendData();
  open(MenuPage, { data, level: "nsfw" });
  await sees("Who may make the first move");
  expect(await data.list("settings")).toEqual([]);
  pick("Who may make the first move", "Either of us");
  write("A word of your own", "Lantern");
  await vi.waitFor(async () => expect(await readClose(data)).toMatchObject({ word: "Lantern", nsfw: { choices: { first_move: "either", pace: null } } }));

  press(button("Add"));
  write("Name", "Pet name");
  await vi.waitFor(async () => expect((await readClose(data))!.nsfw.fields).toMatchObject([{ name: "Pet name", when: "while_close", every_time: false }]));
  // Saved, read again and never there twice.
  expect((await readClose(data))!.nsfw.fields).toHaveLength(1);
});

test("Edge says what comes from NSFW, and a theme asks first until the user picks more", async () => {
  const { data } = pretendData();
  await saveClose(data, (now) => ({ ...now, nsfw: { ...now.nsfw, choices: { ...now.nsfw.choices, pace: "slow" } } }));
  open(MenuPage, { data, level: "edge" });
  await sees("Pace Slow");
  write("Another one", "A game with rules");
  press(button("Add"));
  await vi.waitFor(async () => expect((await readClose(data))!.edge.themes).toMatchObject([{ text: "A game with rules", how: "ask_first" }]));
  press(button("Pace"));
  pick("How fast it goes", "Fast");
  await sees("Fast, only for Edge");
  await vi.waitFor(async () => expect(await readClose(data)).toMatchObject({ nsfw: { choices: { pace: "slow" } }, edge: { choices: { pace: "fast" } } }));
});

test("menus that don't open are never shown as empty", async () => {
  for (const [form, says] of [[2, "A newer InnKeeper wrote your menus"], [1, "Your menus don’t open right now"]] as const) {
    const { data } = pretendData();
    await data.save({ id: await data.idFor("close"), collection: "settings", content: { about: "close", form, menus: { what: 1 } } });
    open(MenuPage, { data, level: "nsfw" });
    await sees(says);
    expect(text()).toContain("your own word doesn’t end a scene");
    expect(text()).not.toContain("Who may make the first move");
    expect(!!button("Begin with empty menus")).toBe(form === 1);
    await unmount(page!);
    page = undefined;
  }
});

/** The page for one story, whose people have the ages and whose level is given. */
async function here(level: SavedRoleplay["level"], age: number | null, part: Partial<SavedRoleplay> = {}) {
  const inn = await playInn();
  for (const collection of ["character", "persona"] as const)
    for (const one of await inn.data.list(collection))
      if (one.state === "open") await inn.data.save({ id: one.id, collection, content: { ...(one.content as Piece), age } });
  const saved = async () => {
    const held = await inn.data.get(inn.story.id);
    return (held as { content: SavedRoleplay }).content;
  };
  await inn.data.save({ id: inn.story.id, collection: "chat", content: { ...(await saved()), level, ...part } });
  await saveClose(inn.data, () => withTheme());
  return { ...inn, saved };
}

test("a story says when none of it counts, and why", async () => {
  for (const [level, age, part, says] of [
    ["edge", 17, {}, "Somebody in this story is under 18."],
    ["edge", null, {}, "no stated age yet"],
    ["sfw", 34, {}, "This story is neither NSFW nor Edge."],
  ] as const) {
    const { data, story } = await here(level, age, part);
    open(HerePage, { data, story: story.id });
    await sees("Nothing here counts right now");
    expect(text()).toContain(says);
    // Nobody under 18 or without a stated age is ever asked about here.
    expect(text().includes("May begin")).toBe(age === 34);
    expect(text().includes("Changed for this story")).toBe(age !== 17);
    expect(text().includes("Themes that ask first")).toBe(age === null);
    await unmount(page!);
    page = undefined;
  }
});

test("who may begin, and how somebody is, counts for that story only", async () => {
  const { data, story, who, saved } = await here("nsfw", 34);
  open(HerePage, { data, story: story.id });
  await sees("The people");
  expect(text()).not.toContain("Nothing here counts");
  const marta = story.pieceHere(who.Marta.character)!;
  pick(`${marta.name}, first move`, "May begin");
  press(button("Pace"));
  pick("How fast it goes", "Slow");
  await vi.waitFor(async () => expect((await saved()).close).toMatchObject({ choices: { pace: "slow" }, people: [{ piece: marta.id, may_begin: true }] }));
  expect((await readClose(data))!.nsfw.choices.pace).toBeNull();

  press(button("All as in my NSFW menu"));
  await vi.waitFor(async () => expect((await saved()).close).toBeUndefined());
});

test("a theme that asks first is answered for one story", async () => {
  const { data, story, saved } = await here("edge", 34);
  asks.about(story.id, ID);
  open(ThemeAsks, { data, story: story.id });
  await sees("A little jealousy");
  press(button("Yes, in this story"));
  await vi.waitFor(async () => expect(closeOf(await saved()).themes).toEqual([{ id: ID, yes: true }]));
  await vi.waitFor(() => expect(text()).not.toContain("A little jealousy"));
  expect(asks.of(story.id)).toBeUndefined();
});

test("an answer to a theme waits for what else is being saved in the story", async () => {
  const { data, story, saved } = await here("edge", 34);
  let go = () => {};
  const before = inTurnFor(data, story.id, async () => {
    const now = await saved();
    await new Promise<void>((resolve) => (go = resolve));
    await data.save({ id: story.id, collection: "chat", content: { ...now, name: "Saved first" } });
  });
  const answered = answerTheme(data, story.id, ID, true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  go();
  await Promise.all([before, answered]);
  expect(await saved()).toMatchObject({ name: "Saved first", close: { themes: [{ id: ID, yes: true }] } });
});

test("nobody is asked about a theme that was deleted or changed", async () => {
  const { data, story } = await here("edge", 34);
  await saveClose(data, () => menus({ edge: { ...emptyMenus().edge, themes: [{ ...THEME, how: "often" }] } }));
  asks.about(story.id, ID);
  open(ThemeAsks, { data, story: story.id });
  await vi.waitFor(() => expect(asks.of(story.id)).toBeUndefined());
  expect(text()).not.toContain("A little jealousy");
});

test("the page says when a word from before has to be set again", async () => {
  const { data, store } = pretendData();
  const words = "before you started fresh";
  open(MenuPage, { data, level: "nsfw" });
  await sees("A word of your own");
  expect(text()).not.toContain(words);
  const old = crypto.randomUUID();
  store.items.set(old, { id: old, collection: "settings", parent: null, synced: true, state: "locked" });
  store.tell([store.items.get(old)!]);
  await sees(words);
  // Another change does not hide it.
  pick("How fast it goes", "Slow");
  await vi.waitFor(async () => expect((await readClose(data))!.nsfw.choices.pace).toBe("slow"));
  await sees(words);
  write("A word of your own", "Harbour");
  await vi.waitFor(async () => expect((await readClose(data))!.word).toBe("Harbour"));
  await vi.waitFor(() => expect(text()).not.toContain(words));
  expect(store.items.get(old)).toMatchObject({ state: "locked" });
});

test("what was set last is stored where it belongs, however fast the user goes on", async () => {
  const { data } = pretendData();
  // As the shell gives it: another page is asked for before the last change is stored.
  let level: "nsfw" | "edge" | undefined = "edge";
  open(MenuPage, { data, get level() { return level; } });
  await sees("Your themes");
  write("Another one", "A game with rules");
  press(button("Add"));
  pick("Who leads", "Them");
  level = undefined;
  await unmount(page!);
  page = undefined;
  await vi.waitFor(async () => expect((await readClose(data))!.edge).toMatchObject({ themes: [{ text: "A game with rules" }], choices: { leads: "them" } }));
  expect((await readClose(data))!.nsfw).toEqual(emptyMenus().nsfw);
});
