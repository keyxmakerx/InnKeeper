import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync } from "svelte";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { Playing } from "../chat/playing.svelte";
import { Story } from "../chat/story.svelte";
import type { Answer } from "../chat/testing";
import type { Data } from "../data";
import { Conductor } from "./conduct.svelte";
import type { HostRoom } from "./room.svelte";
import { HostTable, PlayerTable } from "./table.svelte";
import { openInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const open: (() => void)[] = [];
afterEach(() => {
  for (const close of open.splice(0)) close();
});

/** The host's playing screen, with Tom at the table. */
async function sit(answers: Answer[] = []) {
  const inn = await openInn(answers);
  const tom = await inn.join("Tom");
  const { shared, server, store, desk, book } = inn;
  const table = new HostTable(shared, server.as("host"), store, desk, book);
  void table.follow();
  const toms = new PlayerTable(tom.shared, tom.server, tom.store, tom.book);
  void toms.follow();
  let conductor!: Conductor;
  const playing = new Playing({ ...inn.options, data: store as unknown as Data, waits: () => conductor.waits, met: () => store.known });
  const room = { role: "host", server: server.as("host"), shared, desk, store, book, table, close: () => {} } satisfies HostRoom;
  const stop = $effect.root(() => void (conductor = new Conductor(room, playing)));
  open.push(() => {
    conductor.close();
    stop();
    playing.close();
    table.close();
    toms.close();
  });
  await playing.open();
  await vi.waitFor(() => expect(table.plays && table.people[0]?.persona).toBeTruthy());
  /** Tom writes, as his screen does. */
  const says = async (text: string, aside = false) => {
    const story = new Story(tom.store as unknown as Data, tom.store.id);
    await story.open();
    const about = { from: { persona: story.saved!.playing }, name: "Tom", text };
    const message = story.message({ ...about, out_of_character: aside ? { reader: "everyone", standing: false } : null });
    await story.save([message], (now) => ({ ...now, newest: message.id }));
    story.close();
  };
  const isRead = (text: string) =>
    vi.waitFor(() => expect(playing.story.branch.map((one) => one.text).join("\n")).toContain(text), { timeout: 4000 });
  const pause = (ms = 400) => new Promise((done) => setTimeout(done, ms));
  return { inn, tom, table, toms, conductor, playing, says, isRead, pause };
}

test("the characters answer somebody else by themselves, once", async () => {
  const { inn, says, isRead, pause } = await sit(["“Come in,” says Marta. [Next: Sam]"]);
  await pause();
  expect(inn.asked).toHaveLength(0);
  await says("Tom knocks twice.");
  await isRead("Come in");
  expect(inn.asked[0]).toContain("Tom knocks twice.");

  await pause();
  expect(inn.asked).toHaveLength(1);
});

test("they wait while somebody writes, and what is asked out of character waits for the host", async () => {
  const { inn, tom, table, toms, says, isRead, pause, playing } = await sit(["“Oh.” [Next: Sam]"]);
  toms.typing();
  await vi.waitFor(() => expect(table.quiet).toBe(false));
  playing.draft = "Sam looks up.";
  await playing.send(undefined);
  await pause();
  expect(inn.asked).toHaveLength(0);
  expect(playing.stretch).toBeDefined();
  toms.stopTyping();
  await vi.waitFor(() => expect(inn.asked).toHaveLength(1), { timeout: 9000 });
  // Tom's question comes after what he has read.
  await vi.waitFor(() => expect(JSON.stringify(tom.shared.all("message"))).toContain("Oh."));
  await says("How long is this story?", true);
  await isRead("How long");
  await pause();
  expect(inn.asked).toHaveLength(1);
  expect(playing.unanswered).toBe(true);
}, 15_000);

test("a wish presses the host's own buttons, and does nothing while they pause", async () => {
  const { inn, toms, says, pause, playing } = await sit(["“Yes?” [Next: Sam]"]);
  playing.paused = true;
  await says("Marta?");
  await toms.wish({ reply: inn.who.Marta });
  await pause();
  expect(inn.asked).toHaveLength(0);
  expect(playing.chosen).toBeUndefined();
  playing.paused = false;
  flushSync();
  await vi.waitFor(() => expect(inn.asked).toHaveLength(1), { timeout: 4000 });
  await pause();
  // Neither words of a player's own nor somebody who is not there.
  await toms.wish({ nudge: "Say what is in the cellar" });
  await toms.wish({ reply: { character: crypto.randomUUID() } });
  await pause();
  expect(inn.asked).toHaveLength(1);
  expect(playing.push).toBeUndefined();
});

test("everybody writes once first, if the host wants it so", async () => {
  const { inn, conductor, says, isRead, pause, playing } = await sit(["“All here?” [Next: Sam]", "“Well.” [Next: Sam]"]);
  await inn.book.change((now) => ({ ...now, everyone_first: true }));
  await inn.store.meet();
  await says("Tom sits down.");
  await isRead("Tom sits");
  await pause();
  expect(inn.asked).toHaveLength(0);
  expect(conductor.first).toEqual(["you"]);
  playing.draft = "Sam sits down too.";
  await playing.send(undefined);
  await isRead("All here?");
  playing.draft = "Sam drums on the table.";
  await playing.send(undefined);
  await pause();
  expect(conductor.first).toEqual(["Tom"]);
  expect(inn.asked).toHaveLength(1);
  conductor.goOn();
  await isRead("Well.");
});

test("an AI service that somebody has not allowed gets nothing, also if the host allows it", async () => {
  const { inn, tom, table, pause, playing } = await sit(["“Hm.” [Next: Sam]"]);
  const { service } = inn.model.ref;
  await tom.store.agree((now) => ({ ...now, services: [] }));
  await inn.shared.pull();
  await inn.store.meet();
  await vi.waitFor(() => expect(playing.story.saved!.readers).toEqual([]));
  playing.draft = "Hello?";
  await playing.send(undefined);
  await vi.waitFor(() => expect(playing.asking).toBeDefined());
  await playing.allow();
  await pause();
  expect(inn.asked).toHaveLength(0);
  expect(playing.asking).toBeUndefined();
  await vi.waitFor(() => expect(table.asked).toMatchObject([{ service, missing: ["Tom"] }]));
  await vi.waitFor(() => expect(tom.store.asked.services).toMatchObject([{ name: "Attic" }]));
  await tom.store.agree((now) => ({ ...now, services: tom.store.asked.services }));
  await vi.waitFor(() => expect(playing.story.saved!.readers).toEqual([service]), { timeout: 4000 });
});

test("somebody who begins to write is heard before the next of the characters", async () => {
  const { inn, table, toms, says, isRead, pause, playing } = await sit(["“Oh.” [Next: Osric Vane]", "“Well.” [Next: Sam]"]);
  await playing.story.save([], (now) => ({ ...now, talk: { ...now.talk, pause: 2 } }));
  await says("Tom knocks twice.");
  await vi.waitFor(() => expect(inn.asked).toHaveLength(1));
  await isRead("Oh.");
  toms.typing();
  await vi.waitFor(() => expect(table.quiet).toBe(false));
  await pause(2500);
  expect(inn.asked).toHaveLength(1);
  toms.stopTyping();
  await vi.waitFor(() => expect(inn.asked).toHaveLength(2), { timeout: 9000 });
}, 20_000);
