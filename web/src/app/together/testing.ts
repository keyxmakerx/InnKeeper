import type { SavedMessage } from "../../protocol/SavedMessage";
import { newPersona } from "../characters/personas";
import { playInn, pretendData } from "../chat/testing";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { Data } from "../data";
import { toBase64 } from "../vault";
import { Bookmark, type HostBook, type PlayerBook } from "./book";
import { Desk, openTable } from "./desk";
import { HostStore } from "./host";
import { ask, readInvite } from "./join";
import type { Agreed, Member, Players, PlayerSecrets } from "./parts";
import { PlayerStore } from "./player";
import { pretendKeys as keys } from "./pretend/keys";
import { pretendRules as rules, useTemplate } from "./pretend/rules";
import { PretendServer } from "./pretend/server";
import { Shared } from "./shared";

/** Opens the inn story to Tom and Una, with a pretend server, keys and AI. */
export async function playTogether(answers: Parameters<typeof playInn>[0] = [], names = ["Tom", "Una"]) {
  const inn = await playInn(answers);
  const { data, model, playing } = inn;
  const chat = playing.story.saved!;
  useTemplate(chat);
  const server = new PretendServer();
  const story = crypto.randomUUID();
  const make = async () => ({ player: crypto.randomUUID(), ...(await keys.newPlayer()) });
  const host = await make();
  const others = await Promise.all(names.map(async (name) => ({ name, ...(await make()) })));
  const first = keys.newStoryKey();
  const me = await keys.usePlayer(host, host.secrets);
  const listOf = (number: number, who: { player: string; keys: Member["keys"] }[]): Omit<Players, "hash"> => ({
    story,
    host: host.player,
    number,
    players: who.map((one) => ({ id: one.player, keys: one.keys, vaults: [first.vault] })),
    vaults: [{ id: first.vault, start: START }],
  });
  const START = keys.newStart();
  const sealed = async (number: number, who: Parameters<typeof listOf>[1]) => ({
    number,
    blob: toBase64(await keys.sealPlayers(first, listOf(number, who), me)),
  });
  await server.as("host").start({ story, vault: first.vault, player: host.player, players: await sealed(1, [host]) });
  const record = server.stories.get(story)!;
  record.players = await sealed(2, [host, ...others]);
  for (const { name, player, keys: its } of others) {
    const blob = toBase64(await keys.hand([first], story, 2, { player, keys: its }, me));
    record.seats.push({ account: name, player, handed: [{ player, vault: first.vault, blob }] });
  }

  const seat = ({ player, keys: its, secrets }: { player: string; keys: Member["keys"]; secrets: PlayerSecrets }) => ({
    story, player, keys: its, secrets, host: { player: host.player, keys: host.keys }, list: null, story_keys: [],
  });
  const describe = (service: ServiceRef) => ({ name: "own" in service ? "Attic" : "House", local: true });
  const agreed: Agreed = { services: [await keys.ownId(story, host.keys, `service/${JSON.stringify(model.ref.service)}`)], explicit: false };

  const hostBook = await Bookmark.create<HostBook>(data, {
    ...seat(host), story_keys: [first], role: "host", chat: chat.id, from: null, so_far: "", explicit: false, wants_explicit: false,
    wanted: [], met: [], taken: 0, links: [],
    people: others.map(({ player, name, keys: its }) => ({ player, name, member: { player, keys: its }, vaults: [first.vault], agreed, persona: null, gone: false })),
  });
  const shared = await Shared.open(keys, server.as("host"), hostBook.now, hostBook.remember);
  const store = new HostStore({ data, book: hostBook, shared, rules, describe, plays: () => true });

  const join = async (name: string, own = pretendData()) => {
    const who = others.find((one) => one.name === name)!;
    const book = await Bookmark.create<PlayerBook>(own.data, {
      ...seat(who), role: "player", name: "The inn", state: "in", called: name, link: "",
      terms: { services: [], explicit: false }, agreed, persona: { ...newPersona(name, `${name} wears a hat.`), age: 30 },
    });
    const its = await Shared.open(keys, server.as(name), book.now, book.remember);
    const table = await PlayerStore.open(own.data, book, its, rules);
    await its.pull();
    await table.bring();
    return { name, book, shared: its, store: table, own, player: who.player };
  };
  const desk = new Desk(keys, server.as("host"), hostBook, shared);
  return { ...inn, desk, server, record, shared, store, book: hostBook, join, host, story, first, agreed, describe };
}

type Table = Awaited<ReturnType<typeof playTogether>>;
export type Guest = Awaited<ReturnType<Table["join"]>>;

/** What somebody's screen shows, as "name: words". */
export async function reads(store: { list: Data["list"] }, chat: { id: string; newest: string | null }): Promise<string[]> {
  const items = await store.list<SavedMessage>("message", chat.id);
  const all = new Map(items.flatMap((one) => (one.state === "open" ? [[one.id, one.content] as const] : [])));
  const lines: string[] = [];
  for (let at = all.get(chat.newest ?? ""); at; at = all.get(at.after ?? "")) {
    lines.unshift(`${at.name || (typeof at.from === "string" ? at.from : "?")}: ${at.text}`);
  }
  return lines;
}


/** A shared story without anything to play in it: only its records. */
export async function playPlain() {
  const server = new PretendServer();
  const nowhere = pretendData().data;
  const book = await openTable(nowhere, { keys, server: server.as("host") }, { chat: crypto.randomUUID(), from: null, so_far: "", explicit: false });
  const host = await Shared.open(keys, server.as("host"), book.now, book.remember);
  const desk = new Desk(keys, server.as("host"), book, host);
  const letIn = async (name: string, how: "all" | "now" = "now") => {
    const doors = { keys, server: server.as(name) };
    const { link } = await desk.invite(name, { name: "", services: [], explicit: false });
    const own = pretendData().data;
    const { book: its } = await ask(own, doors, await readInvite(doors, link), name, newPersona(name, ""), { services: [], explicit: false });
    const who = (await desk.knocks()).find((one) => one.name === name)!;
    await desk.letIn(who, how === "all" ? "from the beginning" : "from here on");
    return Shared.open(keys, doors.server, its.now, its.remember);
  };
  /** A new key, as when somebody has left. */
  const rekey = async () => {
    server.stories.get(host.seat.story)!.state = "waits_for_host";
    await desk.mend();
  };
  return { server, host, desk, letIn, rekey, record: server.stories.get(host.seat.story)! };
}
