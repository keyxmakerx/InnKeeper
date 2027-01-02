import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { newPiece } from "../../engine";
import { firstMap } from "../../engine/map";
import type { MapPerson } from "../../ui/map";
import type { LedgerChange } from "../../protocol/LedgerChange";
import type { MapPlace } from "../../protocol/MapPlace";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { initSync } from "../../wasm/inn_wasm";
import { emptyBook } from "../characters/records";
import { Story } from "../chat/story.svelte";
import type { Data } from "../data";
import { MapPage } from "../map/page.svelte";
import { Shared } from "./shared";
import { type Guest, type Inn, openInn } from "./testing";
import { hostsMap, PlayersMap, withPlayers } from "./walk.svelte";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const bytes = (text: string) => new TextEncoder().encode(text.padEnd(200, "."));
const text = (picture: Uint8Array) => new TextDecoder().decode(picture).replace(/\.+$/, "");
const place = (name: string, more: Partial<Piece> = {}): Piece => ({ ...newPiece({ built_in: "place" }, []), name, ...more });

/** What a player's map and records hold of places. */
async function held(guest: Guest) {
  await guest.shared.pull();
  const { maps, places } = await asGuest(guest);
  const lore = (await guest.store.list("lorebook"))[0];
  const pieces = lore ? await guest.store.list<Piece>("lore", lore.id) : [];
  const names = pieces.flatMap((one) => (one.state === "open" ? [one.content.name] : []));
  return { places, maps, pieces: names.sort() };
}

/** They write this in their own browser. */
async function says({ store }: Guest, text: string) {
  const its = new Story(store as unknown as Data, store.id);
  await its.open();
  const message = its.message({ from: { persona: its.saved!.playing }, name: "", text });
  await its.save([message], (now) => ({ ...now, newest: message.id }));
  its.close();
}

/** The inn with places around it, and Tom at the table. Quill mine and all that is
 * called Quill is for the host alone. */
async function openMapped() {
  const inn = await openInn();
  const tom = await inn.join("Tom");
  const meet = async () => {
    await inn.shared.pull();
    await inn.store.meet();
    await tom.shared.pull();
  };
  await meet();
  const book = { ...emptyBook(), name: "Quill's places" };
  const picture = await inn.data.savePicture("", bytes("The toll house in the snow"));
  const lantern = place("Toll House", { summary: "Warm and loud.", picture });
  const pass = place("High Cairn");
  const mine = place("Quill Mine", { summary: "Quill sleeps here.", spoiler: true });
  await inn.data.saveAll([
    { id: book.id, collection: "lorebook", content: book },
    ...[lantern, pass, mine].map((one) => ({ id: one.id, collection: "lore" as const, parent: book.id, content: one })),
  ]);
  const first = firstMap(inn.own.id);
  const marker = { id: crypto.randomUUID(), sign: "danger", own: null, colour: "", note: "Quill", at: [5, 5], floor: "00000000-0000-0000-0000-000000000000", belongs: null };
  const spots = [{ place: `piece:${mine.id}`, at: [900, 900], floor: marker.floor }];
  await inn.data.save({ id: first, collection: "map", parent: inn.own.id, content: { id: first, name: "Highlands", distance: "far", markers: [marker], spots } });

  const marta = inn.own.saved!.cast.find(({ piece }) => inn.own.nameOf({ character: piece }) === "Marta Quill")!.piece;
  const toms = inn.book.now.people[0]!.persona!.id;
  const everybody = [inn.own.saved!.playing, toms, marta];
  /** One message by the narrator, and then all browsers have the newest. */
  const tell = async (text: string, at = "", present = everybody, changes: LedgerChange[] = []) => {
    const message: SavedMessage = {
      ...inn.own.message({ from: "narrator", name: "", text }),
      present: { known: present },
      stamp: at ? { stamp: { time: "Evening", place: at }, by_hand: false } : null,
      ledger: { read: 0, changes },
    };
    await inn.own.save([message], (now) => ({ ...now, newest: message.id }));
    await meet();
  };
  const settle = async (change: (now: SavedRoleplay) => SavedRoleplay) => {
    await inn.own.save([], change);
    await meet();
  };
  // Only these places. The example's own inn would be known from the first message.
  await settle((now) => ({ ...now, books: [book.id], stamps: "shown", map: { ...now.map, on: true, seed: 5 }, ledger: { ...now.ledger, runs: "on_request" } }));
  return { inn, tom, tell, meet, settle, marta, toms, lantern, pass, mine };
}

