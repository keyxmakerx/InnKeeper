import { changeMaps, drawMaps, FIRST_FLOOR, firstMap, type Knowing, mapsHere } from "../../engine/map";
import { openMap, SavedError, saveMap } from "../../engine/saved";
import type { Atlas } from "../../engine/types/Atlas";
import type { Ground } from "../../engine/types/Ground";
import type { MapRefusal } from "../../engine/types/MapRefusal";
import type { MapStep } from "../../engine/types/MapStep";
import type { Same } from "../../engine/types/Same";
import type { MapSettings } from "../../protocol/MapSettings";
import type { StoryMap } from "../../protocol/StoryMap";
import { inTurnFor } from "../chat/one-by-one";
import { History } from "../../ui/history.svelte.ts";
import type { Change, Data, Draft, Item } from "../data";
import { picturesOf } from "./pictured";

/** Maps are saved a moment after the last change, and not with every stroke. */
const REST_MS = 600;

const NOBODY_KNOWS: Knowing = { places: [], ways: [] };

type Kept = ReadonlyMap<string, StoryMap>;

/** What a change is taken back to. */
interface Before {
  /** Undefined for a map that was not stored. */
  maps: ReadonlyMap<string, StoryMap | undefined>;
  homes?: MapSettings["homes"];
}

interface Places {
  /** All that go for the maps of this story. Undefined while it is not open. */
  settings: () => MapSettings | undefined;
  /** Those that turned out to be another, on this branch. */
  same: () => readonly Same[];
  /** What the map shows. A step cannot touch anything else. */
  knowing: (maps: StoryMap[]) => Knowing;
  /** Whoever looks at it may change nothing. */
  isFixed?: () => boolean;
  /** Saves where people go when they have nothing else to do. */
  saveHomes: (homes: MapSettings["homes"]) => Promise<boolean>;
}

type State =
  | "opening"
  | "open"
  /** One of them does not open. They can be looked at and not changed, because
   * a new map in its place would overwrite it. */
  | "damaged"
  /** Written by a newer InnKeeper. Reloading the page helps. */
  | "newer"
  /** The vault locked or another tab signed out. */
  | "closed";

/** All maps of one story, while its map is open. */
export class Maps {
  state = $state<State>("opening");
  /** The browser would not store the last change. It is tried again with the next. */
  failed = $state(false);
  /** Somebody changes the maps now, and sees what they just made, however blank. */
  changing = $state(false);

  private kept = $state.raw<Kept>(new Map());
  /** Set until the story has them. */
  private homes = $state.raw<MapSettings["homes"]>();
  private readonly history = new History<Before>();

  /** What a finger is painting. */
  private stroke: { key: string; done: boolean } | undefined;

  /** Changed here, and not in the store yet. */
  private readonly dirty = new Set<string>();
  /** Those that the store has, or may have. */
  private readonly stored = new Set<string>();
  /** The pictures that each map had when it opened, and those that were added. */
  private readonly pictures = new Map<string, Set<string>>();
  /** Set until the story or scene has the mark. */
  private marks = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly unsubscribe: () => void;

  readonly first: string;

  constructor(
    private readonly data: Data,
    readonly story: string,
    private readonly places: Places,
  ) {
    this.first = firstMap(story);
    this.unsubscribe = data.subscribe((changes) => this.heard(changes));
  }

  readonly settings = $derived.by((): MapSettings | undefined => {
    const settings = this.places.settings();
    const kept = this.homes ?? settings?.homes ?? [];
    const [, homes] = mapsHere([], kept, this.places.same());
    return settings && homes !== settings.homes ? { ...settings, homes } : settings;
  });
  /** Those that are stored, with each place as the one that it turned out to be. */
  readonly all = $derived.by(() => mapsHere([...this.kept.values()], [], this.places.same())[0]);
  readonly knowing = $derived.by(() =>
    this.settings ? this.places.knowing(this.all) : NOBODY_KNOWS,
  );
  /** What is to be drawn. Everything that the persona does not know is left out. */
  readonly atlas = $derived.by((): Atlas => {
    if (!this.settings || this.state === "opening" || this.state === "closed") {
      return { maps: [], own: [], called: [] };
    }
    return drawMaps(this.story, this.settings.seed, this.all, this.knowing, this.changing);
  });

