import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { groupOf, inSteps, isCovered, peopleIn } from "../chat/groups";
import { headings } from "../chat/stamps";
import { closeAll, gathered, type Seat } from "./testing.svelte";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
afterEach(closeAll);

/** The same numbers for the same seed. */
function chance(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  return { is: (often: number) => next() < often, of: <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)]! };
}

/** Who is with whom, worked out without any of the app. */
class World {
  groups: { place: string; people: Set<string> }[];
  /** Who heard each mark. */
  readonly heard = new Map<string, Set<string>>();

  constructor(
    place: string,
    people: Iterable<string>,
    private readonly players: readonly string[],
  ) {
    this.groups = [{ place, people: new Set(people) }];
  }

  with(who: string) {
    return this.groups.find(({ people }) => people.has(who))!;
  }

  says(who: string, mark: string): void {
    this.heard.set(mark, new Set(this.with(who).people));
  }

  goes(who: string, along: readonly string[], place: string, mark: string): void {
    const from = this.with(who);
    const people = new Set([who, ...along]);
    for (const one of people) from.people.delete(one);
    this.heard.set(mark, new Set(people));
    const there = this.groups.find((one) => one.place === place);
    if (there) for (const one of people) there.people.add(one);
    else this.groups.push({ place, people });
    // Characters whom nobody plays with any more are nowhere.
    this.groups = this.groups.filter((one) => this.players.some((player) => one.people.has(player)));
  }
}

const PLACES = ["The common room", "The harbour", "The old bridge"];
const MARKS = /(?:SAID|REPLY)\d+X/g;
const marksIn = (text: string) => [...new Set(text.match(MARKS) ?? [])];