/** The map as it is on somebody's screen. */
async function look(data: Data, story: string, others: ConstructorParameters<typeof MapPage>[3]) {
  const page = new MapPage(data, story, undefined, others);
  await page.open();
  // Ids that the walks need arrive in a moment.
  void page.crowd;
  await new Promise((done) => setTimeout(done, 40));
  const places = page.ground.spots.map(({ place, at }) => `${page.nameOf(place)} ${at.join(",")}`).sort();
  const people = page.crowd.people.map(({ name, heading, revealed, somewhere }: MapPerson) => ({
    name,
    ...(heading && { done: heading.done, path: heading.path?.length }),
    ...(revealed && { revealed }),
    ...(somewhere && { somewhere }),
  }));
  const at = page.crowd.people.map(({ place }) => place && page.nameOf(place as MapPlace));
  const maps = page.maps.atlas.maps.length;
  const seen = { page, maps, places, at, people: people.sort((a, b) => a.name.localeCompare(b.name)) };
  page.close();
  return seen;
}
const asHost = async ({ data, own, book, shared }: Inn) => {
  const others = await hostsMap(book, shared.me);
  return look(withPlayers(data, book), own.id, () => others);
};
const asGuest = async ({ store }: Guest) => {
  const others = new PlayersMap(store);
  const seen = await look(store as unknown as Data, store.id, () => others);
  others.close();
  return seen;
};
/** What a player has of the maps. */
const sent = ({ shared }: Guest) => {
  const all = shared.all("story").map(({ content }) => content as object | null);
  return JSON.stringify(all.filter((one) => one && !("story" in one)));
};
/** Of those whom Tom's persona has met. */
const met = ({ people }: { people: { name: string }[] }) => people.filter(({ name }) => ["Marta Quill", "Sam", "Tom"].includes(name));

test("a player's map shows the places that somebody has heard of, where the host has them", async () => {
  const { inn, tom, tell, meet, lantern, mine } = await openMapped();
  expect((await asGuest(tom)).places).toEqual([]);
  expect(sent(tom)).not.toContain("Toll House");

  await tell("It snows.", "Toll House");
  const seen = await asGuest(tom);
  expect(seen.places).toHaveLength(1);
  const { places } = await asHost(inn);
  expect(places).toContain(seen.places[0]);
  // The host sees more, which is no secret and which nobody has spoken of.
  expect(places.join()).toContain("High Cairn");
  expect(sent(tom)).not.toMatch(/Quill|Cairn/);
  for (const own of [inn.own.id, lantern.id, lantern.picture!, mine.id, firstMap(inn.own.id)]) expect(sent(tom)).not.toContain(own);
  expect(seen.page.maps.canChange).toBe(false);

  const lore = (await tom.store.list<Piece>("lorebook"))[0]!;
  const [shown] = await tom.store.list<Piece>("lore", lore.id);
  const content = shown!.state === "open" ? shown!.content : undefined;
  expect(content).toMatchObject({ name: "Toll House", summary: "Warm and loud." });
  expect(text(await tom.store.loadPicture(content!.picture!))).toBe("The toll house in the snow");

  // Nothing is sent again as long as nothing has changed.
  const before = inn.record.seq;
  await meet();
  expect(inn.record.seq).toBe(before);
});