  get canUndo(): boolean {
    return this.history.at !== undefined;
  }

  /** Something is not in the store yet. */
  isAtRisk(): boolean {
    return this.dirty.size > 0 || this.homes !== undefined;
  }

  get canChange(): boolean {
    return this.state === "open" && !this.places.isFixed?.();
  }

  /** The map with this id. One on which nothing is known yet is blank. */
  ground(map: string): Ground {
    const id = this.idOf(map);
    return this.atlas.maps.find((one) => one.map === id) ?? blank(id);
  }

  /** Of houses that were stored since the page opened: the id that each was laid out with,
   * by those that it got. Undo takes it back, and the next one is stored under a new id. */
  private readonly laidOut = new Map<string, string>();

  /** The id that this map has now. */
  idOf(map: string): string {
    const has = (id: string) => this.atlas.maps.some((one) => one.map === id);
    if (has(map)) return map;
    const from = this.laidOut.get(map) ?? map;
    if (has(from)) return from;
    return this.atlas.maps.find((one) => this.laidOut.get(one.map) === from)?.map ?? map;
  }

  /** Before it is stored a house gets a random id. The one that it was laid out with
   * would tell the server when it guesses the name. */
  private named(map: StoryMap, houses: readonly string[]): StoryMap {
    if (!houses.includes(map.id)) return map;
    const id = crypto.randomUUID();
    this.laidOut.set(id, map.id);
    return { ...map, id };
  }

  /** As it is stored, for what the page needs beside the drawing. */
  saved(map: string): StoryMap | undefined {
    return this.all.find(({ id }) => id === map);
  }

  async open(): Promise<void> {
    if (this.data.problem === "closed") return this.close();
    await this.inTurn(async () => {
      const items = await this.data.list<StoryMap>("map", this.story);
      if (this.isClosed()) return;
      this.state = "open";
      const kept = new Map<string, StoryMap>();
      for (const item of items) {
        const map = this.take(item);
        if (!map) continue;
        kept.set(item.id, map);
        this.pictures.set(item.id, new Set(picturesOf(map)));
      }
      this.kept = kept;
    });
  }

  /** Lets go of everything. Also call it when the page goes away. */
  close(): void {
    if (this.isClosed()) return;
    // What was changed last. Too late if the vault has locked.
    const { kept } = this;
    const saved = this.flush();
    if (this.canChange) void saved.then(() => this.tidy(kept));
    this.state = "closed";
    this.unsubscribe();
    this.kept = new Map();
    this.homes = undefined;
    this.forget();
  }

  isClosed(): boolean {
    return this.state === "closed";
  }

  private take(item: Item<StoryMap>): StoryMap | undefined {
    this.stored.add(item.id);
    if (item.state === "open") {
      try {
        return openMap(JSON.stringify(item.content));
      } catch (error) {
        if (!(error instanceof SavedError)) throw error;
        this.state = error.problem === "bad_input" ? "newer" : "damaged";
        return undefined;
      }
    }
    this.state = item.state === "newer" ? "newer" : "damaged";
    return undefined;
  }

  private heard(changes: readonly Change[]): void {
    if (this.data.problem === "closed") return this.close();
    const ids = changes.flatMap(({ id, collection, parent }) =>
      collection === "map" && parent === this.story ? [id] : [],
    );
    if (!ids.length || this.state === "opening" || this.isClosed()) return;
    this.inTurn(async () => {
      const kept = new Map(this.kept);
      for (const id of new Set(ids)) {
        const item = await this.data.get<StoryMap>(id);
        if (this.isClosed()) return;
        // What was changed here stays, and goes to the store in a moment.
        if (this.dirty.has(id)) continue;
        const map = item && this.take(item);
        if (!item) this.stored.delete(id);
        if (JSON.stringify(map) === JSON.stringify(this.kept.get(id))) continue;
        if (map) kept.set(id, map);
        else kept.delete(id);
        // Undo would take back what somebody did on another device.
        this.forget();
      }
      for (const id of this.dirty) {
        const now = this.kept.get(id);
        if (now) kept.set(id, now);
        else kept.delete(id);
      }
      this.kept = kept;
    }).catch((error: unknown) => {
      if (!this.isClosed()) throw error;
    });
  }

