import { webcrypto } from "node:crypto";
import { expect, vi } from "vitest";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { ServiceRef } from "../../protocol/ServiceRef";
import { newPersona } from "../characters/personas";
import { Story } from "../chat/story.svelte";
import { playInn, pretendData } from "../chat/testing";
import { ApiError, type Data } from "../data";
import { OpenVault } from "../vault/vault";
import type { Draw } from "./album";
import { Desk, type NewTable, openTable, type Since } from "./desk";
import { HostStore } from "./host";
import { ask, readInvite, whereAt } from "./join";
import type { Invitation } from "./parts";
import { PlayerStore } from "./player";
import { PretendServer } from "./pretend/server";
import { Shared } from "./shared";

/** Somebody's own vault, which only has to lock. */
async function anyVault(): Promise<OpenVault> {
  if (!crypto.subtle) Object.defineProperty(globalThis, "crypto", { value: webcrypto });
  const mac: HmacKeyGenParams = { name: "HMAC", hash: "SHA-256" };
  const browser = await crypto.subtle.generateKey(mac, false, ["sign"]);
  const session = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]);
  return new OpenVault(crypto.randomUUID(), { browser, session });
}

export const personaOf = (name: string, age: number | null = 30) => ({ ...newPersona(name, `${name} wears a hat.`), age });
/** Stands in for the browser, which draws pictures. */
export const asIs: Draw = async (picture) => picture;

/** Pictures of somebody's own, by their ids. */
function withPictures<T extends ReturnType<typeof pretendData>>({ store, data }: T, pictures = new Map<string, Uint8Array>()) {
  Object.assign(store, {
    loadPicture: async (id: string) => pictures.get(id) ?? Promise.reject(new ApiError("not_found")),
    savePicture: async (_record: string, bytes: Uint8Array) => {
      const id = crypto.randomUUID();
      pictures.set(id, bytes);
      return id;
    },
    removePicture: async (id: string) => void pictures.delete(id),
  });
  return { store, data, pictures };
}

const TITLE = "The inn at the ford";

/** The inn story, opened to others with a pretend server. */
export async function openInn(answers: Parameters<typeof playInn>[0] = [], before: (own: Story) => Promise<Partial<NewTable>> = async () => ({})) {
  const inn = await playInn(answers);
  const { data, playing } = inn;
  const { pictures } = withPictures(inn);
  const { story: own } = playing;
  const more = await before(own);
  const server = new PretendServer();
  const vault = await anyVault();
  const what: NewTable = { chat: own.id, from: null, opened: own.saved!.newest, so_far: "", explicit: false, called: "Robin", ...more };
  const book = await openTable(data, server.as("host"), vault, what);
  const shared = await Shared.open(server.as("host"), book.now, vault, book.remember);
  const desk = new Desk(server.as("host"), vault, book, shared);
  const describe = (service: ServiceRef) => ({ name: "own" in service ? "Attic" : "House", local: true });
  const store = new HostStore({ data, book, shared, describe, plays: () => true, draw: asIs });
  await store.meet();
  const says = async (): Promise<Invitation> => ({
    name: TITLE,
    host: "Robin",
    services: await Promise.all(own.saved!.readers.map((one) => store.show(one))),
    explicit: what.explicit,
  });
  const record = server.stories.get(book.now.story)!;

  /** Somebody opens a link and asks. */
  const knock = async (name: string, age: number | null = 30, portrait?: Uint8Array) => {
    const { link } = await desk.invite(`for ${name}`, await says());
    const mine = withPictures(pretendData());
    const persona = { ...personaOf(name, age), picture: portrait ? await mine.data.savePicture("", portrait) : null };
    const at = { own: mine, vault: await anyVault(), server: server.as(name) };
    const invite = await readInvite(at.server, link);
    return { ...at, invite, book: await ask(mine.data, at.server, at.vault, invite, name, persona) };
  };
  type Knocked = Omit<Awaited<ReturnType<typeof knock>>, "invite">;
  /** Opens the story on one of a player's devices. */
  const sitDown = async (name: string, at: Knocked) => {
    const its = await Shared.open(at.server, at.book.now, at.vault, at.book.remember);
    const table = new PlayerStore(at.own.data, at.book, its, asIs);
    await its.pull();
    await table.bring();
    return { ...at, name, shared: its, store: table, player: its.player };
  };
  const join = async (name: string, since: Since = "from the beginning", portrait?: Uint8Array) => {
    const at = await knock(name, 30, portrait);
    const who = (await desk.knocks()).find((one) => one.name === name)!;
    await desk.letIn(who, since, () => store.sendWaiting());
    await store.meet();
    if ((await whereAt(at.server, at.book)) !== "in") throw new Error(`${name} is not in`);
    return sitDown(name, at);
  };
  return { ...inn, items: inn.store.items, own, pictures, vault, server, book, shared, desk, store, record, says, knock, sitDown, join, story: book.now.story };
}

