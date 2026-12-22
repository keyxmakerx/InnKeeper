import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { newPersona } from "../characters/personas";
import { playInn, pretendData } from "../chat/testing";
import { Story } from "../chat/story.svelte";
import { ApiError, type Data } from "../data";
import { VaultError } from "../vault";
import { initSync } from "../../wasm/inn_wasm";
import type { Bookmark, HostBook, PlayerBook } from "./book";
import { Desk, openTable, type Since } from "./desk";
import { HostStore } from "./host";
import { ask, codeFor, isIn, leave, readInvite, whyNot } from "./join";
import type { Invitation } from "./parts";
import { PlayerStore } from "./player";
import { pretendKeys as keys } from "./pretend/keys";
import { pretendRules as rules, useTemplate } from "./pretend/rules";
import { PretendServer } from "./pretend/server";
import { Shared } from "./shared";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const INN = "The inn at the ford";
const settled = () => new Promise((done) => setTimeout(done));

/** The host's side, with one of their stories opened to others. */
async function openInn(explicit = false) {
  const inn = await playInn();
  const { data, playing } = inn;
  const { story: own } = playing;
  useTemplate(own.saved!);
  const past = own.message({ from: { persona: own.saved!.playing }, name: "Sam", text: "Only between us." });
  await own.save([past], (now) => ({ ...now, newest: past.id }));
  const server = new PretendServer();
  const book = await openTable(data, { keys, server: server.as("host") }, { chat: own.id, from: past.id, so_far: "Sam came in from the rain.", explicit });
  const shared = await Shared.open(keys, server.as("host"), book.now, book.remember);
  const desk = new Desk(keys, server.as("host"), book, shared);
  const store = new HostStore({ data, book, shared, rules, describe: () => ({ name: "Attic", local: true }), plays: () => true });
  await store.meet();
  const host = new Story(store as unknown as Data, own.id);
  await host.open();
  const says = async (): Promise<Invitation> => ({ name: INN, services: await Promise.all(own.saved!.readers.map((one) => store.show(one))), explicit });
  return { ...inn, server, book, shared, desk, store, host, past, says, record: server.stories.get(book.now.story)! };
}
type Inn = Awaited<ReturnType<typeof openInn>>;
type Guest = Awaited<ReturnType<typeof comeIn>>;

const personaOf = (name: string, age: number | null = 30) => ({ ...newPersona(name, `${name} wears a hat.`), age });

async function knock(inn: Inn, name: string, age: number | null = 30) {
  const { server, desk } = inn;
  const { link } = await desk.invite(`for ${name}`, await inn.says());
  const own = pretendData();
  const doors = { keys, server: server.as(name) };
  const invite = await readInvite(doors, link);
  const agreed = { services: invite.services.map(({ id }) => id), explicit: invite.explicit };
  const { book, code } = await ask(own.data, doors, invite, name, personaOf(name, age), agreed);
  return { own, doors, invite, book, code };
}

async function sitDown(name: string, { own, doors, book }: { own: ReturnType<typeof pretendData>; doors: { keys: typeof keys; server: ReturnType<PretendServer["as"]> }; book: Bookmark<PlayerBook> }) {
  const shared = await Shared.open(keys, doors.server, book.now, book.remember);
  await shared.pull();
  const store = await PlayerStore.open(own.data, book, shared, rules);
  await store.bring();
  return { name, own, doors, book, shared, store };
}

async function comeIn(inn: Inn, name: string, since: Since = "from here on") {
  const at = await knock(inn, name);
  const [who] = await inn.desk.knocks();
  await inn.desk.letIn(who!, since);
  await inn.store.meet();
  expect(await isIn(at.doors, at.book)).toBe(true);
  return sitDown(name, at);
}

async function settle(inn: Inn, guests: Guest[] = []) {
  for (let round = 0; round < 3; round++) {
    await inn.shared.pull();
    await inn.store.meet();
    for (const { shared } of guests) {
      await shared.refresh();
      await shared.pull();
    }
  }
  await settled();
}

async function write(story: Story, text: string) {
  const message = story.message({ from: { persona: story.saved!.playing }, name: story.persona!.name, text });
  await story.save([message], (now) => ({ ...now, newest: message.id }));
}

async function screen({ store }: Guest) {
  const story = new Story(store as unknown as Data, store.id);
  await story.open();
  return story;
}
const texts = (story: Story) => story.branch.map(({ text }) => text);
const given = (inn: Inn, name: string) =>
  JSON.stringify(inn.server.given.filter(({ account }) => account === name).map(({ what }) => what)).replaceAll(/"blob":"([^"]*)"/g, (_, blob: string) => atob(blob).replaceAll("\\", ""));

