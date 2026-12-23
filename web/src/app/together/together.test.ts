import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { initSync } from "../../wasm/inn_wasm";
import { Story } from "../chat/story.svelte";
import { ApiError, type Data } from "../data";
import { type Guest, type Inn, openInn, reads } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const storyOf = async (store: unknown, id: string) => {
  const story = new Story(store as Data, id);
  await story.open();
  expect(story.state).toBe("open");
  return story;
};

/** The host's story and those of everybody else, with nobody away. */
async function sit(names = ["Tom", "Una"]) {
  const table = await openInn();
  const guests: Guest[] = [];
  for (const name of names) guests.push(await table.join(name));
  const host = await storyOf(table.store, table.own.id);
  const settle = async () => {
    for (let round = 0; round < 3; round++) {
      await table.shared.pull();
      await table.store.meet();
      for (const guest of guests) await guest.shared.pull();
    }
    await vi.waitFor(() => expect(host.state).toBe("open"));
    await new Promise((done) => setTimeout(done));
  };
  await settle();
  const stories = await Promise.all(guests.map(({ store }) => storyOf(store, store.id)));
  const say = (story: Story, text: string, more: Partial<SavedMessage> = {}) =>
    story.save([story.message({ from: { persona: story.saved!.playing }, name: story.persona!.name, text, ...more })], (now) => now);
  /** As the playing screen does: the message and the new end of the story at once. */
  const write = async (story: Story, text: string, more: Partial<SavedMessage> = {}) => {
    const message = story.message({ from: { persona: story.saved!.playing }, name: story.persona!.name, text, ...more });
    await story.save([message], (now) => ({ ...now, newest: message.id }));
    return message;
  };
  return { ...table, table, host, guests: guests as [Guest, Guest], stories: stories as [Story, Story], settle, say, write };
}

const lines = (story: Story) => story.branch.map(({ name, from, text }) => `${name || (from as string)}: ${text}`);
/** All that reached somebody's browser, locked and opened. */
const everythingGivenTo = ({ server }: Pick<Inn, "server">, { name, shared }: Guest) => {
  const kinds = ["story", "cast", "message", "ledger", "persona", "yes", "wish"] as const;
  const locked = server.given.filter(({ account }) => account === name).map(({ what }) => what);
  return JSON.stringify([locked, kinds.map((kind) => shared.all(kind)), shared.list]);
};

test("what anybody writes, everybody reads in one order", async () => {
  const { host, stories, settle, write } = await sit();
  const [tom, una] = stories;
  await write(host, "Good evening.");
  await settle();
  await write(tom, "Evening. Is there soup?");
  await settle();
  await write(una, "I had the last of it.");
  await settle();
  const said = lines(host).slice(-3);
  expect(said).toEqual(["Sam: Good evening.", "Tom: Evening. Is there soup?", "Una: I had the last of it."]);
  expect(lines(tom).slice(-3)).toEqual(said);
  expect(lines(una)).toEqual(lines(tom));
  expect(tom.whole).toBe(true);
});

test("two who write at once both appear, in one order for everybody", async () => {
  const { host, stories, settle, write } = await sit();
  const [tom, una] = stories;
  await Promise.all([write(tom, "Me first!"), write(una, "No, me!"), write(host, "Quiet, both.")]);
  await settle();
  expect(lines(host).slice(-3).toSorted()).toEqual(["Sam: Quiet, both.", "Tom: Me first!", "Una: No, me!"]);
  expect(lines(tom)).toEqual(lines(una));
  expect(lines(tom)).toEqual(lines(host));
  await write(una, "Fine.");
  await settle();
  expect(lines(host).at(-1)).toBe("Una: Fine.");
  expect(lines(tom)).toEqual(lines(host));
});

test("a reply that was written while somebody else wrote comes after theirs", async () => {
  const { host, stories, settle, write, who } = await sit();
  await write(host, "Marta?");
  await settle();
  const reply = host.message({ from: who.Marta, name: "Marta Quill", text: "Yes?" });
  await write(stories[0], "Marta is busy.");
  await settle();
  await host.save([reply], (now) => ({ ...now, newest: reply.id }));
  await settle();
  const said = ["Sam: Marta?", "Tom: Marta is busy.", "Marta Quill: Yes?"];
  expect(lines(host).slice(-3)).toEqual(said);
  expect(lines(stories[1]).slice(-3)).toEqual(said);
});

