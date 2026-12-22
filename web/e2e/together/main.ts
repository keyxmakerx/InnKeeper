// Gives the browser test a shared story with the real keys, records and server.
// Built only for that test and never part of the app.
import { here, join, lock, prepare, signIn, start } from "../../src/app/account/account.svelte";
import { copyExample, examples } from "../../src/app/characters/examples";
import { newPersona } from "../../src/app/characters/personas";
import { recordsOf } from "../../src/app/characters/records";
import { beginFrom, draftsOf } from "../../src/app/chat/begin";
import { Story } from "../../src/app/chat/story.svelte";
import { Data } from "../../src/app/data";
import { togetherApi } from "../../src/app/together/api";
import { Bookmark, type HostBook, type PlayerBook } from "../../src/app/together/book";
import { Desk, openTable, type Since } from "../../src/app/together/desk";
import { HostStore } from "../../src/app/together/host";
import { ask, codeFor, leave, readInvite, whereAt } from "../../src/app/together/join";
import { PlayerStore } from "../../src/app/together/player";
import { reportable, reportThese } from "../../src/app/together/report";
import { Shared } from "../../src/app/together/shared";
import { HostTable, PlayerTable } from "../../src/app/together/table.svelte";
import type { Piece } from "../../src/protocol/Piece";
import type { SavedMessage } from "../../src/protocol/SavedMessage";
import type { Scene } from "../../src/protocol/Scene";

const inside = () => {
  const { place } = here;
  if (place.at !== "open") throw new Error(`Not open but ${place.at}`);
  return place;
};
const personaOf = (name: string): Piece => ({ ...newPersona(name, `${name} wears a hat.`), age: 30 });

/** A small picture with a comment in it, as a camera leaves one. */
async function paint(name: string): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(40, 60);
  const paper = canvas.getContext("2d")!;
  paper.fillRect(0, 0, 40, 60);
  const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg" })).arrayBuffer());
  const note = new TextEncoder().encode(`Taken by ${name}`);
  return new Uint8Array([...jpeg.subarray(0, 2), 0xff, 0xfe, 0, note.length + 2, ...note, ...jpeg.subarray(2)]);
}

let data: Data;
let book: Bookmark<HostBook> | Bookmark<PlayerBook>;
let table: HostTable | PlayerTable;
let desk: Desk;
let host: HostStore | undefined;
let story: Story;

async function sitDown(): Promise<void> {
  const { vault } = inside();
  const server = togetherApi(vault);
  const shared = await Shared.open(server, book.now, vault, book.remember);
  if (book.now.role === "host") {
    const own = book as Bookmark<HostBook>;
    desk = new Desk(server, vault, own, shared);
    const plays = () => (table as HostTable).plays;
    host = new HostStore({ data, book: own, shared, describe: () => ({ name: "Attic", local: true }), plays });
    table = new HostTable(shared, server, host, desk, own);
    story = new Story(host as unknown as Data, own.now.chat);
  } else {
    const own = book as Bookmark<PlayerBook>;
    const store = new PlayerStore(data, own, shared);
    await shared.pull();
    await store.bring();
    table = new PlayerTable(shared, server, store, own);
    story = new Story(store as unknown as Data, store.id);
  }
  void table.follow();
}