test("a place that the story goes back from is gone from a player's map too", async () => {
  const { inn, tom, tell, settle } = await openMapped();
  await tell("It snows.", "Toll House");
  const { newest } = inn.own.saved!;
  await tell("They climb.", "High Cairn");
  expect((await asGuest(tom)).places).toHaveLength(2);
  await settle((now) => ({ ...now, newest }));
  expect((await asGuest(tom)).places).toHaveLength(1);
  expect(sent(tom)).not.toContain("Cairn");
  await tell("They climb after all.", "High Cairn");
  expect((await asGuest(tom)).places).toHaveLength(2);

  await settle((now) => ({ ...now, map: { ...now.map, on: false } }));
  expect(sent(tom)).not.toMatch(/Toll House|Highlands/);
  expect((await asGuest(tom)).page.maps.settings).toBeUndefined();
});

test("all see somebody walk the same way, also after a player's words", async () => {
  const { inn, tom, tell, marta } = await openMapped();
  const heading = (secret: boolean): LedgerChange => ({ whose: marta, line: "heading", now: "High Cairn", secret, by_hand: false });
  await tell("They speak of the High Cairn.", "Toll House");
  await tell("Marta sets out.", "", undefined, [heading(false)]);
  const away = [inn.own.saved!.playing, inn.book.now.people[0]!.persona!.id];
  await tell("Rain.", "", away);
  const walking = await asHost(inn);
  expect(walking.people.find(({ name }) => name === "Marta Quill")?.done).toBeGreaterThan(0);
  expect(met(walking)).toHaveLength(3);
  expect((await asGuest(tom)).people).toEqual(met(walking));
  for (let at = 0; at < 12; at++) await tell("Rain.", "", away);
  expect((await asGuest(tom)).people).toEqual(met(await asHost(inn)));
});

test("they set out with a player's words, and each browser counts from there", async () => {
  const { inn, tom, tell, meet, settle, marta } = await openMapped();
  await tell("They speak of the High Cairn.", "Toll House");
  const its = new Story(tom.store as unknown as Data, tom.store.id);
  await its.open();
  const words = its.message({ from: { persona: its.saved!.playing }, name: "Tom", text: "Go on, Marta." });
  await its.save([words], (now) => ({ ...now, newest: words.id }));
  its.close();
  await meet();
  const own = inn.own.branch.at(-1)!;
  expect(own.text).toBe("Go on, Marta.");
  const away = [inn.own.saved!.playing, inn.book.now.people[0]!.persona!.id];
  // The Ledger notes what follows from a message with that message.
  const heads = (secret: boolean) =>
    inn.own.save([{ ...own, ledger: { read: 0, changes: [{ whose: marta, line: "heading", now: "High Cairn", secret, by_hand: false }] } }], (now) => now);
  await heads(false);
  await tell("Rain.", "", away);
  const walk = async (seen: Promise<{ people: { name: string }[] }>) => (await seen).people.find(({ name }) => name === "Marta Quill");
  expect(await walk(asGuest(tom))).toEqual(await walk(asHost(inn)));
  expect(await walk(asGuest(tom))).toHaveProperty("done");

  await heads(true);
  await settle((now) => ({ ...now, map: { ...now.map, everyone: true } }));
  const walks = tom.store.told!.find(({ to }) => to)!;
  expect(tom.shared.get(walks.to!.since)?.author).toBe(tom.player);
  expect(await walk(asGuest(tom))).toHaveProperty("done");
});