test("nobody else ever gets what is the host's", async () => {
  const table = await sit();
  const { host, settle, write, who, store } = table;
  const { pieces } = host;
  await write(host, "Good evening.");
  const reply = host.message({
    from: who.Marta, name: "Marta Quill", text: "Come in.",
    ledger: { read: 0, changes: [
      { whose: who.Marta.character, line: "feeling", now: "guilty about the cellar key", secret: true, by_hand: false },
      { whose: who.Marta.character, line: "doing", now: "wiping the counter", secret: false, by_hand: false },
    ] },
  });
  await host.save([reply], (now) => ({ ...now, newest: reply.id }));
  await settle();
  const secrets = [...pieces.values()].flatMap(({ sections }) => sections.filter(({ reader }) => reader !== "everyone").map(({ text }) => text));
  expect(secrets.length).toBeGreaterThan(0);
  const guests = table.book.now.people.map(({ persona }) => persona!.id);
  const own = [host.id, reply.id, ...[...pieces.keys()].filter((id) => !guests.includes(id)), ...(host.saved!.readers.map((one) => Object.values(one)[0]!))];
  for (const guest of table.guests) {
    const given = everythingGivenTo(table, guest);
    expect(given).toContain("Come in.");
    for (const secret of [...secrets, ...own, "cellar key"]) expect(given).not.toContain(JSON.stringify(secret.slice(0, 50)).slice(1, -1));
  }
  expect(store.behind).toBeUndefined();
});

test("another version of a reply replaces the first one for everybody", async () => {
  const { host, stories, settle, write, who } = await sit();
  await write(host, "Marta?");
  const first = host.message({ from: who.Marta, name: "Marta Quill", text: "What now?" });
  await host.save([first], (now) => ({ ...now, newest: first.id }));
  await settle();
  const second = host.message({ from: who.Marta, name: "Marta Quill", text: "Yes, dear?" }, first.after);
  await host.save([second], (now) => ({ ...now, newest: second.id }));
  await settle();
  expect(lines(stories[0]).slice(-2)).toEqual(["Sam: Marta?", "Marta Quill: Yes, dear?"]);
  await host.goTo(first.id);
  await settle();
  expect(lines(stories[0]).slice(-2)).toEqual(["Sam: Marta?", "Marta Quill: What now?"]);
  expect(host.versions(first)).toHaveLength(2);
});

test("going back takes what others wrote off everybody's screen, and it does not return", async () => {
  const { host, stories, settle, write } = await sit();
  const start = await write(host, "Good evening.");
  await settle();
  await write(stories[0], "I set fire to the inn.");
  await settle();
  await host.rewind(start.id);
  await settle();
  expect(lines(host).at(-1)).toBe("Sam: Good evening.");
  expect(lines(stories[1]).at(-1)).toBe("Sam: Good evening.");
  await write(stories[1], "Nothing happened.");
  await settle();
  expect(lines(host).slice(-2)).toEqual(["Sam: Good evening.", "Una: Nothing happened."]);
  expect(lines(stories[0])).toEqual(lines(host));
});

test("words can be changed and taken away by whoever wrote them", async () => {
  const { host, stories, settle, write } = await sit();
  const [tom, una] = stories;
  await write(tom, "Good mourning.");
  await settle();
  const [mine] = tom.branch.slice(-1);
  await tom.edit(mine!.id, "Good morning.");
  await settle();
  expect(lines(host).at(-1)).toBe("Tom: Good morning.");
  expect(lines(una).at(-1)).toBe("Tom: Good morning.");
  // Nobody else, not even the host.
  expect(await una.edit(mine!.id, "Good riddance.")).toBe(false);
  expect(await host.edit(host.branch.at(-1)!.id, "Good riddance.")).toBe(false);
  await tom.delete(tom.branch.at(-1)!);
  await settle();
  expect(host.branch.at(-1)).toMatchObject({ text: "", hidden: true });
  expect(lines(una).join()).not.toContain("morning");
});

