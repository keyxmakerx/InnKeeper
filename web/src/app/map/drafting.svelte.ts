import { changeMaps, drawMaps, FIRST_FLOOR, type Knowing, planFor, readMapSteps, tellMap } from "../../engine/map";
import type { Ground } from "../../engine/types/Ground";
import type { LineProblem } from "../../engine/types/LineProblem";
import type { MapStep } from "../../engine/types/MapStep";
import type { ReadLine } from "../../engine/types/ReadLine";
import type { MapPlace } from "../../protocol/MapPlace";
import type { OpenMap, Proposed } from "../assistant/onmap.svelte";
import type { Draft } from "../data";
import type { MapPage } from "./page.svelte";
import { isOn } from "./people";

type Mark = "new" | "moved" | "gone";

/** One change of a draft, as `MapDraft` lists it. */
export interface DraftLine {
  id: string;
  label: string;
  on: boolean;
  steps: MapStep[];
}

interface Drafted {
  map: string;
  /** The map that was looked at before, if this is another one. */
  from: string;
  /** What makes that map, if it is new. */
  first: MapStep[];
  asked: string;
  lines: DraftLine[];
  byOthers: boolean;
}

/** What the assistant would change on a map. Nothing is saved before `keep`. */
export class MapDrafting implements OpenMap {
  private drafted = $state.raw<Drafted>();
  private lookedAt = $state<string>();
  /** What was left out of the last draft, for the person. */
  leftOut = $state.raw<readonly string[]>([]);

  constructor(private readonly page: MapPage) {}

  // For the assistant

  get of(): string {
    return this.page.maps.story;
  }
  get isDrafted(): boolean {
    return this.page.maps.all.some(({ suggested }) => suggested.length > 0);
  }
  get canChange(): boolean {
    return this.page.maps.canChange && !!this.page.maps.settings?.on;
  }
  get unsure(): boolean {
    return this.page.story.unsure;
  }

  tell(): string {
    const { maps, knows, ground } = this.page;
    return tellMap(maps.story, maps.settings?.seed ?? 0, maps.all, knows, ground.map, knows.names);
  }

  tellPlaces(): string {
    const { ground, knows } = this.page;
    const called = new Map(knows.names.map(({ place, name }) => [place, name]));
    const on = ({ spots, within }: Ground) =>
      [...spots, ...within].flatMap(({ place }) => (called.has(place) ? [place] : []));
    const names = on(ground).map((place) => {
      const inner = this.page.mapIn(place);
      const rooms = inner ? on(inner).map((room) => called.get(room)) : [];
      return `- ${called.get(place)}${rooms.length ? `, and in it: ${rooms.join(", ")}` : ""}`;
    });
    const house = ground.inside && called.get(ground.inside);
    return [
      ...(house ? [`This map shows the inside of: ${house}`, ""] : []),
      "Places that the story knows already:",
      ...(names.length ? names : ["- none"]),
    ].join("\n");
  }

  written(): ReturnType<OpenMap["written"]> {
    const { ground, knows } = this.page;
    const here = new Set([ground.inside, ...[...ground.spots, ...ground.within].map(({ place }) => place)]);
    return knows.names.flatMap(({ place, name }) =>
      this.page.knowsAbout(place) ? [{ id: place.slice("piece:".length), name, isHere: here.has(place) }] : [],
    );
  }

  undescribed(): ReturnType<OpenMap["undescribed"]> {
    return this.page.undescribed;
  }

  async leavePlain(places: MapPlace[], isPlain: boolean): Promise<boolean> {
    const { page } = this;
    if (!page.take([{ leave_empty: { places, empty: isPlain } }], undefined, page.maps.first)) return false;
    await page.maps.flush();
    return !page.maps.failed;
  }

  /** The map that these words are for, and what makes it if it is new. */
  private mapFor(text: string): { map: string; first: MapStep[] } {
    const { ground, here, maps, knows } = this.page;
    const seed = maps.settings?.seed ?? 0;
    const plan = planFor(maps.story, seed, maps.all, knows, ground.map, knows.names, here ?? null, text);
    if (!plan || plan === "here") return { map: ground.map, first: [] };
    if ("map" in plan) return { map: maps.idOf(plan.map), first: [] };
    const place = plan.inside;
    // Nothing on it may be known.
    const stored = maps.all.find(({ inside }) => inside === place)?.id;
    if (stored) return { map: stored, first: [] };
    const map = crypto.randomUUID();
    return { map, first: [{ map_of: { place, id: map, name: "" } }] };
  }