export type Inn = Awaited<ReturnType<typeof openInn>>;
export type Guest = Awaited<ReturnType<Inn["join"]>>;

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
  const vault = await anyVault();
  const what = { chat: crypto.randomUUID(), from: null, opened: null, so_far: "", explicit: false, called: "Robin" };
  const book = await openTable(pretendData().data, server.as("host"), vault, what);
  const host = await Shared.open(server.as("host"), book.now, vault, book.remember);
  const desk = new Desk(server.as("host"), vault, book, host);
  const letIn = async (name: string, since: Since = "from here on") => {
    const own = await anyVault();
    const { link } = await desk.invite(name, { name: "", host: "Robin", services: [], explicit: false });
    const its = await ask(pretendData().data, server.as(name), own, await readInvite(server.as(name), link), name, personaOf(name));
    const who = (await desk.knocks()).find((one) => one.name === name)!;
    await desk.letIn(who, since, async () => {});
    return Shared.open(server.as(name), its.now, own, its.remember);
  };
  const record = server.stories.get(host.seat.story)!;
  /** A new key, as when somebody has left. */
  const rekey = async () => {
    record.state = "waits_for_host";
    await desk.mend();
  };
  return { server, host, desk, letIn, rekey, record };
}

/** What leaves the host's browser, with Tom at the table. */
export async function sit(before?: Parameters<typeof openInn>[1]) {
  const inn = await openInn([], before);
  const tom = await inn.join("Tom");
  const host = new Story(inn.store as unknown as Data, inn.own.id);
  await host.open();
  const settle = async (guest: Guest = tom) => {
    for (let round = 0; round < 3; round++) {
      await inn.shared.pull();
      await inn.store.meet();
      await guest.shared.pull();
    }
    await vi.waitFor(() => expect(host.state).toBe("open"));
    await new Promise((done) => setTimeout(done));
  };
  await settle();
  const say = async (text: string, more: Partial<SavedMessage> = {}) => {
    const message = host.message({ from: { persona: host.saved!.playing }, name: host.persona!.name, text, ...more });
    await host.save([message], (now) => ({ ...now, newest: message.id }));
    await settle();
    return message;
  };
  const texts = async (guest: Guest = tom) => {
    const story = new Story(guest.store as unknown as Data, guest.store.id);
    await story.open();
    return story.branch.map(({ text }) => text);
  };
  const cast = (guest: Guest = tom) => guest.store.cast.map((one) => one.cast.name);
  /** All that Tom's browser could open. */
  const opened = (guest: Guest = tom) => JSON.stringify((["story", "cast", "message", "notes", "ledger"] as const).map((kind) => guest.shared.all(kind)));
  const sent = () => inn.server.sent.filter(({ account, call }) => account === "host" && call === "write").length;
  await say("Evening.");
  return { ...inn, inn, tom, host, settle, say, texts, cast, opened, sent };
}
