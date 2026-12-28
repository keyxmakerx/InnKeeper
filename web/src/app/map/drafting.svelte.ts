import { changeMaps, drawMaps, type Knowing, readMapSteps, tellMap } from "../../engine/map";
import type { Ground } from "../../engine/types/Ground";
import type { LineProblem } from "../../engine/types/LineProblem";
import type { MapStep } from "../../engine/types/MapStep";
import type { ReadLine } from "../../engine/types/ReadLine";
import type { MapPlace } from "../../protocol/MapPlace";
import type { OpenMap, Proposed } from "../assistant/onmap.svelte";
import type { MapPage } from "./page.svelte";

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
  asked: string;
  lines: DraftLine[];
}

/** What the assistant would change on a map. Nothing is saved before `keep`. */
export class MapDrafting implements OpenMap {
  private drafted = $state.raw<Drafted>();
  private lookedAt = $state<string>();
  /** What was left out of the last draft, for the person. */
  leftOut = $state.raw<readonly string[]>([]);

  constructor(private readonly page: MapPage) {}

  // For the assistant

  get story(): string {
    return this.page.maps.story;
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

  propose(text: string, asked: string, careful: boolean): Proposed {
    const { maps, knows, unknown, ground, floor } = this.page;
    const { settings } = maps;
    if (!settings || !this.canChange) return { shown: 0, problems: ["The map cannot be changed now."] };
    const at = { map: ground.map, floor };
    const read = readMapSteps(maps.story, settings.seed, maps.all, knows, at, knows.names, unknown, text);
    /** The numbers of the lines that have a step which cannot be done. */
    const cannot = (steps: MapStep[][]): Set<number> => {
      const from = steps.flatMap((some, line) => some.map(() => line));
      const { refused } = changeMaps(maps.story, settings, maps.all, knows, ground.map, steps.flat());
      return new Set(refused.map(([at]) => from[at]!));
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
    // If nothing could be read, it may have been a question.
    if (lines.length || hidden) this.leftOut = leftOut;
    if (lines.length) {
      this.page.begin();
      this.page.picked = this.page.joining = undefined;
      this.lookedAt = undefined;
      this.drafted = { map: ground.map, asked, lines };
    }
    return { shown, problems };
  }

  // For the person

  readonly draft = $derived.by(() => {
    const { drafted, page } = this;
    // A house has another id once it is stored.
    const map = drafted && page.maps.idOf(drafted.map);
    return drafted && map === page.ground.map ? { ...drafted, map } : undefined;
  });

  private readonly steps = $derived(
    this.draft?.lines.flatMap(({ on, steps }) => (on ? steps : [])) ?? [],
  );

  /** The map as it would be, and how each thing on it differs. */
  private readonly drawn = $derived.by(() => {
    const { page, draft, steps } = this;
    const { maps, ground: now } = page;
    if (!draft || !maps.settings) return undefined;
    const { knowing, all, story, settings } = maps;
    const changed = changeMaps(story, settings, all, knowing, draft.map, steps).maps;
    const ids = new Set(changed.map(({ id }) => id));
    const then = [...all.filter(({ id }) => !ids.has(id)), ...changed];
    const knows: Knowing = withNew(knowing, changed.flatMap(({ thought_of }) => thought_of));
    const atlas = drawMaps(story, settings.seed, then, knows, true);
    const ground = atlas.maps.find(({ map }) => map === draft.map);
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
    // A new floor is what one wants to see.
    return drawn?.ground.floors.find(({ id }) => drawn.marks[id] === "new")?.id ?? this.page.floor;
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

  /** The person's own press, and nothing else, may call this. One Undo takes it all back. */
  keep(): void {
    const { steps, floor, drawn } = this;
    const suggested = drawn?.suggested ?? [];
    this.drop();
    if (this.page.take(suggested.length ? [...steps, { suggested }] : steps)) this.page.floor = floor;
  }

  /** Gives back the words that asked for it. */
  drop(): string {
    const asked = this.drafted?.asked ?? "";
    this.drafted = undefined;
    this.leftOut = [];
    return asked;
  }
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
  if ("on_its_page" in problem) return `“${problem.on_its_page}” is a place of the story. Its name is changed there.`;
  return `“${problem.hidden}” is hidden in this story, so nothing was done with it.`;
}

/** Undefined for what no AI may hear. */
function forAi(problem: LineProblem, line: string): string | undefined {
  if (problem === "unclear") return `Not one of the forms: ${line}`;
  if (problem === "too_many") return `Too much at once, left out: ${line}`;
  if ("unknown" in problem) return `Not on the map: ${problem.unknown}`;
  if ("taken" in problem) return `The name is taken: ${problem.taken}`;
  if ("on_its_page" in problem) return `The name cannot be changed on the map: ${problem.on_its_page}`;
  return undefined;
}