const harness = {
  lock,
  signIn,
  start,
  async signUp(invite: string, email: string, password: string): Promise<void> {
    await join(invite, email, await prepare(email, { password }), true);
  },
  async open(): Promise<void> {
    const { account, vault } = inside();
    data = await Data.open({ user: account.user, vault });
    data.start();
  },
  /** Opens one of one's own stories to others. */
  async openInn(name: string): Promise<void> {
    const records = recordsOf(await copyExample(examples[0]!, []));
    const cast = new Map(records.filter(({ collection }) => collection === "character").map(({ id, content }) => [id, content as Piece]));
    const scene = records.at(-1)!.content as Scene;
    const persona = personaOf(name);
    const made = beginFrom(scene, persona, scene.openings[0], cast);
    await data.saveAll([...records, { id: persona.id, collection: "persona", parent: null, content: persona }, ...draftsOf(made)]);
    const { vault } = inside();
    const { id, newest } = made.roleplay;
    book = await openTable(data, togetherApi(vault), vault, { chat: id, from: newest, opened: newest, so_far: "Snow.", explicit: false, called: "Robin" });
    await sitDown();
    await story.open();
  },
  invite: async (label: string) => (await desk.invite(label, { name: "The inn", host: "Robin", services: [], explicit: false })).link,
  knocks: async () => (await desk.knocks()).map(({ name, code }) => ({ name, code })),
  async letIn(name: string, since: Since): Promise<void> {
    await desk.letIn((await desk.knocks()).find((one) => one.name === name)!, since, async () => {});
    await host!.meet();
  },
  takeOut: (name: string) => desk.takeOut((book as Bookmark<HostBook>).now.people.find((one) => one.name === name)!.player),

  /** Asks to join, and says the code. */
  async ask(link: string, name: string): Promise<string> {
    const { vault } = inside();
    const server = togetherApi(vault);
    const persona = personaOf(name);
    const draft = { id: persona.id, collection: "persona", parent: null } as const;
    await data.save({ ...draft, content: persona });
    const picture = await data.savePicture(persona.id, await paint(name));
    await data.save({ ...draft, content: { ...persona, picture } });
    book = await ask(data, server, vault, await readInvite(server, link), name, { ...persona, picture });
    return codeFor(book.now);
  },
  whereAt: () => whereAt(togetherApi(inside().vault), book as Bookmark<PlayerBook>),
  sitDown,
  /** On another device, or after a reload. */
  async comeBack(): Promise<void> {
    await data.sync();
    const [item] = await data.list<HostBook | PlayerBook>("together");
    if (item?.state !== "open") throw new Error("No shared story");
    book = new Bookmark(data, item.id, item.content) as typeof book;
    await sitDown();
    await (host?.meet() ?? (table as PlayerTable).store.sync());
  },
  leave: (erase: boolean) => leave(togetherApi(inside().vault), book as Bookmark<PlayerBook>, erase),

  async say(text: string): Promise<void> {
    await story.open();
    const message = story.message({ from: { persona: story.saved!.playing }, name: story.persona!.name, text });
    await story.save([message], (now) => ({ ...now, newest: message.id }));
  },
  async texts(): Promise<string[]> {
    await story.open();
    return story.branch.map(({ name, text }: SavedMessage) => `${name}: ${text}`);
  },
  /** Tells a picture as the host's story, and gets it to the others. */
  async sayPicture(text: string): Promise<void> {
    const message = story.message({ from: "narrator", name: "", text });
    const picture = await data.savePicture(book.now.role === "host" ? book.now.chat : "", await paint("Robin"));
    await story.save([{ ...message, picture: { picture, description: "" } }], (now) => ({ ...now, newest: message.id }));
    await host!.meet();
  },
  /** Hands all that the others wrote to whoever runs the server, and says what it was. */
  async report(): Promise<string[]> {
    const { shared } = table as unknown as { shared: Shared };
    await shared.pull();
    const all = reportable(shared);
    await reportThese(shared, crypto.randomUUID(), new Set(all.map(({ id }) => id)));
    return all.map(({ text, picture }) => `${text}${picture ? " (picture)" : ""}`);
  },
  /** The size of each portrait of the others, and whether anything of the camera is left. */
  async portraits(): Promise<Record<string, string>> {
    const { store } = table as unknown as { store: Data };
    const found: Record<string, string> = {};
    await story.open();
    for (const { piece } of story.saved!.cast) {
      const item = await store.get<Piece>(piece);
      if (item?.state !== "open" || !item.content.picture) continue;
      const bytes = await store.loadPicture(item.content.picture);
      const { width, height } = await createImageBitmap(new Blob([bytes]));
      const isBare = !new TextDecoder().decode(bytes).includes("Taken by");
      found[item.content.name] = `${width} x ${height}${isBare ? "" : " with a note"}`;
    }
    return found;
  },
  typing: () => table.typing(),
  wish: () => (table as PlayerTable).wish("talk"),
  look: () => ({
    people: table.people.map(({ name, here: isHere, writing }) => ({ name, here: isHere, writing })),
    waiting: table.waiting,
    alone: table.alone,
    plays: table.role === "host" && table.plays,
    behind: host?.behind,
    troubles: table.role === "player" ? table.troubles : [],
  }),
  stop: () => table.close(),
};
export type Harness = typeof harness;

declare global {
  interface Window {
    table: Harness;
  }
}

window.table = harness;
