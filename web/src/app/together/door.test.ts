import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import { pretendData } from "../chat/testing";
import { Story } from "../chat/story.svelte";
import { ApiError, type Data } from "../data";
import { fromBase64, toBase64, together, VaultError, vaultOf } from "../vault";
import { initSync } from "../../wasm/inn_wasm";
import type { HostBook, PlayerBook } from "./book";
import type { NewTable, Since } from "./desk";
import { ask, codeFor, leave, readInvite, whereAt, whyNot } from "./join";
import { Shared } from "./shared";
import { type Guest, type Inn, openInn, personaOf } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const settled = () => new Promise((done) => setTimeout(done));

/** The host's side, with one of their stories opened "from here on". */
async function openLate(more: Partial<NewTable> = {}) {
  const inn = await openInn([], async (own) => {
    const past = own.message({ from: { persona: own.saved!.playing }, name: "Sam", text: "Only between us." });
    await own.save([past], (now) => ({ ...now, newest: past.id }));
    return { from: past.id, opened: past.id, so_far: "Sam came in from the rain.", ...more };
  });
  const host = new Story(inn.store as unknown as Data, inn.own.id);
  await host.open();
  return { ...inn, host };
}
type Late = Awaited<ReturnType<typeof openLate>>;

const comeIn = (inn: Inn, name: string, since: Since = "from here on") => inn.join(name, since);