test("who is where goes along only while the host shows everyone", async () => {
  const { inn, tom, tell, settle, marta } = await openMapped();
  await tell("They speak of the High Cairn.", "Toll House");
  const secret: LedgerChange = { whose: marta, line: "heading", now: "High Cairn", secret: true, by_hand: false };
  await tell("Marta bows.", "", undefined, [secret]);
  const away = [inn.own.saved!.playing, inn.book.now.people[0]!.persona!.id];
  await tell("Rain.", "", away);
  const show = (everyone: boolean) => settle((now) => ({ ...now, map: { ...now.map, everyone } }));
  const records = () => tom.shared.all("story").filter(({ content }) => content !== null && typeof content === "object" && "where" in content);
  const walks = async () => (await asGuest(tom)).people.find(({ name }) => name === "Marta Quill")?.done !== undefined;
  expect(records()).toEqual([]);
  expect(sent(tom)).not.toContain("heading");
  expect(await walks()).toBe(false);

  await show(true);
  expect(records()).toHaveLength(1);
  expect(await walks()).toBe(true);
  expect(tom.store.told).toBeDefined();
  await show(false);
  expect(records()).toEqual([]);
  expect(await walks()).toBe(false);
  // The server has nothing of it any more either.
  const gone = tom.shared.all("story").filter(({ state }) => state === "removed");
  expect(gone).toHaveLength(1);
  await show(true);
  expect(await walks()).toBe(true);
});

test("somebody who comes in later gets no place from before, and the others keep theirs", async () => {
  const { inn, tom, tell, meet, settle, mine, marta } = await openMapped();
  const picture = await inn.data.savePicture("", bytes("The mine by night"));
  const inside = { id: crypto.randomUUID(), title: "Inside", text: "The crown lies here.", reader: "everyone" as const, locked: false, place: null };
  const item = (await inn.data.get<Piece>(mine.id))!;
  await inn.data.save({ id: mine.id, collection: "lore", parent: item.parent, content: { ...mine, picture, sections: [inside] } });
  await tell("They find the Quill Mine.", "Quill Mine");
  await tell("They go on.", "Toll House");
  await settle((now) => ({ ...now, map: { ...now.map, everyone: true } }));
  const before = await asGuest(tom);
  expect(before.places).toHaveLength(2);

  const una = await inn.join("Una", "from here on");
  await meet();
  await una.shared.pull();
  const everything = () => JSON.stringify([...una.shared.all("story"), ...una.shared.all("ledger")].map(({ content }) => content));
  expect(everything()).toContain('"maps"');
  expect(everything()).not.toMatch(/Quill Mine|Toll House|crown/);
  expect((await asGuest(una)).places).toEqual([]);
  expect((await asGuest(tom)).places).toEqual(before.places);
  expect((await asGuest(tom)).people.map(({ name }) => name)).toContain("Marta Quill");
  const lore = async () => (await tom.store.list<Piece>("lore", (await tom.store.list("lorebook"))[0]!.id)).flatMap((one) => (one.state === "open" ? [one.content] : []));
  const shown = (await lore()).find(({ name }) => name === "Quill Mine")!;
  expect(shown.sections[0]?.text).toBe("The crown lies here.");
  expect(text(await tom.store.loadPicture(shown.picture!))).toBe("The mine by night");

  // What is told from now on, both have, and what Tom alone had is still right.
  await tell("They speak of the High Cairn.", "Toll House", [inn.own.saved!.playing, marta, ...inn.book.now.people.map(({ persona }) => persona!.id)]);
  await una.shared.pull();
  expect((await asGuest(una)).places).toHaveLength(2);
  expect(everything()).not.toMatch(/Quill Mine|crown/);
  expect((await asGuest(tom)).places).toHaveLength(3);
  await inn.data.save({ id: mine.id, collection: "lore", parent: item.parent, content: { ...mine, sections: [] } });
  await meet();
  expect(JSON.stringify(await lore())).not.toContain("crown");
  const { seq } = inn.record;
  await meet();
  expect(inn.record.seq).toBe(seq);

  await settle((now) => ({ ...now, map: { ...now.map, on: false } }));
  expect(await tom.store.list("lorebook")).toEqual([]);
  expect(JSON.stringify(tom.shared.all("ledger"))).not.toContain("Quill Mine");
});