  private forget(): void {
    this.stroke = undefined;
    while (this.history.undo());
  }

  // Changing

  /**
   * Takes these steps on a map. They show at once, are saved by themselves, and
   * one Undo takes them back together. While a finger paints, give all steps of
   * its `stroke` so far each time, with the same key: they take the place of the
   * earlier ones. `guess` is the theme that shows while none is chosen: a map that
   * somebody changed keeps it, whatever the story brings. Gives back the steps that
   * could not be done.
   */
  change(map: string, steps: MapStep[], stroke?: string, guess = ""): [number, MapRefusal][] {
    if (!this.canChange || !this.settings) return steps.map((_, index) => [index, "impossible"]);
    if (stroke !== undefined && this.stroke?.key === stroke && this.stroke.done) this.undo();
    const from = this.kept;
    const { maps, settings, refused } = this.made(map, steps, guess, this.settings);
    const moved = JSON.stringify(settings.homes) !== JSON.stringify(this.settings.homes);
    this.stroke = stroke === undefined ? undefined : { key: stroke, done: maps.length > 0 || moved };
    if (!maps.length && !moved) return refused;
    const before: Before = { maps: new Map(maps.map(({ id }) => [id, from.get(id)])) };
    if (moved) before.homes = this.settings.homes;
    this.history.add("map", before);
    this.put(new Map(maps.map((one) => [one.id, one])), moved ? settings.homes : undefined);
    return refused;
  }

  private made(map: string, steps: MapStep[], guess: string, now: MapSettings) {
    const { houses, ...changed } = changeMaps(this.story, now, this.all, this.knowing, this.idOf(map), steps);
    const maps = changed.maps.map((map) => {
      const one = this.named(map, houses);
      const { theme } = one;
      return theme.from ? one : { ...one, theme: { ...theme, from: guess } };
    });
    return { ...changed, maps };
  }

  /** What `change` would store, for whoever stores it together with something else. */
  toStore(map: string, steps: MapStep[], guess = ""): Draft[] {
    if (!this.canChange || !this.settings) return [];
    return this.made(map, steps, guess, this.settings).maps.map((one) => this.draftOf(one));
  }

  private draftOf(map: StoryMap): Draft & { id: string } {
    return { id: map.id, collection: "map", parent: this.story, content: JSON.parse(saveMap(map)) as unknown };
  }

  /** Where people go when they have nothing else to do. One Undo takes it back. */
  settle(homes: MapSettings["homes"]): void {
    if (!this.canChange || !this.settings) return;
    this.stroke = undefined;
    this.history.add("map", { maps: new Map(), homes: this.settings.homes });
    this.put(new Map(), homes);
  }

  /** That stroke was none. */
  drop(stroke: string): void {
    if (this.stroke?.key === stroke && this.stroke.done) this.undo();
    this.stroke = undefined;
  }

  undo(): void {
    this.stroke = undefined;
    const before = this.canChange ? this.history.undo() : undefined;
    if (!before) return;
    // The first map always has the same id, so another device may just be storing
    // it. It becomes blank and is not deleted.
    const maps = [...before.maps].map(([id, map]) => [
      id,
      map ?? (id === this.first ? openMap(JSON.stringify({ id, name: "" })) : undefined),
    ] as const);
    this.put(new Map(maps), before.homes);
  }