async function settle(inn: Late, guests: Guest[] = []) {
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

/** Sam says how old they are. */
async function stateAge(inn: Inn) {
  const id = inn.own.saved!.playing;
  const item = await inn.data.get<Piece>(id);
  if (item?.state !== "open") throw new Error();
  await inn.data.save({ ...item, content: { ...item.content, age: 35 } });
}

/** Keys that the host never saw, under the host's id. */
async function somebody(inn: Inn) {
  const { me, secrets } = await together.newPlayer();
  return { me: await together.Me.from({ ...me, player: inn.shared.host }, secrets, inn.vault) };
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
/** All that reached somebody's browser, and what it could open. */
const given = (inn: Inn, { name, shared }: Guest) => {
  const kinds = ["story", "cast", "message", "ledger", "closing"] as const;
  const locked = inn.server.given.filter(({ account }) => account === name).map(({ what }) => what);
  return JSON.stringify([locked, kinds.map((kind) => shared.all(kind)), shared.list]);
};

test("both see the same code, and the host sees who asks", async () => {
  const inn = await openLate();
  const { book, invite } = await inn.knock("Tom");
  const code = await codeFor(book.now);
  expect(invite.says).toMatchObject({ name: "The inn at the ford", explicit: false, services: [{ name: "Attic", local: true }] });
  expect(await inn.desk.knocks()).toMatchObject([{ name: "Tom", code, label: "for Tom" }]);
  expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  expect(await whereAt(inn.server.as("Tom"), book)).toBe("waiting");
});

test("opening a story shares nothing of what was there before", async () => {
  const inn = await openLate();
  const tom = await comeIn(inn, "Tom");
  await write(inn.host, "Come in, Tom.");
  await settle(inn, [tom]);
  const story = await screen(tom);
  expect(texts(story)).toEqual(["Come in, Tom."]);
  expect(tom.store.story?.story).toMatchObject({ so_far: "Sam came in from the rain." });
  expect(given(inn, tom)).not.toContain("Only between us.");
  expect(inn.server.sent.map(({ what }) => JSON.stringify(what)).join()).not.toContain("Only between us.");
  await write(story, "Thank you.");
  await settle(inn, [tom]);
  expect(texts(inn.host).slice(-3)).toEqual(["Only between us.", "Come in, Tom.", "Thank you."]);
});

test("fewer characters answer to begin with, and the host can change it", async () => {
  const more = async (own: Story) => {
    await own.save([], (now) => ({ ...now, turns: { ...now.turns, most: 5 } }));
    return {};
  };
  const inn = await openInn([], more);
  await inn.own.open();
  expect(inn.own.saved!.turns.most).toBe(2);
  await inn.own.save([], (now) => ({ ...now, turns: { ...now.turns, most: 4 } }));
  await inn.join("Tom");
  await inn.own.open();
  expect(inn.own.saved!.turns.most).toBe(4);
});

test("a link works once, and not after the host has stopped it", async () => {
  const inn = await openLate();
  const tom = await inn.knock("Tom");
  const { invite } = tom;
  const una = inn.server.as("Una");
  await expect(readInvite(una, invite.link)).rejects.toMatchObject({ code: "not_found" });
  const { link, id } = await inn.desk.invite("for Una", await inn.says());
  const seen = await readInvite(una, link);
  await inn.desk.stopLink(id);
  await expect(ask(pretendData().data, una, tom.vault, seen, "Una", personaOf("Una"))).rejects.toMatchObject({ code: "not_found" });
});

test("an ask by a stopped link is not shown, also if the server lets it through", async () => {
  const inn = await openLate();
  await inn.knock("Tom");
  const { id } = inn.book.now.links[0]!;
  const kept = [...inn.record.asks];
  await inn.desk.stopLink(id);
  inn.record.asks = kept;
  expect(await inn.desk.knocks()).toEqual([]);
});

test("an invite that somebody else made for the same link is refused", async () => {
  const inn = await openLate();
  const { link } = await inn.desk.invite("for Tom", await inn.says());
  // Whoever runs the server puts another one there, made as well as they can.
  const mallory = await somebody(inn);
  const forged = await together.sealInvite(mallory.me, { story: inn.story, until: Date.now() + 1e9, about: await inn.says() });
  inn.record.links[0]!.blob = toBase64(forged.blob);
  await expect(readInvite(inn.server.as("Tom"), link)).rejects.toThrow(VaultError);
});

test("an ask whose keys were swapped shows another code or nothing", async () => {
  const inn = await openLate();
  const toms = await codeFor((await inn.knock("Tom")).book.now);
  const unas = await codeFor((await inn.knock("Una")).book.now);
  // The server puts Una's ask in Tom's place.
  const [first, second] = inn.record.asks;
  first!.blob = second!.blob;
  expect((await inn.desk.knocks()).map(({ code }) => code)).toEqual([unas]);
  expect(unas).not.toBe(toms);
});

test("nobody comes in under an id that somebody has had", async () => {
  const inn = await openLate();
  const tom = await comeIn(inn, "Tom");
  await inn.desk.takeOut(tom.player);
  await inn.knock("Una");
  const [asked] = inn.record.asks;
  const [una] = await inn.desk.knocks();
  await expect(inn.desk.letIn({ ...una!, member: { ...una!.member, player: tom.player } }, "from here on", () => inn.store.sendWaiting())).rejects.toMatchObject({ code: "conflict" });
  inn.record.asks = [{ ...asked!, player: tom.player }];
  expect(await inn.desk.knocks()).toEqual([]);
});

test("a key that the host did not hand over is refused", async () => {
  const inn = await openLate();
  const at = await inn.knock("Tom");
  const [who] = await inn.desk.knocks();
  await inn.desk.letIn(who!, "from here on", () => inn.store.sendWaiting());
  const seat = inn.record.seats.find(({ account }) => account === "Tom")!;
  const mallory = await somebody(inn);
  const known = { ...together.newStoryKey(), vault: inn.record.vault };
  const blob = await together.handOver(mallory.me, inn.story, known, inn.record.players.number, who!.member);
  seat.handed = [{ ...seat.handed[0]!, blob: toBase64(blob) }];
  await expect(inn.sitDown("Tom", at)).rejects.toThrow(VaultError);
});

test("somebody who comes later gets nothing from before", async () => {
  const inn = await openLate();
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
  expect(una.store.cast.map(({ cast }) => cast.name)).toEqual(expect.arrayContaining(["Sam", "Tom", "Una"]));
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
  const inn = await openLate();
  const tom = await comeIn(inn, "Tom");
  await write(inn.host, "Once upon a time.");
  await settle(inn, [tom]);
  const una = await comeIn(inn, "Una", "from the beginning");
  await settle(inn, [tom, una]);
  expect(texts(await screen(una))).toEqual(["Once upon a time."]);
});

test("somebody who was taken out reads nothing new, and what they wrote stays readable", async () => {
  const inn = await openLate();
  const tom = await comeIn(inn, "Tom");
  const una = await comeIn(inn, "Una");
  await settle(inn, [tom, una]);
  await write(await screen(tom), "I am leaving soon.");
  await settle(inn, [tom, una]);
  const had = [...tom.shared.seat.story_keys];
  await inn.desk.takeOut(tom.player);
  await write(inn.host, "At last.");
  await settle(inn, [una]);
  await expect(tom.shared.pull()).rejects.toMatchObject({ code: "not_found" });
  // Also with the server's help, none of the keys that Tom had opens it.
  const last = [...inn.record.records.values()].filter(({ kind }) => kind === "message").at(-1)!;
  expect(had.map(({ vault }) => vault)).not.toContain(await vaultOf(fromBase64(last.blob!)));
  expect(texts(await screen(una)).slice(-2)).toEqual(["I am leaving soon.", "At last."]);
  // A device of Una's that was never there before.
  const again = await inn.sitDown("Una", una);
  expect(texts(await screen(again)).slice(-2)).toEqual(["I am leaving soon.", "At last."]);
  expect(again.store.troubles).toEqual([]);
  const tomsPlace = inn.host.saved!.cast.find(({ piece }) => inn.host.pieces.get(piece)?.name === "Tom");
  expect(tomsPlace).toMatchObject({ place: "away" });
  // The host is not asked for Tom's yes any more.
  expect(inn.host.saved!.readers).toHaveLength(1);
});

test("what somebody writes with an old key after they left does not count", async () => {
  const inn = await openLate();
  const tom = await comeIn(inn, "Tom");
  const una = await comeIn(inn, "Una");
  await settle(inn, [tom, una]);
  const { me, seat, list } = tom.shared;
  const key = await together.openStory(seat.story_keys.at(-1)!, tom.vault);
  await inn.desk.takeOut(tom.player);
  await settle(inn, [una]);
  const own = await together.ownId(me);
  const link = await together.firstLink(seat.story, key.id);
  const words = new TextEncoder().encode(JSON.stringify({ text: "I never left.", out_of_character: null, picture: null }));
  const blob = toBase64(await together.sealRecord(key, me, seat.story, "message", { own, version: 1, link, number: list.number }, words));
  const seq = ++inn.record.seq;
  // The server helps.
  inn.record.records.set(own.id, {
    id: own.id, kind: "message", author: tom.player, only: null, version: 1, seq, place: 1, blob,
    removed: false, hash: "", vault: key.id, forHost: null, hostSeq: 0,
  });
  await settle(inn, [una]);
  expect(texts(inn.host)).not.toContain("I never left.");
  expect(texts(await screen(una))).not.toContain("I never left.");
});

test("an old or a second list of players is refused", async () => {
  const inn = await openLate();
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
  const { list, seat, me } = inn.shared;
  const key = await together.openStory(seat.story_keys.at(-1)!, inn.vault);
  const other = await together.sealPlayers(key, me, seat.story, { ...list, players: list.players.slice(0, 2) });
  inn.record.players = { number: list.number, blob: toBase64(other.blob) };
  await expect(tom.shared.refresh()).rejects.toThrow(VaultError);
});

test("a player leaves, the others wait for the host, and then go on", async () => {
  const inn = await openLate();
  const tom = await comeIn(inn, "Tom");
  const una = await comeIn(inn, "Una");
  await settle(inn, [tom, una]);
  const unas = await screen(una);
  await write(await screen(tom), "I take my words along.");
  await settle(inn, [tom, una]);
  await leave(tom.server, tom.book, true);
  await una.shared.refresh();
  expect(una.shared.state).toBe("waits_for_host");
  // It goes out as soon as the host's browser has made the new key.
  const written = write(unas, "Where is Tom?");
  await inn.desk.mend();
  await written;
  await settle(inn, [una]);
  expect(texts(inn.host).slice(-2)).toEqual(["", "Where is Tom?"]);
  expect(texts(unas)).toEqual(["Where is Tom?"]);
  // The host has signed that it was taken away, so nothing is missing.
  expect(una.store.troubles).toEqual([]);
  expect(tom.book.now.state).toBe("out");
});

test("sexual content needs everybody to be 18 or older, and to say yes", async () => {
  const inn = await openLate({ explicit: true });
  const at = await inn.knock("Tom", 17);
  const elsewhere = { ...at.invite, opened: { ...at.invite.opened, story: crypto.randomUUID() } };
  expect(await whyNot(at.own.data, elsewhere, personaOf("Tom", 17))).toBe("not old enough");
  expect(await whyNot(at.own.data, elsewhere, personaOf("Tom", null))).toBe("not old enough");
  expect(await whyNot(at.own.data, at.invite, personaOf("Tom"))).toBe("in it already");
  // His browser asks all the same.
  const [who] = await inn.desk.knocks();
  await expect(inn.desk.letIn({ ...who!, agreed: { ...who!.agreed, explicit: false } }, "from here on", () => inn.store.sendWaiting())).rejects.toThrow(ApiError);
  await inn.desk.letIn(who!, "from here on", () => inn.store.sendWaiting());
  await expect(inn.sitDown("Tom", at)).rejects.toMatchObject({ problem: "underage" });
  const tom = await Shared.open(at.server, at.book.now, at.vault, at.book.remember);
  await tom.write([
    { kind: "persona", seed: "persona", only: tom.player, content: { name: "Tom", summary: "", age: 17, picture: null, accent: null, sections: [] } },
    { kind: "message", seed: "hello", content: { text: "Hello.", out_of_character: null, picture: null } },
  ]);
  await settle(inn);
  expect(inn.book.now.people).toMatchObject([{ name: "Tom", persona: null }]);
  expect(texts(inn.host)).not.toContain("Hello.");
});

test("a story with others becomes sexual only once everybody has said yes", async () => {
  const inn = await openLate();
  const tom = await comeIn(inn, "Tom");
  await settle(inn, [tom]);
  await expect(inn.store.stateExplicit(true)).rejects.toMatchObject({ code: "forbidden" });
  expect(await inn.store.withoutAge()).toEqual(["Sam"]);
  await stateAge(inn);
  await inn.store.stateExplicit(true);
  await settle(inn, [tom]);
  expect(inn.book.now).toMatchObject({ explicit: false, wants_explicit: true });
  expect(tom.store.story).toMatchObject({ story: { explicit: false }, wants_explicit: true });
  await tom.store.agree((now) => ({ ...now, explicit: true }));
  await settle(inn, [tom]);
  expect(tom.store.story).toMatchObject({ story: { explicit: true } });
});

test("a lost answer to an ask is found out later", async () => {
  const inn = await openLate();
  const { link } = await inn.desk.invite("for Tom", await inn.says());
  const real = inn.server.as("Tom");
  const server = { ...real, ask: async (what: Parameters<typeof real.ask>[0]) => (await real.ask(what), Promise.reject(new ApiError("offline"))) };
  const own = pretendData();
  await expect(ask(own.data, server, inn.vault, await readInvite(server, link), "Tom", personaOf("Tom"))).rejects.toMatchObject({ code: "offline" });
  const [kept] = await own.data.list<PlayerBook>("together");
  expect(kept).toMatchObject({ content: { state: "asking" } });
  const [who] = await inn.desk.knocks();
  expect(await together.codeOf(link, inn.story, inn.shared.seat.host, who!.member, "Tom")).toBe(who!.code);
});

test("the host's keys are in the host's own records, and the story ends", async () => {
  const inn = await openLate();
  const tom = await comeIn(inn, "Tom");
  await inn.desk.end();
  await tom.shared.refresh();
  expect(tom.shared.state).toBe("ended");
  await expect(write(inn.host, "Still here.")).resolves.toBeUndefined();
  await settle(inn, [tom]);
  expect(given(inn, tom)).not.toContain("Still here.");
  const item = await inn.data.get<HostBook>(inn.book.id);
  expect(item).toMatchObject({ collection: "together", content: { story_keys: expect.arrayContaining([expect.anything()]) } });
});

test("whoever asks can take it back, and nobody else can do it for them", async () => {
  const inn = await openLate();
  const { book, server } = await inn.knock("Tom");
  const who = { story: inn.story, player: book.now.me.player };
  await expect(inn.server.as("Una").refuse(who)).rejects.toMatchObject({ code: "not_found" });
  expect(await inn.desk.knocks()).toHaveLength(1);
  await server.refuse(who);
  expect(await inn.desk.knocks()).toEqual([]);
  expect(await whereAt(server, book)).toBe("gone");
});

test("a link by which somebody waits is told from one that nobody has used", async () => {
  const inn = await openInn();
  const { link: open } = await inn.desk.invite("for later", await inn.says());
  const una = await inn.knock("Una");
  const tom = await inn.knock("Tom");
  const links = () => Object.fromEntries(inn.book.now.links.map(({ label, state }) => [label, state]));
  const [, unas, toms] = inn.book.now.links.map(({ id }) => id);
  expect(await inn.desk.usedLinks()).toEqual(new Set([unas, toms]));
  expect(new Set(Object.values(links()))).toEqual(new Set(["open"]));

  // Whether the host says no or somebody takes it back, that link leads nowhere now.
  const knocks = await inn.desk.knocks();
  await inn.desk.refuse(knocks.find(({ name }) => name === "Una")!);
  await tom.server.refuse({ story: inn.story, player: knocks.find(({ name }) => name === "Tom")!.member.player });
  expect(await inn.desk.usedLinks()).toEqual(new Set());
  expect(links()).toEqual({ "for later": "open", "for Una": "used", "for Tom": "used" });
  await expect(readInvite(una.server, open)).resolves.toBeDefined();
});