  propose(text: string, asked: string, careful: boolean, byOthers: boolean): Proposed {
    const { maps, knows, unknown, ground, floor } = this.page;
    const { settings } = maps;
    if (!settings || !this.canChange) return { shown: 0, problems: ["The map cannot be changed now."] };
    const { map, first } = this.mapFor(text);
    const made = first.length ? changeMaps(maps.story, settings, maps.all, knows, map, first).maps : [];
    const stored = [...maps.all.filter(({ id }) => made.every((one) => one.id !== id)), ...made];
    const at = { map, floor: map === ground.map ? floor : FIRST_FLOOR };
    const read = readMapSteps(maps.story, settings.seed, stored, knows, at, knows.names, unknown, text);
    /** The numbers of the lines that have a step which cannot be done. */
    const cannot = (steps: MapStep[][]): Set<number> => {
      const from = steps.flatMap((some, line) => some.map(() => line));
      const { refused } = changeMaps(maps.story, settings, maps.all, knows, map, [...first, ...steps.flat()]);
      return new Set(refused.map(([at]) => from[at - first.length]!));
    };
    const stepsOf = ({ first, steps }: ReadLine) => read.steps.slice(first, first + steps);
    const refused = cannot(read.lines.map(stepsOf));
    const isHidden = ({ problem }: ReadLine) => !!problem && !forAi(problem, "");
    // The AI is answered as if a hidden name were free, or it could find out what is
    // hidden by trying names. So those lines are tried too, and never saved.
    const hidden = read.lines.some(isHidden);
    const refusedForAi = hidden
      ? cannot(read.lines.map((line) => (isHidden(line) ? line.tried : stepsOf(line))))
      : refused;
    const problems: string[] = [];
    let shown = 0;
    read.lines.forEach(({ line, problem }, index) => {
      const told = problem && forAi(problem, line);
      if (told) problems.push(told);
      else if (refusedForAi.has(index)) problems.push(`This cannot be done: ${line}`);
      else shown += 1;
    });
    const leftOut: string[] = [];
    const lines = read.lines.flatMap((one, index): DraftLine[] => {
      const { line, problem } = one;
      if (problem) {
        leftOut.push(forPerson(problem, line));
        return [];
      }
      if (refused.has(index)) {
        leftOut.push(`“${line}” does not fit there.`);
        return [];
      }
      const label = line[0]!.toUpperCase() + line.slice(1);
      return [{ id: String(index), label, on: !careful, steps: stepsOf(one) }];
    });
    const isThere = read.lines.every(({ problem }) => typeof problem === "object" && problem && "no_picture" in problem);
    // If nothing could be read, it may have been a question.
    if (lines.length || hidden || isThere) this.leftOut = leftOut;
    if (lines.length) {
      this.page.begin();
      this.page.picked = this.page.joining = undefined;
      this.lookedAt = undefined;
      this.drafted = { map, from: ground.map, first, asked, lines, byOthers };
      const only = lines.length === 1 && !careful ? drawnIn(map, lines[0]!.steps) : undefined;
      if (only ?? map !== ground.map) this.page.visit(only ?? map);
    }
    return isThere ? { shown, problems, isThere } : { shown, problems };
  }

  // For the person

  private readonly steps = $derived.by(() => {
    const steps = this.drafted?.lines.flatMap(({ on, steps }) => (on ? steps : [])) ?? [];
    return steps.length ? [...this.drafted!.first, ...steps] : [];
  });

  /** All maps as they would be. */
  private readonly then = $derived.by(() => {
    const { drafted, steps } = this;
    const { knowing, all, story, settings, idOf } = this.page.maps;
    if (!drafted || !settings) return undefined;
    // A house has another id once it is stored.
    const map = idOf.call(this.page.maps, drafted.map);
    const changed = changeMaps(story, settings, all, knowing, map, steps).maps;
    const ids = new Set(changed.map(({ id }) => id));
    const then = [...all.filter(({ id }) => !ids.has(id)), ...changed];
    const knows: Knowing = withNew(knowing, changed.flatMap(({ thought_of }) => thought_of));
    return { map, changed, ids: ids.add(map), atlas: drawMaps(story, settings.seed, then, knows, true) };
  });

  /** It shows on each of the maps that it would change. */
  readonly draft = $derived.by(() => {
    const { drafted, then, page } = this;
    const { map } = page.ground;
    // Whoever takes a line out sees it still, to put it back.
    const isOut = () => drafted!.lines.some(({ steps }) => steps.some((one) => typeof one === "object" && "go" in one && one.go === map));
    return drafted && then && (then.ids.has(map) || isOut()) ? { ...drafted, map: then.map } : undefined;
  });