test("each player's map is made from what their persona was told", async () => {
  const { inn, tom, tell, meet, mine, marta } = await openMapped();
  const inside = { id: crypto.randomUUID(), title: "Inside", text: "The crown lies here.", reader: "everyone" as const, locked: false, place: null };
  const item = (await inn.data.get<Piece>(mine.id))!;
  await inn.data.save({ id: mine.id, collection: "lore", parent: item.parent, content: { ...mine, sections: [inside] } });
  const una = await inn.join("Una", "from here on");
  await meet();
  const host = inn.own.saved!.playing;
  const [toms, unas] = ["Tom", "Una"].map((name) => inn.book.now.people.find((one) => one.name === name)!.persona!.id);
  const all = [host, marta, toms!, unas!];
  await tell("They come in.", "Toll House", all);
  const before = await held(una);
  await tell("Dark in here.", "Quill Mine", [host, toms!]);
  await tell("Tom is back.", "Toll House", [host, toms!]);
  await says(una, "Is there a Quill Mine?");
  await meet();
  expect(sent(una)).toContain("Quill Mine");
  expect(await held(una)).toEqual(before);
  expect((await asGuest(tom)).places).toHaveLength(2);

  await tell("Marta speaks of the Quill Mine.", "Toll House", all);
  const after = await held(una);
  expect(after.places).toHaveLength(2);
  expect(after.pieces).toEqual(["Quill Mine", "Toll House"]);
});

test("a room of a house that has no name for the players waits for those who were there", async () => {
  const { inn, tom, tell, meet, mine, pass, marta } = await openMapped();
  const plan = { id: crypto.randomUUID(), name: "Quill's plan", inside: `piece:${mine.id}` };
  const spots = [{ place: `piece:${pass.id}`, at: [900, 900], floor: "00000000-0000-0000-0000-000000000000" }];
  await inn.data.save({ id: plan.id, collection: "map", parent: inn.own.id, content: { ...plan, spots } });
  const una = await inn.join("Una", "from here on");
  await meet();
  const host = inn.own.saved!.playing;
  const [toms, unas] = ["Tom", "Una"].map((name) => inn.book.now.people.find((one) => one.name === name)!.persona!.id);
  const all = [host, marta, toms!, unas!];
  await tell("They come in.", "Toll House", all);
  const before = await held(una);
  await tell("Dark in here.", "High Cairn", [host, toms!]);
  await tell("Tom is back.", "Toll House", [host, toms!]);
  expect(await held(una)).toEqual(before);
  expect(sent(una)).toContain("High Cairn");
  expect(sent(una)).not.toContain("Quill");
  expect(await held(tom)).toMatchObject({ maps: 2, pieces: ["High Cairn", "Toll House"] });

  await tell("They all go there.", "High Cairn", all);
  expect(await held(una)).toMatchObject({ maps: 2, pieces: ["High Cairn", "Toll House"] });
});