test("the host can take away what somebody else wrote", async () => {
  const { host, stories, settle, write } = await sit();
  await write(stories[0], "Something nobody should read.");
  await settle();
  expect(await host.delete(host.branch.at(-1)!)).toBe(true);
  await settle();
  expect(lines(stories[1]).join()).not.toContain("nobody should read");
  expect(lines(stories[0]).join()).not.toContain("nobody should read");
});

test("no AI service reads the story before everybody has said yes", async () => {
  const { host, guests, settle, store, book } = await sit();
  const other = { own: crypto.randomUUID() };
  const agreed = host.saved!.readers;
  await host.allow({ service: other });
  await settle();
  expect(host.saved!.readers).toEqual(agreed);
  expect(await store.unanswered()).toMatchObject([{ service: other, missing: ["Tom", "Una"] }]);
  const [tom, una] = guests;
  const asked = tom.store.story!.wanted[0]!;
  const yes = (guest: Guest) => guest.store.agree((now) => ({ ...now, services: [...now.services, asked] }));
  await yes(tom);
  await settle();
  expect(host.saved!.readers).toEqual(agreed);
  expect((await store.unanswered())[0]!.missing).toEqual(["Una"]);
  await yes(una);
  await settle();
  expect(host.saved!.readers).toEqual([...agreed, other]);
  expect(book.now.wanted).toEqual([]);
  // Somebody takes their yes back.
  await una.store.agree((now) => ({ ...now, services: now.services.filter(({ id }) => id !== asked.id) }));
  await settle();
  expect(host.saved!.readers).toEqual(agreed);
});

test("a service that something else wrote into the record is not used either", async () => {
  const { host, data, store } = await sit();
  const item = await data.get<object>(host.id);
  if (item?.state !== "open") throw new Error();
  const other = { own: crypto.randomUUID() };
  await data.save({ id: host.id, collection: "chat", content: { ...item.content, readers: [other] } });
  const read = await store.get<{ readers: unknown[] }>(host.id);
  expect(read).toMatchObject({ content: { readers: [] } });
});

test("the others stand by, and the host cannot play or drop them", async () => {
  const { host, store, settle } = await sit();
  const others = host.saved!.personas.filter(({ id }) => id !== host.saved!.playing).map(({ id }) => id);
  expect(others).toHaveLength(2);
  for (const id of others) expect(host.saved!.cast).toContainEqual(expect.objectContaining({ piece: id, muted: true, place: "stage" }));
  expect(host.pieces.get(others[0]!)?.name).toBe("Tom");
  await host.save([], (now) => ({ ...now, cast: now.cast.filter(({ piece }) => piece !== others[0]) })).catch(() => undefined);
  await settle();
  expect(host.saved!.personas).toHaveLength(3);
  expect(host.saved!.cast).toContainEqual(expect.objectContaining({ piece: others[0], muted: true, place: "stage" }));
  const before = host.saved!.playing;
  await host.save([], (now) => ({ ...now, playing: others[0]! })).catch(() => undefined);
  await settle();
  expect(host.saved!.playing).toBe(before);
  await expect(store.save({ id: others[0]!, collection: "persona", parent: null, content: {} })).rejects.toThrow(ApiError);
});

test("a player's browser refuses every change that is the host's", async () => {
  const { stories, write } = await sit();
  const [tom] = stories;
  await expect(tom.save([], (now) => ({ ...now, name: "My inn now" }))).rejects.toThrow(ApiError);
  await expect(write(tom, "I am the innkeeper.", { from: "narrator" })).rejects.toThrow(ApiError);
  expect(tom.saved!.readers).toEqual([]);
});

test("a message is only words, whatever else its browser sends", async () => {
  const { guests, host, settle } = await sit();
  const [tom] = guests;
  const before = host.branch.length;
  await tom.shared.write([{ kind: "message", seed: "x", content: { text: "Hello", out_of_character: null, picture: null, going: null, from: "narrator" } }]);
  await tom.shared.write([{ kind: "message", seed: "y", content: { text: "Fine", out_of_character: null, picture: null, going: null } }]);
  await settle();
  expect(host.branch).toHaveLength(before + 1);
  expect(lines(host).at(-1)).toBe("Tom: Fine");
});