test("both see the same code, and the host sees who asks", async () => {
  const inn = await openInn();
  const { code, book, invite } = await knock(inn, "Tom");
  expect(invite).toMatchObject({ name: INN, explicit: false, services: [{ name: "Attic", local: true }] });
  expect(await inn.desk.knocks()).toMatchObject([{ name: "Tom", code, label: "for Tom" }]);
  expect(code).toMatch(/^[A-Z]{4}-[A-Z]{4}-[A-Z]{4}$/);
  expect(await codeFor({ keys }, book.now)).toBe(code);
  expect(await isIn({ server: inn.server.as("Tom") }, book)).toBe(false);
});

test("opening a story shares nothing of what was there before", async () => {
  const inn = await openInn();
  const tom = await comeIn(inn, "Tom");
  await write(inn.host, "Come in, Tom.");
  await settle(inn, [tom]);
  const story = await screen(tom);
  expect(texts(story)).toEqual(["Come in, Tom."]);
  expect(tom.store.story).toMatchObject({ so_far: "Sam came in from the rain." });
  expect(given(inn, "Tom")).not.toContain("Only between us.");
  expect(inn.server.sent.map(({ what }) => JSON.stringify(what)).join()).not.toContain("Only between us.");
  await write(story, "Thank you.");
  await settle(inn, [tom]);
  expect(texts(inn.host).slice(-3)).toEqual(["Only between us.", "Come in, Tom.", "Thank you."]);
});

test("a link works once, and not after the host has stopped it", async () => {
  const inn = await openInn();
  const { invite } = await knock(inn, "Tom");
  const doors = { keys, server: inn.server.as("Una") };
  await expect(readInvite(doors, invite.link)).rejects.toMatchObject({ code: "not_found" });
  const { link, id } = await inn.desk.invite("for Una", await inn.says());
  const seen = await readInvite(doors, link);
  await inn.desk.stopLink(id);
  await expect(ask(pretendData().data, doors, seen, "Una", personaOf("Una"), { services: [], explicit: false })).rejects.toMatchObject({ code: "not_found" });
});

test("an ask by a stopped link is not shown, also if the server lets it through", async () => {
  const inn = await openInn();
  await knock(inn, "Tom");
  const { id } = inn.book.now.links[0]!;
  await inn.desk.stopLink(id);
  expect(inn.record.asks).toHaveLength(1);
  expect(await inn.desk.knocks()).toEqual([]);
});

test("an invite that somebody else made for the same link is refused", async () => {
  const inn = await openInn();
  const { link } = await inn.desk.invite("for Tom", await inn.says());
  const mallory = await keys.newPlayer();
  const me = await keys.usePlayer({ player: crypto.randomUUID(), keys: mallory.keys }, mallory.secrets);
  // Whoever runs the server and has seen the link.
  const forged = JSON.parse(new TextDecoder().decode((await keys.sealInvite(inn.book.now.story, me, new TextEncoder().encode(JSON.stringify(await inn.says())))).blob));
  const real = JSON.parse(atob(inn.record.links[0]!.blob));
  inn.record.links[0]!.blob = btoa(JSON.stringify({ ...forged, needs: real.needs }));
  await expect(readInvite({ keys, server: inn.server.as("Tom") }, link)).rejects.toThrow(VaultError);
});

test("an ask whose keys were swapped shows another code or nothing", async () => {
  const inn = await openInn();
  const { code } = await knock(inn, "Tom");
  const other = await knock(inn, "Una");
  // The server puts Una's ask in Tom's place.
  const [toms, unas] = inn.record.asks;
  toms!.blob = unas!.blob;
  const knocks = await inn.desk.knocks();
  expect(knocks.map((one) => one.code)).toEqual([other.code]);
  expect(knocks.map((one) => one.code)).not.toContain(code);
});

test("a key that the host did not hand over is refused", async () => {
  const inn = await openInn();
  const at = await knock(inn, "Tom");
  const [who] = await inn.desk.knocks();
  await inn.desk.letIn(who!, "from here on");
  const seat = inn.record.seats.find(({ account }) => account === "Tom")!;
  const mallory = await keys.newPlayer();
  const me = await keys.usePlayer({ player: inn.book.now.player, keys: mallory.keys }, mallory.secrets);
  const evil = { vault: inn.record.vault, key: "known to the server" };
  const blob = await keys.hand([evil], inn.book.now.story, 1, who!.member, me);
  seat.handed = [{ ...seat.handed[0]!, blob: btoa(new TextDecoder().decode(blob)) }];
  await expect(sitDown("Tom", at)).rejects.toThrow(VaultError);
});

