import { expect, vi } from "vitest";
import type { Going } from "../../protocol/Going";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { decide, makePicture, speak } from "../ai";
import { Playing } from "../chat/playing.svelte";
import { Story } from "../chat/story.svelte";
import type { Answer } from "../chat/testing";
import type { Data } from "../data";
import { Conductor } from "./conduct.svelte";
import { gate } from "./gate";
import type { HostRoom } from "./room.svelte";
import { HostTable, PlayerTable } from "./table.svelte";
import { type Guest, openInn } from "./testing";

const open: (() => void)[] = [];
/** Closed with the rest, by `closeAll`. */
export const later = (close: () => void): void => void open.push(close);
/** Call it after each test. */
export function closeAll(): void {
  for (const close of open.splice(0)) close();
}

/** What a player's screen writes, and the story as it stands there. */
function seat(guest: Guest) {
  const table = new PlayerTable(guest.shared, guest.server, guest.store, guest.book);
  void table.follow();
  open.push(() => table.close());
  const look = async () => {
    const story = new Story(guest.store as unknown as Data, guest.store.id);
    await story.open();
    open.push(() => story.close());
    return story;
  };
  const says = async (text: string, aside = false, way: Going | null = null) => {
    const story = await look();
    const about = { from: { persona: story.saved!.playing }, name: guest.name, text };
    const message = story.message({ ...about, out_of_character: aside ? { reader: "everyone", standing: false } : null });
    guest.store.goes(message.id, way);
    await story.save([message], (now) => ({ ...now, newest: message.id }));
  };
  return { ...guest, table, look, says };
}
export type Seat = ReturnType<typeof seat>;

/** The host's playing screen, with others at the table. */
export async function sitWith(
  names: readonly string[],
  answers: Answer[] = [],
  before?: Parameters<typeof openInn>[1],
) {
  const inn = await openInn(answers, before);
  const guests: Guest[] = [];
  for (const name of names) guests.push(await inn.join(name));
  const { shared, server, store, desk, book } = inn;
  const table = new HostTable(shared, server.as("host"), store, desk, book);
  void table.follow();
  const seats = guests.map(seat);
  let conductor!: Conductor;
  const playing = new Playing({
    ...inn.options,
    isShared: () => true,
    data: store as unknown as Data,
    waits: (group) => conductor.waits(group),
    met: () => store.known,
    ...gate(store, { stream: inn.options.stream!, decide, makePicture, speak }),
  });
  const room = { role: "host", server: server.as("host"), shared, desk, store, book, table, close: () => {} } satisfies HostRoom;
  const stop = $effect.root(() => void (conductor = new Conductor(room, playing)));
  open.push(() => {
    conductor.close();
    stop();
    playing.close();
    table.close();
  });
  await playing.open();
  await vi.waitFor(() => {
    expect(table.plays).toBe(true);
    expect(table.people.map(({ persona }) => Boolean(persona))).toEqual(names.map(() => true));
  });
  const isRead = (text: string) =>
    vi.waitFor(() => expect(playing.story.branch.map((one) => one.text).join("\n")).toContain(text), { timeout: 4000 });
  const pause = (ms = 400) => new Promise((done) => setTimeout(done, ms));
  /** The host's own message with these words. */
  const line = (words: string): SavedMessage => playing.story.branch.find(({ text }) => text.includes(words))!;
  return { inn, seats, table, conductor, playing, isRead, pause, line };
}

/** The same with Tom alone. */
export async function sit(answers: Answer[] = [], before?: Parameters<typeof openInn>[1]) {
  const { seats, ...its } = await sitWith(["Tom"], answers, before);
  const [tom] = seats as [Seat];
  const says = async (text: string, aside = false) => {
    // He answers what he has read. Otherwise the two would cross, and the reply come last.
    const last = (one: Story) => one.branch.at(-1)?.text;
    const story = await tom.look();
    await vi.waitFor(() => expect(last(story)).toBe(last(its.playing.story)), { timeout: 4000 });
    await tom.says(text, aside);
  };
  return { ...its, tom, toms: tom.table, says };
}
