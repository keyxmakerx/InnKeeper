import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { Story } from "../chat/story.svelte";
import { ApiError, type Data } from "../data";
import { initSync } from "../../wasm/inn_wasm";
import { HostTable, PlayerTable, type Wish } from "./table.svelte";
import { type Guest, type Inn, openInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const open: { close(): void }[] = [];
afterEach(() => {
  for (const table of open.splice(0)) table.close();
});

function follow<T extends HostTable | PlayerTable>(table: T): T {
  open.push(table);
  void table.follow();
  return table;
}
const hostTable = ({ shared, server, store, desk, book }: Inn) => follow(new HostTable(shared, server.as("host"), store, desk, book));
const tableOf = ({ shared, server, store, book }: Guest) => follow(new PlayerTable(shared, server, store, book));

async function sit() {
  const inn = await openInn();
  const tom = await inn.join("Tom");
  const host = hostTable(inn);
  await vi.waitFor(() => expect(host.plays).toBe(true));
  const table = tableOf(tom);
  await vi.waitFor(() => expect(table.people).toHaveLength(1));
  return { inn, tom, host, table };
}

async function say(store: unknown, id: string, text: string) {
  const story = new Story(store as Data, id);
  await story.open();
  const message = story.message({ from: { persona: story.saved!.playing }, name: story.persona!.name, text });
  await story.save([message], (now) => ({ ...now, newest: message.id }));
}

test("everybody sees who is here and who writes, and it is quiet a while after", async () => {
  const { host, table } = await sit();
  await vi.waitFor(() => expect(host.people).toMatchObject([{ name: "Tom", here: true, writing: false, host: false }]));
  expect(table.people).toMatchObject([{ name: "Sam", host: true, here: true }]);
  expect(host.quiet).toBe(true);
  table.typing();
  await vi.waitFor(() => expect(host.people).toMatchObject([{ writing: true }]));
  expect(host.quiet).toBe(false);
  table.stopTyping();
  await vi.waitFor(() => expect(host.people).toMatchObject([{ writing: false }]));
  expect(host.quiet).toBe(false);
  host.goesOn(true);
  await vi.waitFor(() => expect(table.goesOn).toBe(true));
  host.goesOn(false);
  await vi.waitFor(() => expect(table.goesOn).toBe(false));
});

test("only one window of the host plays, and another can take over", async () => {
  const { inn, host } = await sit();
  const other = hostTable(inn);
  await vi.waitFor(() => expect(other.elsewhere).toBe(true));
  expect([host.plays, other.plays]).toEqual([true, false]);
  await other.playHere();
  await vi.waitFor(() => expect(host.elsewhere).toBe(true));
  expect([host.plays, other.plays]).toEqual([false, true]);
  // The next one takes the place of a window that closes.
  open.splice(open.indexOf(other), 1);
  other.stopFollowing();
  await vi.waitFor(() => expect(host.plays).toBe(true));
});

test("a wish is heard once, and not when it is about something older", async () => {
  const { inn, tom, host, table } = await sit();
  const heard: Wish[] = [];
  host.onwish((wish) => heard.push(wish));
  await table.wish("talk");
  await vi.waitFor(() => expect(heard).toEqual(["talk"]));
  await vi.waitFor(() => expect(tom.shared.all("wish").map(({ state }) => state)).toEqual(["removed"]));
  // The server keeps one back until the story has gone on.
  let isHeld = true;
  inn.server.hide = (account, one) => (isHeld && account === "host" && one.kind === "wish" ? undefined : one);
  await table.wish({ nudge: "Kiss her." });
  await say(tom.store, tom.store.id, "I leave.");
  await vi.waitFor(() => expect(inn.shared.messages().at(-1)?.author).toBe(tom.player));
  isHeld = false;
  const late = [...inn.record.records.values()].findLast(({ kind }) => kind === "wish")!;
  inn.record.records.set(late.id, { ...late, seq: ++inn.record.seq });
  inn.server.tell(inn.record);
  await vi.waitFor(() => expect(inn.shared.get(late.id)?.state).toBe("removed"));
  expect(heard).toEqual(["talk"]);
});

test("whoever is paused starts nothing, and nobody starts more than 60 rounds in an hour", async () => {
  const { tom, host, table } = await sit();
  const heard: Wish[] = [];
  host.onwish((wish) => heard.push(wish));
  host.pause(tom.player, true);
  await table.wish("talk");
  await vi.waitFor(() => expect(tom.shared.all("wish").map(({ state }) => state)).toEqual(["removed"]));
  expect(heard).toEqual([]);
  host.pause(tom.player, false);
  const rounds = Array.from({ length: 70 }, () => host.mayStart(tom.player));
  expect(rounds.filter(Boolean)).toHaveLength(60);
});

test("a player waits while the host is away, and the host's browser makes a new key when somebody leaves", async () => {
  const { inn, tom, host, table } = await sit();
  const una = await inn.join("Una");
  const third = tableOf(una);
  await vi.waitFor(() => expect(host.people).toHaveLength(2));
  const before = inn.record.vault;
  await tom.server.leave({ story: inn.story, erase: false });
  await vi.waitFor(() => expect(inn.record.vault).not.toBe(before));
  await vi.waitFor(() => expect(host.people.map(({ name }) => name)).toEqual(["Una"]));
  await vi.waitFor(() => expect(third.people.map(({ name }) => name)).toEqual(["Sam"]));
  expect(third.waiting).toBeUndefined();
  await vi.waitFor(() => expect(table.alone).toBe(true));
  host.stopFollowing();
  await vi.waitFor(() => expect(third.waiting).toBe("host away"));
});

test("everybody reads who has left while the lock is changed", async () => {
  const { inn, tom, host } = await sit();
  const third = tableOf(await inn.join("Una"));
  await vi.waitFor(() => expect(host.people).toHaveLength(2));
  await vi.waitFor(() => expect(third.people).toHaveLength(2));
  const mend = vi.spyOn(inn.desk, "mend").mockRejectedValue(new ApiError("offline"));
  await tom.server.leave({ story: inn.story, erase: false });
  for (const table of [host, third]) {
    await vi.waitFor(() => expect(table.waiting).toBe("new key"));
    expect(table.left).toEqual(["Tom"]);
  }
  mend.mockRestore();
});

test("the host goes on alone without a connection, and a held back list stops everybody", async () => {
  const { inn, host, table, tom } = await sit();
  const una = await inn.join("Una");
  await vi.waitFor(() => expect(table.people).toHaveLength(2));
  const old = structuredClone(inn.record.players);
  const next = await inn.join("Wren");
  await say(inn.store, inn.own.id, "Welcome, Wren.");
  await inn.store.meet();
  expect(next.store.troubles).toEqual([]);
  // Una's browser gets the new message, and the list from before Wren.
  inn.record.players = old;
  await una.shared.pull().catch(() => undefined);
  const late = tableOf(una);
  await vi.waitFor(() => expect(late.waiting).toBe("held back"));
  await expect(late.wish("talk")).rejects.toMatchObject({ code: "story_closed" });
  expect(tom.shared.isHeldBack).toBe(false);
  inn.server.offline.add("host");
  inn.server.tell(inn.record);
  await vi.waitFor(() => expect(host.alone).toBe(true));
  expect(host.plays).toBe(true);
});

test("a player can keep to themselves when they are here and when they write", async () => {
  const { host, table } = await sit();
  const isHere = (here: boolean) => vi.waitFor(() => expect(host.people).toMatchObject([{ here }]));
  await isHere(true);
  table.typing();
  await vi.waitFor(() => expect(host.people).toMatchObject([{ writing: true }]));
  await table.show(false);
  await vi.waitFor(() => expect(host.people).toMatchObject([{ here: false, writing: false }]));
  table.typing();
  await new Promise((done) => setTimeout(done, 50));
  expect(host.people).toMatchObject([{ here: false, writing: false }]);
  // They still hear of everything.
  host.goesOn(true);
  await vi.waitFor(() => expect(table.goesOn).toBe(true));
  host.goesOn(false);
  await table.show(true);
  await isHere(true);
});