test("whoever comes in later sees the time, the place and themselves with the first message", async () => {
  const { inn, tom, tell, marta, meet } = await openMapped();
  await tell("They find the Quill Mine.", "Quill Mine");
  await tell("They go on.", "Toll House");
  await tell("The fire is lit.");
  const una = await inn.join("Una", "from here on");
  await meet();
  const unas = inn.book.now.people.find(({ name }) => name === "Una")!.persona!.id;
  const here = [inn.own.saved!.playing, marta, unas];
  await tell("The stove ticks.", "", here);
  const story = new Story(una.store as unknown as Data, una.store.id);
  const look = async () => {
    await una.shared.pull();
    await story.open();
    return story.stamp;
  };
  expect(await look()).toEqual({ time: "Evening", place: "Toll House" });
  const seen = await asGuest(una);
  expect(seen.places.map((one) => one.replace(/ [^ ]+$/, ""))).toEqual(["Toll House"]);
  expect(seen.people.map(({ name }) => name)).toEqual(["Marta Quill", "Sam", "Una"]);
  expect(seen.at).toEqual(["Toll House", "Toll House", "Toll House"]);
  const everything = JSON.stringify([...una.shared.all("story"), ...una.shared.all("ledger"), ...una.shared.messages()].map(({ content }) => content));
  expect(everything).not.toMatch(/Quill Mine|High Cairn|The fire is lit/);

  // It is said once. If the host puts the place right, it is right for her as well.
  await tell("A log falls.", "", here);
  const stamped = () => una.shared.messages().filter(({ content }) => (content as { notes?: { stamp?: object } } | null)?.notes?.stamp).length;
  await una.shared.pull();
  expect(stamped()).toBe(1);
  const on = inn.own.branch.find(({ text }) => text === "They go on.")!;
  const right = { stamp: { time: "Night", place: "High Cairn" }, by_hand: true };
  await inn.own.save([{ ...on, stamp: right }], (now) => now);
  await meet();
  expect(await look()).toEqual(right.stamp);
  // In the host's own records nothing was added.
  expect(inn.own.branch.find(({ text }) => text === "The stove ticks.")!.stamp).toBeNull();
  expect((await asGuest(tom)).places.length).toBeGreaterThan(1);
  story.close();
});

test("whenever somebody came in, they hold the places that their own messages name", async () => {
  const { inn, tom, tell, meet, settle, mine, marta } = await openMapped();
  const { parent } = (await inn.data.get<Piece>(mine.id))!;
  const caves = ["Alder", "Birch", "Cedar"].map((name) =>
    place(`${name} Cave`, { spoiler: true, sections: [{ id: crypto.randomUUID(), title: "Inside", text: `Gold of ${name}`, reader: "everyone", locked: false, place: null, shows: null }] }),
  );
  await inn.data.saveAll(caves.map((one) => ({ id: one.id, collection: "lore" as const, parent, content: one })));
  await settle((now) => ({ ...now, map: { ...now.map, everyone: true } }));
  const here = () => [inn.own.saved!.playing, marta, ...inn.book.now.people.map(({ persona }) => persona!.id)];
  const guests: Guest[] = [tom];
  const namedIn = (content: unknown, what: string) => ["Alder", "Birch", "Cedar"].filter((name) => JSON.stringify(content).includes(what.replace("*", name)));
  const look = async () => {
    for (const guest of guests) {
      await guest.shared.pull();
      const open = ({ state, content }: { state: string; content?: unknown }) => (state === "open" ? [content] : []);
      const held = (["story", "cast", "notes", "ledger"] as const).flatMap((kind) => guest.shared.all(kind)).flatMap(open);
      const read = namedIn(guest.shared.messages().flatMap(open), "* Cave");
      expect(namedIn(held, "* Cave"), guest.name).toEqual(read);
      expect(namedIn(held, "Gold of *"), guest.name).toEqual(read);
    }
  };
  await tell("They find the Alder Cave.", "Alder Cave", here());
  await look();
  for (const [name, cave] of [["Una", "Birch"], ["Vic", "Cedar"]] as const) {
    guests.push(await inn.join(name, "from here on"));
    await meet();
    await look();
    await tell(`They find the ${cave} Cave.`, `${cave} Cave`, here());
    await look();
  }
  guests.push(await inn.join("Wim"));
  await meet();
  await look();
}, 20_000);