  private put(maps: Before["maps"], homes?: MapSettings["homes"]): void {
    const kept = new Map(this.kept);
    for (const [id, map] of maps) {
      if (map) kept.set(id, map);
      else kept.delete(id);
      this.dirty.add(id);
    }
    this.kept = kept;
    if (homes) this.homes = homes;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), REST_MS);
  }

  /** The next changes may say what somebody else wrote, so they mark the story or scene, in
   * one save. Undo does not take the mark back. */
  markOutside(): void {
    this.marks = true;
  }

  private async save(drafts: Draft[], marks: boolean): Promise<void> {
    const { data, story } = this;
    if (!marks) return void (await data.saveAll(drafts));
    await inTurnFor(data, story, async () => {
      const home = await data.get<{ drafted_from_outside?: boolean }>(story);
      if (home?.state !== "open") throw new Error("the story cannot be marked");
      const { collection, parent, content } = home;
      const marked = { id: story, collection, parent, content: { ...content, drafted_from_outside: true } };
      await data.saveAll(content.drafted_from_outside ? drafts : [marked, ...drafts]);
    });
  }

  /** Stores all changes now. Whether that worked is in `failed`. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.dirty.size && !this.homes) return this.queue.then(() => {});
    // As they are now, because closing empties the page.
    const { homes, kept, marks } = this;
    const changed = [...this.dirty].map((id) => [id, kept.get(id)] as const);
    return this.inTurn(async () => {
      try {
        const drafts = changed.flatMap(([, map]) => (map ? [this.draftOf(map)] : []));
        if (drafts.length) {
          await this.save(drafts, marks);
          if (marks) this.marks = false;
        }
        for (const { id } of drafts) this.stored.add(id);
        for (const [id, map] of changed) {
          if (map || !this.stored.has(id)) continue;
          await this.data.remove(id);
          this.stored.delete(id);
        }
        if (homes && !(await this.places.saveHomes(homes))) throw new Error("not saved");
        for (const [id, map] of changed) if (this.kept.get(id) === map) this.dirty.delete(id);
        if (this.homes === homes) this.homes = undefined;
        this.failed = false;
      } catch {
        this.failed = !this.isClosed();
      }
    });
  }

  /** Stores a house as it was laid out, with nothing changed. Gives back the id that the
   * map has from now on. */
  private stays(map: string): string {
    const ground = this.ground(map);
    if (!ground.laid_out || !this.canChange || !this.settings) return ground.map;
    const look = ground.look === "painted" ? "drawn" : "painted";
    const steps: MapStep[] = [{ map: { name: null, distance: null, look } }];
    const { maps, houses } = changeMaps(this.story, this.settings, this.all, this.knowing, ground.map, steps);
    const house = maps.find(({ id }) => id === ground.map);
    if (!house) throw new Error("the map cannot be stored");
    const now = { ...this.named(house, houses), look: ground.look };
    this.put(new Map([[now.id, now]]));
    return now.id;
  }

  /**
   * Keeps a picture that belongs to a map, such as one of a thing of one's own on
   * the first. Returns its id, which goes into the map with a step. Needs a
   * connection.
   */
  async savePicture(map: string, bytes: Uint8Array): Promise<string> {
    map = this.stays(map);
    // The server takes a picture only for a record that it has.
    if (!this.stored.has(map) && !this.dirty.has(map)) {
      this.put(new Map([[map, this.kept.get(map) ?? openMap(JSON.stringify({ id: map, name: "" }))]]));
    }
    await this.flush();
    if (this.failed) throw new Error("the map is not saved");
    const picture = await this.data.savePicture(map, bytes);
    const before = this.pictures.get(map) ?? new Set();
    this.pictures.set(map, before.add(picture));
    return picture;
  }

  /** Deletes the pictures that a map stopped showing, now that nobody can undo it. */
  private async tidy(kept: Kept): Promise<void> {
    for (const [id, before] of this.pictures) {
      const map = kept.get(id);
      const used = new Set(map && picturesOf(map));
      if (!map || [...before].every((one) => used.has(one))) continue;
      try {
        // Another device may have added one.
        await this.data.sync();
        const now = await this.data.get<StoryMap>(id);
        if (now?.state !== "open") continue;
        await this.data.keepPictures(id, picturesOf(openMap(JSON.stringify(now.content))));
      } catch {
        // Not connected, or it was changed elsewhere just now. The picture stays, and
        // goes with the map or the next time that one is taken off.
      }
    }
  }

  /** One after another, so that none works with old maps. */
  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }
}

/** A map on which nothing is known yet. */
const blank = (map: string): Ground => ({
  map,
  name: "",
  inside: null,
  somewhere: false,
  laid_out: false,
  cut: false,
  distance: "some_way",
  look: "drawn",
  theme: { from: "", name: "", colours: [], forms: [] },
  floors: [{ id: FIRST_FLOOR, name: "", picture: null }],
  stairs: [],
  spots: [],
  within: [],
  ways: [],
  shapes: [],
  things: [],
  sown: [],
  markers: [],
});