test("somebody who comes later gets nothing from before", async () => {
  const inn = await openInn();
  const tom = await comeIn(inn, "Tom");
  await write(inn.host, "A secret among three.");
  await settle(inn, [tom]);
  const una = await comeIn(inn, "Una");
  await write(inn.host, "Welcome, Una.");
  await settle(inn, [tom, una]);
  const stories = [await screen(tom), await screen(una)] as const;
  expect(texts(stories[0])).toEqual(["A secret among three.", "Welcome, Una."]);
  expect(texts(stories[1])).toEqual(["Welcome, Una."]);
  expect(una.store.troubles).toEqual([]);
  expect(una.store.cast.map(({ name }) => name)).toEqual(expect.arrayContaining(["Sam", "Tom", "Una"]));
  expect(una.shared.seat.story_keys).toHaveLength(1);
  // Not even that there was another key.
  expect(JSON.stringify(una.shared.all("closing"))).toBe("[]");
  await write(stories[1], "Hello.");
  await settle(inn, [tom, una]);
  expect(texts(inn.host).at(-1)).toBe("Hello.");
  expect(texts(stories[0]).at(-1)).toBe("Hello.");
  expect(tom.store.troubles).toEqual([]);
});

test("the host can let somebody read it from the beginning", async () => {
  const inn = await openInn();
  const tom = await comeIn(inn, "Tom");
  await write(inn.host, "Once upon a time.");
  await settle(inn, [tom]);
  const una = await comeIn(inn, "Una", "from the beginning");
  await settle(inn, [tom, una]);
  expect(texts(await screen(una))).toEqual(["Once upon a time."]);
});

test("somebody who was taken out reads nothing new, and what they wrote stays readable", async () => {
  const inn = await openInn();
  const tom = await comeIn(inn, "Tom");
  const una = await comeIn(inn, "Una");
  await settle(inn, [tom, una]);
  await write(await screen(tom), "I am leaving soon.");
  await settle(inn, [tom, una]);
  const had = [...tom.shared.seat.story_keys];
  await inn.desk.takeOut(tom.shared.me.player);
  await write(inn.host, "At last.");
  await settle(inn, [una]);
  await expect(tom.shared.pull()).rejects.toMatchObject({ code: "not_found" });
  // Also with the server's help, none of the keys that Tom had opens it.
  const last = [...inn.record.records.values()].filter(({ kind }) => kind === "message").at(-1)!;
  expect(had.map(({ vault }) => vault)).not.toContain(keys.vaultOf(new TextEncoder().encode(atob(last.blob!))));
  expect(texts(await screen(una)).slice(-2)).toEqual(["I am leaving soon.", "At last."]);
  // A device of Una's that was never there before.
  const again = await sitDown("Una", { own: una.own, doors: una.doors, book: una.book });
  expect(texts(await screen(again)).slice(-2)).toEqual(["I am leaving soon.", "At last."]);
  expect(again.store.troubles).toEqual([]);
  const tomsPlace = inn.host.saved!.cast.find(({ piece }) => inn.host.pieces.get(piece)?.name === "Tom");
  expect(tomsPlace).toMatchObject({ place: "away" });
  // The host is not asked for Tom's yes any more.
  expect(inn.host.saved!.readers).toHaveLength(1);
});

test("what somebody writes with an old key after they left does not count", async () => {
  const inn = await openInn();
  const tom = await comeIn(inn, "Tom");
  const una = await comeIn(inn, "Una");
  await settle(inn, [tom, una]);
  const { me, seat, players } = tom.shared;
  const key = seat.story_keys.at(-1)!;
  await inn.desk.takeOut(me.player);
  await settle(inn, [una]);
  const seed = "late";
  const id = await keys.ownId(seat.story, me.keys, seed);
  const blob = await keys.seal(key, { story: seat.story, id, kind: "message", version: 1 }, me, {
    list: players.number, chain: una.shared.newestLink, from: { seed }, content: new TextEncoder().encode(JSON.stringify({ text: "I never left.", aside: null })),
  });
  const seq = ++inn.record.seq;
  // The server helps.
  inn.record.records.set(id, { id, kind: "message", author: me.player, only: null, version: 1, seq, place: seq, blob: btoa(new TextDecoder().decode(blob)) });
  await settle(inn, [una]);
  expect(texts(inn.host)).not.toContain("I never left.");
  expect(texts(await screen(una))).not.toContain("I never left.");
});

test("an old or a second list of players is refused", async () => {
  const inn = await openInn();
  const tom = await comeIn(inn, "Tom");
  const old = structuredClone(inn.record.players);
  const una = await comeIn(inn, "Una");
  await settle(inn, [tom, una]);
  const now = inn.record.players;
  inn.record.players = old;
  await expect(tom.shared.refresh()).rejects.toThrow(VaultError);
  inn.record.players = { ...now, number: old.number };
  await expect(tom.shared.refresh()).rejects.toThrow(VaultError);
  inn.record.players = now;
  await tom.shared.refresh();
  // Two lists with one number.
  const { hash: _, ...list } = inn.shared.players;
  const key = inn.shared.seat.story_keys.at(-1)!;
  const other = await keys.sealPlayers(key, { ...list, players: list.players.slice(0, 2) }, inn.shared.me);
  inn.record.players = { number: list.number, blob: btoa(new TextDecoder().decode(other)) };
  await expect(tom.shared.refresh()).rejects.toThrow(VaultError);
});