test.each([1, 2, 3, 4])("nobody gets what their persona did not hear, wherever they go: %i", async (seed) => {
  const roll = chance(seed);
  // How many replies there are depends on who speaks, and must not change where they go.
  const next = chance(seed + 100);
  let replies = 0;
  /** What each request held, and how the groups stood then. */
  const asked: { marks: string[]; groups: Set<string>[] }[] = [];
  let osric = "";
  const at = (place: string) => ({ stamp: { time: "Day 1, evening", place }, by_hand: true });
  const inn = await gathered(
    Array.from({ length: 80 }, () => (request: string) => {
      asked.push({ marks: marksIn(request), groups: world.groups.map(({ people }) => new Set(people)) });
      return `REPLY${++replies}X, somebody hums. [Next: ${next.of(["Sam", "Tom", "Una"])}]`;
    }),
    // Osric has left before the others come, and they have never met him.
    async (own) => {
      const { cast, playing } = own.saved!;
      osric = [...own.pieces.values()].find(({ name }) => name.startsWith("Osric"))!.id;
      const all = [...cast.map(({ piece }) => piece), playing];
      const old = own.branch.map((one) => ({ ...one, present: { known: all }, stamp: at("The common room") }));
      const made = own.message({ from: { persona: playing }, name: "Sam", text: "They speak of the old man." }, old.at(-1)!.id);
      const said = { ...made, present: { known: all.filter((one) => one !== osric) }, stamp: at("The common room") };
      await own.save([...old, said], (now) => ({
        ...now,
        newest: said.id,
        cast: now.cast.map((one) => (one.piece === osric ? { ...one, place: "away" as const } : one)),
      }));
      return { from: said.id, opened: said.id };
    },
  );
  const { story, playing, tom, una, sam, toms, unas, to, settled, known, people } = inn;
  const world = new World(PLACES[0]!, people(sam), [sam, toms, unas]);
  await playing.ledger.change(osric, { id: "to", name: "Heading to", text: "the harbour", secret: true });
  const names = (who: Seat) => who.store.cast.map(({ cast }) => cast.name).sort();
  await settled();
  const met = new Map([tom, una].map((who) => [who, names(who)]));
  expect(names(tom).join()).not.toContain("Osric");

  const quiet = () =>
    vi.waitFor(
      () => {
        const { saved } = story;
        const all = [null, ...saved!.elsewhere.map(({ id }) => id)].map((id) => playing.groupAt(id));
        expect(all.some(({ stretch, failure }) => stretch || failure)).toBe(false);
        expect(inn.inn.store.arrived).toEqual([]);
        expect(inn.conductor.waits(null)).toBe(false);
      },
      { timeout: 15_000, interval: 60 },
    );
  const split = { apart: 0, met: 0 };
  for (let step = 1; step <= 12; step++) {
    const mark = `SAID${step}X`;
    const [who, seat] = roll.of([[sam, undefined], [toms, tom], [unas, una]] as const);
    const here = world.with(who);
    const goes = roll.is(0.6);
    const place = roll.of(PLACES.filter((one) => one !== here.place));
    const along = [...here.people].filter((one) => one !== who && roll.is(0.4));
    const before = world.groups.length;
    if (goes) world.goes(who, along, place, mark);
    else world.says(who, mark);
    if (world.groups.length > 1) split.apart++;
    if (world.groups.length < before) split.met++;

    if (seat) {
      await inn.inn.store.meet();
      await seat.shared.pull();
      await seat.says(`${mark}, and so on.`, false, goes ? await to(place, ...along) : null);
    } else {
      playing.draft = `${mark}, and so on.`;
      if (goes) {
        playing.draft = playing.places.goTo(place, playing.draft);
        for (const one of playing.places.company) playing.places.take(one, along.includes(one));
      }
      await playing.send(undefined);
    }
    await inn.isRead(mark);
    await inn.pause(150);
    // Now and then somebody writes before the reply has come.
    if (roll.is(0.7)) {
      await quiet();
      for (const one of world.groups) for (const id of one.people) expect(people(id), `${step}`).toEqual(one.people);
    }
    expect(known(mark), mark).toEqual(world.heard.get(mark));
  }
  await quiet();
  await settled();
  expect(split.apart).toBeGreaterThan(0);
  expect(asked.length).toBeGreaterThan(5);

  const heard = (mark: string) => (mark.startsWith("SAID") ? world.heard.get(mark)! : known(mark));
  const personas = [sam, toms, unas];
  // No request holds what nobody who is played there has heard.
  for (const { marks, groups } of asked) {
    const fits = groups.some((group) =>
      marks.every((mark) => personas.some((one) => group.has(one) && heard(mark).has(one))),
    );
    expect(fits, marks.join()).toBe(true);
  }
  // Each screen shows openly what its persona has heard, and nothing else.
  const check = (persona: string, saved: Parameters<typeof isCovered>[0], branch: typeof story.branch) => {
    const covered = isCovered(saved);
    for (const line of branch)
      for (const mark of marksIn(line.text)) expect(covered(line), mark).toBe(!heard(mark).has(persona));
  };
  check(sam, story.saved!, story.branch);
  for (const [seat, persona] of [[tom, toms], [una, unas]] as const) {
    const look = await seat.look();
    expect(look.branch.flatMap(({ text }) => marksIn(text)).length).toBeGreaterThan(12);
    check(persona, look.saved!, look.branch);
    // Where the story goes on is what a message open to them says, and they have read it by then.
    const covered = isCovered(look.saved!);
    const headed = headings(look.saved!, look.branch, inSteps(look.branch, covered));
    const read: string[] = [];
    for (const line of look.branch) {
      if (!covered(line) && line.stamp) read.push(`${line.stamp.stamp.time}, ${line.stamp.stamp.place}`);
      if (headed.has(line.id)) expect(read).toContain(headed.get(line.id));
    }
    expect(headed.size).toBeGreaterThan(0);
    // To meet again tells nobody of somebody new.
    expect(names(seat)).toEqual(met.get(seat));
  }
  expect(groupOf(story.saved!, osric)).toBeNull();
  expect(peopleIn(story.saved!, null)).not.toContain(osric);
}, 90_000);