  /** The map as it would be, and how each thing on it differs. */
  private readonly drawn = $derived.by(() => {
    const { page, draft, then } = this;
    const { ground: now, maps } = page;
    if (!draft || !then) return undefined;
    const { changed, atlas } = then;
    const { all } = maps;
    const ground = atlas.maps.find(({ map }) => map === now.map);
    if (!ground) return undefined;
    const theme = { ...ground.theme, from: ground.theme.from || now.theme.from };
    // What an AI named does not count as the person's own when a map is published.
    const old = new Set(all.flatMap(({ thought_of }) => thought_of));
    const marked = new Set(all.flatMap(({ suggested }) => suggested));
    const suggested = changed
      .flatMap(({ thought_of }) => thought_of)
      .filter((place) => !old.has(place) || marked.has(place));
    return { ...compared(now, { ...ground, theme }), called: atlas.called, suggested };
  });

  /** The map of a place, also if only the draft has one. */
  mapIn(place: MapPlace): Ground | undefined {
    if (!this.draft) return this.page.mapIn(place);
    return this.then!.atlas.maps.find(({ inside }) => inside === place);
  }
  /** The map around the one that is looked at, while a draft shows. */
  get outer(): { id: string; name: string } | undefined {
    const inside = this.draft && this.ground.inside;
    const around = inside && this.then!.atlas.maps.find((map) => isOn(map, inside));
    if (!around) return undefined;
    const name = around.name || (around.inside ? this.nameOf(around.inside) : this.page.nameOfMap(around));
    return { id: around.map, name };
  }

  /** The places whose maps it changes too, apart from the one that is looked at. */
  readonly others = $derived.by((): string[] => {
    const { draft, then, page } = this;
    if (!draft || !then) return [];
    const { maps } = then.atlas;
    // The outer ones first, such as a school before its wings.
    const deep = (place: MapPlace, most = 9): number => {
      const around = maps.find((map) => isOn(map, place))?.inside;
      return around && most ? 1 + deep(around, most - 1) : 0;
    };
    const inner = maps.flatMap(({ map, inside }) =>
      inside && then.ids.has(map) && map !== page.ground.map ? [{ name: this.nameOf(inside), deep: deep(inside) }] : [],
    );
    return inner.sort((one, two) => one.deep - two.deep || one.name.localeCompare(two.name)).map(({ name }) => name);
  });

  /** What to draw: the draft, or the map as it is. */
  readonly ground = $derived.by((): Ground => this.drawn?.ground ?? this.page.ground);
  readonly proposed = $derived.by((): Record<string, Mark> => this.drawn?.marks ?? {});

  nameOf(place: MapPlace): string {
    return this.drawn?.called.find((one) => one.place === place)?.name ?? this.page.nameOf(place);
  }

  get floor(): string {
    const { drawn, lookedAt } = this;
    const isThere = drawn?.ground.floors.some(({ id }) => id === lookedAt);
    if (lookedAt !== undefined && isThere) return lookedAt;
    const { floor } = this.page;
    if (!drawn) return floor;
    const { floors, spots, shapes, things } = drawn.ground;
    const isNew = (id: string) => drawn.marks[id] === "new";
    // A new floor is what one wants to see, unless there is something new on this one too.
    const isHere = [...spots.map(({ place, floor }) => ({ id: place, floor })), ...shapes, ...things];
    if (isHere.some((one) => one.floor === floor && isNew(one.id))) return floor;
    return floors.find(({ id }) => isNew(id))?.id ?? floor;
  }
  set floor(floor: string | undefined) {
    if (this.draft) this.lookedAt = floor;
    else this.page.floor = floor;
  }

  get lines(): DraftLine[] {
    return this.draft?.lines ?? [];
  }
  /** The person takes some out, or puts them back. */
  set lines(lines: DraftLine[]) {
    if (this.drafted) this.drafted = { ...this.drafted, lines };
  }

  /** The ticked ones, and which names came from an AI. */
  private get kept(): MapStep[] {
    const suggested = this.drawn?.suggested ?? [];
    return suggested.length ? [...this.steps, { suggested }] : this.steps;
  }

  /** The person's own press, and nothing else, may call this. One Undo takes it all back. */
  keep(): void {
    const { kept, floor, draft, page } = this;
    const map = page.ground.map;
    this.drop();
    if (!draft || !kept.length) return;
    const isDone = page.take(kept, undefined, draft.map);
    // Saved in a moment, and this goes along.
    if (draft.byOthers && page.maps.isAtRisk()) page.maps.markOutside();
    page.visit(page.maps.idOf(map));
    if (isDone) page.floor = floor;
  }