test("a player leaves, the others wait for the host, and then go on", async () => {
  const inn = await openInn();
  const tom = await comeIn(inn, "Tom");
  const una = await comeIn(inn, "Una");
  await settle(inn, [tom, una]);
  const unas = await screen(una);
  await write(await screen(tom), "I take my words along.");
  await settle(inn, [tom, una]);
  await leave(tom.doors, tom.book, true);
  await una.shared.refresh();
  expect(una.shared.state).toBe("waits_for_host");
  await expect(write(unas, "Where is Tom?")).rejects.toThrow(ApiError);
  await inn.desk.mend();
  await settle(inn, [una]);
  await write(unas, "Where is Tom?");
  await settle(inn, [una]);
  expect(texts(inn.host).slice(-2)).toEqual(["", "Where is Tom?"]);
  expect(texts(unas)).toEqual(["Where is Tom?"]);
  // The host has signed that it was taken away, so nothing is missing.
  expect(una.store.troubles).toEqual([]);
  expect(tom.book.now.state).toBe("out");
});

test("sexual content needs everybody to be 18 or older, and to say yes", async () => {
  const inn = await openInn(true);
  const at = await knock(inn, "Tom", 17);
  expect(await whyNot(at.own.data, { ...at.invite, story: crypto.randomUUID() }, personaOf("Tom", 17))).toBe("not old enough");
  expect(await whyNot(at.own.data, { ...at.invite, story: crypto.randomUUID() }, personaOf("Tom", null))).toBe("not old enough");
  expect(await whyNot(at.own.data, at.invite, personaOf("Tom"))).toBe("in it already");
  // His browser asks all the same.
  const [who] = await inn.desk.knocks();
  await expect(inn.desk.letIn({ ...who!, agreed: { ...who!.agreed, explicit: false } }, "from here on")).rejects.toThrow(ApiError);
  await inn.desk.letIn(who!, "from here on");
  const tom = await sitDown("Tom", at);
  await settle(inn, [tom]);
  expect(inn.book.now.people).toMatchObject([{ name: "Tom", persona: null }]);
  await write(await screen(tom), "Hello.");
  await settle(inn, [tom]);
  expect(texts(inn.host)).not.toContain("Hello.");
});

test("a story with others becomes sexual only once everybody has said yes", async () => {
  const inn = await openInn();
  const tom = await comeIn(inn, "Tom");
  await settle(inn, [tom]);
  await inn.store.stateExplicit(true);
  await settle(inn, [tom]);
  expect(inn.book.now).toMatchObject({ explicit: false, wants_explicit: true });
  expect(tom.store.story).toMatchObject({ explicit: false, wants_explicit: true });
  await tom.store.agree((now) => ({ ...now, explicit: true }));
  await settle(inn, [tom]);
  expect(tom.store.story).toMatchObject({ explicit: true });
});

test("a lost answer to an ask is found out later", async () => {
  const inn = await openInn();
  const { link } = await inn.desk.invite("for Tom", await inn.says());
  const server = inn.server.as("Tom");
  const doors = { keys, server: { ...server, ask: async (what: Parameters<typeof server.ask>[0]) => (await server.ask(what), Promise.reject(new ApiError("offline"))) } };
  const own = pretendData();
  await expect(ask(own.data, doors, await readInvite(doors, link), "Tom", personaOf("Tom"), { services: [], explicit: false })).rejects.toMatchObject({ code: "offline" });
  const [kept] = await own.data.list<PlayerBook>("together");
  expect(kept).toMatchObject({ content: { state: "asking" } });
  const [who] = await inn.desk.knocks();
  expect(await keys.code(link, inn.book.now.story, inn.shared.seat.host, who!.member, "Tom")).toBe(who!.code);
});

test("the host's keys are in the host's own records, and the story ends", async () => {
  const inn = await openInn();
  const tom = await comeIn(inn, "Tom");
  await inn.desk.end();
  await tom.shared.refresh();
  expect(tom.shared.state).toBe("ended");
  await expect(write(inn.host, "Still here.")).resolves.toBeUndefined();
  await settle(inn, [tom]);
  expect(given(inn, "Tom")).not.toContain("Still here.");
  const item = await inn.data.get<HostBook>(inn.book.id);
  expect(item).toMatchObject({ collection: "together", content: { story_keys: expect.arrayContaining([expect.anything()]) } });
});