test("the others get a place as it is in this story, and never the original", async () => {
  const { inn, tom, tell, meet, lantern, pass } = await openMapped();
  const change = async (id: string, now: Partial<Piece>) => {
    await inn.own.changeHere(id, (piece) => ({ ...piece, ...now }));
    await meet();
  };
  await tell("It snows.", "Toll House");
  await tell("Snow lies on High Cairn.");
  expect(sent(tom)).toContain("Warm and loud.");

  await change(lantern.id, { name: "Ferry House", summary: "Empty since the flood." });
  await tell("The door bangs.", "Ferry House");
  expect(sent(tom)).toContain("Empty since the flood.");
  expect(sent(tom)).not.toContain("Warm and loud.");
  expect((await asGuest(tom)).places.join()).toContain("Ferry House");
  // The original belongs to other stories.
  await inn.data.save({ id: lantern.id, collection: "lore", parent: inn.own.books.at(-1)!.book.id, content: { ...lantern, summary: "Quill hides here." } });
  await meet();
  expect(sent(tom)).not.toContain("Quill");

  // Hidden only here. They have heard its name, and that is all they get.
  await change(pass.id, { summary: "A door under the stones." });
  expect(sent(tom)).toContain("under the stones");
  await change(pass.id, { spoiler: true });
  expect(sent(tom)).not.toContain("under the stones");

  // Nothing is sent again as long as nothing has changed.
  const before = inn.record.seq;
  await meet();
  expect(inn.record.seq).toBe(before);
});

test("what an AI wrote about a place from something private waits until the host has read it", async () => {
  const { inn, tom, tell, meet, lantern } = await openMapped();
  await tell("It snows.", "Toll House");
  await inn.own.changeHere(lantern.id, (piece) => ({ ...piece, summary: "Built on a grave.", drafted_from_private: true }));
  await meet();
  expect(inn.store.behind).toBe("private");
  expect(sent(tom)).not.toContain("grave");
  const [waits] = await inn.store.unread();
  expect(waits).toMatchObject({ collection: "lore", story: inn.own.id, content: { id: lantern.id } });
});

test("a place that turned out to be another is one place for the others, and nothing says so", async () => {
  const { inn, tom, tell, meet, lantern, pass } = await openMapped();
  await tell("It snows.", "Toll House");
  await tell("They look up.", "High Cairn");
  const { id: message, revision } = inn.own.branch.at(-1)!;
  const joined: OwnPiece = { id: crypto.randomUUID(), piece: pass.id, what: "lore", book: inn.own.books.at(-1)!.book.id, now: { same_as: lantern.id }, own_picture: false, from: message, turn: 0, change: crypto.randomUUID(), written: Date.now(), by: "ai", state: "holds", gone: [], did: "joined", because: [{ message, revision }], original: null };
  await inn.own.writeOwn([joined]);
  await meet();
  expect(inn.store.behind).toBeUndefined();
  expect(sent(tom)).not.toContain(await inn.shared.idOf(`place/${pass.id}`));
  expect(sent(tom)).not.toMatch(/former|same_as/);
  const lore = (await tom.store.list<Piece>("lorebook"))[0]!;
  expect(await tom.store.list<Piece>("lore", lore.id)).toHaveLength(1);
});

test("what comes in from somebody else and what the page of the map saves do not undo each other", async () => {
  const { inn, tom, meet } = await openMapped();
  const map = new Story(withPlayers(inn.data, inn.book), inn.own.id);
  await map.open();
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const write = async (text: string) => {
    const story = new Story(tom.store as unknown as Data, tom.store.id);
    await story.open();
    const message = story.message({ from: { persona: story.saved!.playing }, name: "Tom", text });
    await story.save([message], (now) => ({ ...now, newest: message.id }));
    story.close();
  };
  const now = async () => {
    const item = await inn.data.get<SavedRoleplay>(inn.own.id);
    if (item?.state !== "open") throw new Error("not open");
    const { newest, map } = item.content;
    const last = await inn.data.get<SavedMessage>(newest!);
    return [last?.state === "open" && last.content.text, map.seed];
  };

  // The map is changed while Tom's message is being taken in.
  const slow = inn.store as unknown as { takenAs: (shared: string) => Promise<string> };
  const takenAs = slow.takenAs.bind(inn.store);
  let saved: Promise<void> | undefined;
  slow.takenAs = async (shared) => {
    const id = await takenAs(shared);
    saved ??= map.save([], (now) => ({ ...now, map: { ...now.map, seed: 71 } }));
    await wait(30);
    return id;
  };
  await write("Tom comes in.");
  await meet();
  await saved;
  slow.takenAs = takenAs;
  expect(await now()).toEqual(["Tom comes in.", 71]);

  // Tom's message comes in while the change to the map is being saved.
  await write("Tom sits down.");
  const saveAll = inn.data.saveAll.bind(inn.data);
  let met: Promise<void> | undefined;
  inn.data.saveAll = async (drafts) => {
    if (!met) {
      met = meet();
      await wait(60);
    }
    return saveAll(drafts);
  };
  await map.save([], (now) => ({ ...now, map: { ...now.map, seed: 72 } }));
  await met;
  inn.data.saveAll = saveAll;
  expect(await now()).toEqual(["Tom sits down.", 72]);
  map.close();
});