test("the server cannot leave a message out unnoticed", async () => {
  const { guests, stories, server, settle, write, record } = await sit();
  const [tom, una] = guests;
  let hidden = "";
  server.hide = (account, one) => (account === "Una" && one.id === hidden ? undefined : one);
  const place = record.seq;
  hidden = "pending";
  const hide = server.hide;
  server.hide = (account, one) => {
    if (hidden === "pending" && one.kind === "message" && one.seq > place) hidden = one.id;
    return hide(account, one);
  };
  await write(stories[0], "The first.");
  await settle();
  await write(stories[0], "The second.");
  await settle();
  expect(lines(stories[1]).join()).not.toContain("The first.");
  expect(una.store.troubles).toMatchObject([{ what: "gap" }]);
  expect(tom.store.troubles).toEqual([]);
});

test("a message that cannot be read says whose it is and stops nobody", async () => {
  const { guests, stories, host, record, settle, write } = await sit();
  await write(stories[0], "Unlucky.");
  const last = [...record.records.values()].findLast(({ kind }) => kind === "message")!;
  record.records.set(last.id, { ...last, blob: `${last.blob!.slice(0, -8)}AAAAAAA=` });
  await settle();
  expect(guests[1].store.troubles).toMatchObject([{ what: "unreadable", name: "Tom" }]);
  await write(stories[1], "Anyway.");
  await write(stories[1], "As I was saying.");
  await settle();
  expect(lines(host).slice(-2)).toEqual(["Una: Anyway.", "Una: As I was saying."]);
  expect(lines(stories[1])).toEqual(expect.arrayContaining(["Una: Anyway.", "Una: As I was saying."]));
});

test("what the host asks the narrator stays with the host", async () => {
  const { host, stories, guests, settle, write } = await sit();
  const aside = { reader: { only: "narrator" as const }, standing: false };
  await write(host, "Who is the thief?", { out_of_character: aside });
  await write(host, "It is Osric.", { from: "outside", name: "", out_of_character: aside, model: host.saved!.voice.model });
  await settle();
  await write(stories[0], "Who is the thief?", { out_of_character: aside });
  await settle();
  await write(host, "Nobody knows.", { from: "outside", name: "", out_of_character: aside });
  await settle();
  expect(lines(stories[1]).slice(-2)).toEqual(["Tom: Who is the thief?", "outside: Nobody knows."]);
  expect(lines(stories[1]).join()).not.toContain("Osric");
  expect(guests[1].shared.messages().every(({ content }) => content !== "kept_back")).toBe(true);
  expect(lines(host).slice(-4).map((one) => one.split(": ")[1])).toEqual(["Who is the thief?", "It is Osric.", "Who is the thief?", "Nobody knows."]);
});

test("everybody goes on writing while the host is away", async () => {
  const { host, stories, server, settle, store, write } = await sit();
  server.offline.add("host");
  await write(host, "I will be right back.");
  await store.meet();
  expect(store.behind).toBe("offline");
  // Not even a second look takes it for sent.
  await store.meet();
  expect(store.behind).toBe("offline");
  await write(stories[0], "Is Sam gone?");
  await stories[1].open();
  server.offline.delete("host");
  await settle();
  expect(lines(host).slice(-2)).toEqual(["Tom: Is Sam gone?", "Sam: I will be right back."]);
  expect(lines(stories[1])).toEqual(lines(host));
});

test("a new device of a player reads the same", async () => {
  const { host, stories, settle, write, sitDown, guests } = await sit();
  await write(stories[0], "Evening.");
  await write(host, "Evening, Tom.");
  await settle();
  const again = await sitDown("Tom", guests[0]);
  const chat = await again.store.get<{ newest: string }>(again.store.id);
  if (chat?.state !== "open") throw new Error();
  expect(await reads(again.store as never, { id: again.store.id, newest: chat.content.newest })).toEqual(lines(host));
});