  /** What is kept of it marks the story or scene. */
  get byOthers(): boolean {
    return !!this.draft?.byOthers;
  }

  /** What `keep` would store, for whoever stores it together with something else. They also
   * have to mark the story or scene if `byOthers`. */
  toSave(): Draft[] {
    const { kept, draft } = this;
    return draft && kept.length ? this.page.toStore(kept, draft.map) : [];
  }

  /** Gives back the words that asked for it. */
  drop(): string {
    const { asked = "", from } = this.drafted ?? {};
    // Back to where they were, unless they went elsewhere since. What only the draft had is gone.
    if (from && from !== this.page.ground.map && this.draft) this.page.visit(from);
    this.drafted = undefined;
    this.leftOut = [];
    return asked;
  }
}

/** The one other map that gets all the rooms of this, such as that of a school. */
function drawnIn(first: string, steps: readonly MapStep[]): string | undefined {
  let now = first;
  const maps = new Set<string>();
  for (const step of steps) {
    if (typeof step !== "object") continue;
    if ("go" in step) now = step.go;
    else if (now !== first && ("room" in step || "ground" in step)) maps.add(now);
  }
  return maps.size === 1 ? [...maps][0] : undefined;
}

function withNew(knowing: Knowing, own: readonly MapPlace[]): Knowing {
  const known = new Set(knowing.places.map(({ place }) => place));
  const more = [...new Set(own)].filter((place) => !known.has(place));
  const places = more.map((place) => ({ place, been: false, open: true, near: null }));
  return { ...knowing, places: [...knowing.places, ...places] };
}

/** What is gone stays in the drawing, so that one sees what would go. */
function compared(before: Ground, after: Ground): { ground: Ground; marks: Record<string, Mark> } {
  const marks: Record<string, Mark> = {};
  function both<T extends { floor: string }>(old: readonly T[], now: readonly T[], idOf: (one: T) => string): T[] {
    const then = new Map(old.map((one) => [idOf(one), one]));
    for (const one of now) {
      const was = then.get(idOf(one));
      if (!was) marks[idOf(one)] = "new";
      else if (JSON.stringify(was) !== JSON.stringify(one)) marks[idOf(one)] = "moved";
      then.delete(idOf(one));
    }
    const gone = [...then.values()].filter(({ floor }) => after.floors.some(({ id }) => id === floor));
    for (const one of gone) marks[idOf(one)] = "gone";
    return [...gone, ...now];
  }
  const known = new Set(before.floors.map(({ id }) => id));
  for (const { id } of after.floors) if (!known.has(id)) marks[id] = "new";
  const sown = new Map(before.sown.map((one) => [one.id, one.laid.length]));
  for (const { id, laid } of after.sown) {
    if (!sown.has(id)) laid.forEach((_, index) => (marks[`${id}:${index}`] = "new"));
  }
  return {
    ground: {
      ...after,
      spots: both(before.spots, after.spots, ({ place }) => place),
      shapes: both(before.shapes, after.shapes, ({ id }) => id),
      things: both(before.things, after.things, ({ id }) => id),
    },
    marks,
  };
}

function forPerson(problem: LineProblem, line: string): string {
  if (problem === "unclear") return `Keeper wrote “${line}”, which this map does not understand.`;
  if (problem === "too_many") return "That was more than can be changed at once.";
  if ("unknown" in problem) return `There is no “${problem.unknown}” on this map.`;
  if ("taken" in problem) return `Something else is called “${problem.taken}” already.`;
  if ("no_picture" in problem) return `The map has no picture for: ${problem.no_picture}.`;
  if ("on_its_page" in problem) return `“${problem.on_its_page}” is a place of the story. Its name is changed there.`;
  return `“${problem.hidden}” is hidden in this story, so nothing was done with it.`;
}

/** Undefined for what no AI may hear. */
function forAi(problem: LineProblem, line: string): string | undefined {
  if (problem === "unclear") return `Not one of the forms: ${line}`;
  if (problem === "too_many") return `Too much at once, left out: ${line}`;
  if ("unknown" in problem) return `Not on the map: ${problem.unknown}`;
  if ("taken" in problem) return `The name is taken: ${problem.taken}`;
  if ("no_picture" in problem) return `The map has no picture for these: ${problem.no_picture}`;
  if ("on_its_page" in problem) return `The name cannot be changed on the map: ${problem.on_its_page}`;
  return undefined;
}