test.each(["player", "left"] as const)("the words of somebody else are not the host's, whether they still play or not: %s", async (kind) => {
  const { inn, tom, tell, settle, meet, mine, toms } = await openMapped();
  const { parent } = (await inn.data.get<Piece>(mine.id))!;
  const sections = [{ id: crypto.randomUUID(), title: "Inside", text: "GOLDEN.", reader: "everyone" as const, locked: false, place: null, shows: null }];
  await inn.data.save({ id: mine.id, collection: "lore", parent: parent!, content: { ...mine, sections } });
  // Una played in this story when it was shared the last time.
  const una = { ...newPiece({ built_in: "person" }, []), name: "Una", age: 30 };
  await inn.data.save({ id: una.id, collection: "character", parent: null, content: una });
  await settle((now) => ({ ...now, personas: [...now.personas, { id: una.id, kind }] }));
  await tell("It snows.", "Toll House");
  const guess: SavedMessage = {
    ...inn.own.message({ from: { persona: una.id }, name: "Una", text: "I go on." }),
    present: { known: [inn.own.saved!.playing, una.id, toms] },
    stamp: { stamp: { time: "", place: "quill mine" }, by_hand: true },
  };
  await inn.own.save([guess], (now) => ({ ...now, newest: guess.id }));
  await meet();
  expect(sent(tom)).toContain("Toll House");
  expect(sent(tom)).not.toMatch(/GOLDEN|Quill Mine/);
});

// The ids in a story that is open to others are made from these. With other words, the
// host of one from before an update would write everything a second time. Never change one.
test("the words that the ids of a shared story are made from stay the same", async () => {
  const asked = vi.spyOn(Shared.prototype, "idOf");
  const { inn, tom, tell, meet, settle, marta } = await openMapped();
  await settle((now) => ({ ...now, map: { ...now.map, everyone: true } }));
  await tell("They come in.", "Toll House");
  const its = new Story(tom.store as unknown as Data, tom.store.id);
  await its.open();
  const words = its.message({ from: { persona: its.saved!.playing }, name: "Tom", text: "Is there tea?" });
  await its.save([words], (now) => ({ ...now, newest: words.id }));
  its.close();
  await meet();
  await inn.store.show({ own: crypto.randomUUID() });
  const feeling: LedgerChange = { whose: inn.book.now.people[0]!.persona!.id, line: "feeling", now: "calm", secret: true, by_hand: false };
  await tell("Marta nods.", "", [inn.own.saved!.playing, feeling.whose, marta], [feeling]);
  const seeds = asked.mock.calls.map(([seed]) => seed.replace(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g, "*").replace(/\d+/g, "#"));
  asked.mockRestore();
  expect([...new Set(seeds)].sort()).toEqual([
    ...["cast/*", "cast/*/*", "map/*/*", "map/seed", "maps/*", "message/*", "notes/*", "persona"],
    ...["picture/*", "picture/place/*/*/*", "place/*", "place/*/*", "secret/*/*"],
    ...['service/{"own":"*"}', "story/*", "where/*/#", "yes"],
  ]);
});
