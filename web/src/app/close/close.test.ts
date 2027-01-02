import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import type { CloseField } from "../../protocol/CloseField";
import type { CloseMenus } from "../../protocol/CloseMenus";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { withoutPerson } from "../assistant/joining";
import { playInn, pretendData } from "../chat/testing";
import { compare } from "../shell/clash/compare";
import { beginAnew, closeOf, emptyMenus, OwnClose, readClose, saveClose, withAnswer, withClose, withPersonClose } from "./close.svelte";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const field = (id: string, name: string): CloseField =>
  ({ id: `00000000-0000-4000-8000-00000000000${id}`, name, text: "Sparrow.", when: "while_close", who: null, every_time: false });
const named = (name: string) => (menus: CloseMenus): CloseMenus =>
  ({ ...menus, nsfw: { ...menus.nsfw, fields: [...menus.nsfw.fields, field("1", name)] } });

test("what is set comes back, and nothing is stored before that", async () => {
  const { data } = pretendData();
  expect(await readClose(data)).toEqual(emptyMenus());
  expect(await data.list("settings")).toEqual([]);
  await saveClose(data, named("Pet name"));
  await saveClose(data, (menus) => ({ ...menus, word: "Lantern" }));
  expect(await readClose(data)).toEqual({ ...named("Pet name")(emptyMenus()), word: "Lantern" });
  expect(await data.list("settings")).toHaveLength(1);
  await expect(saveClose(data, (menus) => ({ ...menus, word: "w".repeat(41) }))).rejects.toThrow();
  expect((await readClose(data))!.word).toBe("Lantern");
});

test("menus that don't open are never taken for empty ones, or written over", async () => {
  const { data, store } = pretendData();
  const id = await data.idFor("close");
  const save = (content: unknown) => data.save({ id, collection: "settings", content });
  for (const content of [
    { about: "close", form: 2, menus: emptyMenus() },
    { about: "close", form: 1, menus: { ...emptyMenus(), music: true } },
    { about: "close", form: 1 },
  ]) {
    await save(content);
    expect(await readClose(data)).toBeNull();
    await expect(saveClose(data, named("Mine"))).rejects.toThrow();
    const own = new OwnClose(data);
    await own.loaded;
    expect([own.ready, own.problem]).toEqual([true, content.form === 2 ? "newer" : "unread"]);
    own.change(named("Mine"));
    expect(own.isWaiting).toBe(false);
    own.close();
    await beginAnew(data);
    expect(await readClose(data)).toEqual(content.form === 2 ? null : emptyMenus());
  }
  store.items.set(id, { ...store.items.get(id)!, state: "locked" } as never);
  expect(await readClose(data)).toBeNull();
});

test("what two devices change one after the other is both there", async () => {
  const { data, store } = pretendData();
  const own = new OwnClose(data);
  await own.loaded;
  own.change(named("Pet name"));
  await saveClose(data, (menus) => ({ ...menus, word: "Lantern" }));
  await own.loaded;
  expect([own.menus.word, own.menus.nsfw.fields[0]?.name]).toEqual(["Lantern", "Pet name"]);
  store.fails = true;
  await own.flush();
  expect([own.unsaved, own.isWaiting]).toEqual([true, true]);
  store.fails = false;
  own.close();
  await vi.waitFor(async () =>
    expect(await readClose(data)).toMatchObject({ word: "Lantern", nsfw: { fields: [{ name: "Pet name" }] } }));
});

test("the record comes along from another account, and what is taken out stays away", async () => {
  const { data, store } = pretendData();
  await saveClose(data, named("Old"));
  const idFor = data.idFor;
  store.idFor = (what: string) => idFor(`b ${what}`);
  expect((await readClose(data))!.nsfw.fields).toHaveLength(1);
  await saveClose(data, emptyMenus);
  store.idFor = (what: string) => idFor(`c ${what}`);
  expect(await readClose(data)).toEqual(emptyMenus());
  expect(await data.list("settings")).toHaveLength(1);
});

test("of two that came along none counts, and the person is told", async () => {
  const { data } = pretendData();
  const words = ["Lantern", "Harbour"];
  for (const [at, word] of words.entries()) {
    const id = await data.idFor(`from before ${at}`);
    await data.save({ id, collection: "settings", content: { about: "close", form: 1, menus: { ...emptyMenus(), word } } });
  }
  const own = new OwnClose(data);
  await own.loaded;
  expect(own.problem).toBe("unread");
  own.close();
  await expect(saveClose(data, named("Mine"))).rejects.toThrow();
  expect(await data.list("settings")).toHaveLength(2);
  await beginAnew(data);
  expect(await readClose(data)).toEqual(emptyMenus());
  expect(await data.list("settings")).toHaveLength(1);
});

test("a story names it only while something is set, and nobody who left may still begin", async () => {
  const inn = await playInn();
  const story = (await inn.data.get(inn.options.id))!;
  const roleplay = (story as { content: SavedRoleplay }).content;
  const who = roleplay.cast[0]!.piece;
  expect("close" in withClose(roleplay, closeOf(roleplay))).toBe(false);
  const set = withClose(roleplay, withPersonClose(closeOf(roleplay), who, { may_begin: true }));
  expect(set.close!.people).toEqual([{ piece: who, may_begin: true, text: "" }]);
  expect(withoutPerson(set, who).close).toBeUndefined();
  const back = withClose(set, withPersonClose(closeOf(set), who, { may_begin: null }));
  expect("close" in back).toBe(false);
});

test("an answer to a theme goes with the theme", () => {
  const theme = (id: string) => ({ id, text: "Dares", how: "ask_first" as const });
  const menus = { ...emptyMenus(), edge: { ...emptyMenus().edge, themes: [theme("a"), theme("b")] } };
  let close = closeOf({});
  for (const id of ["a", "gone", "b"]) close = withAnswer(close, menus, id, true);
  close = withAnswer(close, menus, "a", false);
  expect(close.themes).toEqual([{ id: "b", yes: true }, { id: "a", yes: false }]);
  for (let at = 0; at < 50; at += 1) close = withAnswer(close, null, `${at}`, true);
  expect(close.themes).toHaveLength(40);
});

test("two devices together never let more of it happen than both said", () => {
  const person = (may_begin: boolean | null, text = "") => ({ people: [{ piece: "a", may_begin, text }] });
  expect(compare(person(true), person(false), person(true, "Shy."))).toMatchObject({ joined: person(false, "Shy."), clashes: [] });
  expect(compare(person(false), person(true), person(false, "Shy.")).clashes).toHaveLength(1);
  const menus = (first_move: string | null, pace: string | null = null) => ({ nsfw: { choices: { first_move, pace } } });
  expect(compare(menus("either"), menus("only_me"), menus("either", "slow"))).toMatchObject({ joined: menus("only_me", "slow"), clashes: [] });
  expect(compare(menus(null), menus("either"), menus(null, "slow")).clashes).toHaveLength(1);
  const message = (more: object) => ({ id: "1", after: null, from: "narrator", text: "Hi.", revision: 0, ...more });
  expect(compare(undefined, message({}), message({ first_move: true }))).toMatchObject({ joined: { first_move: true }, clashes: [] });
});
