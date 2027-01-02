import { untrack } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { newPiece } from "../../engine";
import { drawMaps, FIRST_FLOOR, type Knowing, knowingOf, storyMap } from "../../engine/map";
import type { Atlas } from "../../engine/types/Atlas";
import type { Ground } from "../../engine/types/Ground";
import type { GroundShape } from "../../engine/types/GroundShape";
import type { MapArea } from "../../engine/types/MapArea";
import type { MapItem } from "../../engine/types/MapItem";
import type { MapLooks } from "../../engine/types/MapLooks";
import type { MapQuestion } from "../../engine/types/MapQuestion";
import type { MapRefusal } from "../../engine/types/MapRefusal";
import type { MapStep } from "../../engine/types/MapStep";
import type { MapView } from "../../engine/types/MapView";
import type { MapWhere } from "../../engine/types/MapWhere";
import type { NamedPlace } from "../../engine/types/NamedPlace";
import type { ShownPerson } from "../../engine/types/ShownPerson";
import type { MapLook } from "../../protocol/MapLook";
import type { MapOwnThing } from "../../protocol/MapOwnThing";
import type { MapPlace } from "../../protocol/MapPlace";
import type { MapPoint } from "../../protocol/MapPoint";
import type { MapTheme } from "../../protocol/MapTheme";
import type { MapThingKind } from "../../protocol/MapThingKind";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { StoryMap } from "../../protocol/StoryMap";
import { type Laid, ownOf, themeCalled } from "../../ui/ground";
import { themeFor, themeOf } from "../../ui/map-themes";
import type { Brush } from "../../ui/map";
import { Pictures } from "../characters/pictures.svelte";
import { emptyBook } from "../characters/records";
import { peopleIn } from "../chat/scene";
import { peopleOf } from "../chat/sources";
import { Story } from "../chat/story.svelte";
import type { Data, Draft } from "../data";
import { StoryMemory, WITHOUT_AI } from "../memory/memory.svelte";
import { Maps } from "./maps.svelte";
import { type Sowing, sowing } from "./mixes";
import { copied, madeElsewhere, newHere, type Theirs } from "./own/others";
import { hasNoText } from "../characters/whole";
import { isOn, peopleOn } from "./people";
import type { SceneAsStory } from "./scene.svelte";

const plain = (name: string) => name.trim().split(/\s+/).join(" ");
/** A place without a piece. Upper and lower case make no difference. */
const loose = (name: string): MapPlace => `loose:${plain(name).toLowerCase()}`;
const same = (one: string, two: string) => plain(one).toLowerCase() === plain(two).toLowerCase();

/** Why something was not done, for the user. */
const REFUSED: Record<MapRefusal, string> = {
  full: "There is no more room for that on this map.",
  impossible: "That does not fit there.",
  unknown: "That is not on the map any more.",
};

/** What the buttons of the map call something new, until the person names it. */
const APP_NAMED = /^(?:New place|Room)(?: \d+)?$/i;

const TOO_DEEP = "Maps can lie in each other only five deep.";
/** Something that the user may want next, to be offered once. */
export interface Offer {
  text: string;
  label: string;
  take: () => void;
}

/** One of the many that a brush laid is a thing of its own only once somebody changes it. */
export type Picked = MapItem | { laid: Laid };

/** So many things of one's own are stored for a story. */
const MOST_OWN = 60;

/** What a new floor is called. */
const ORDINALS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"];

/** With the rooms and houses that are only on the drawing. */
const allOf = (view: MapView | undefined) => (view ? [...view.places, ...view.drawn] : []);

/** What is different while several people play the story, each in their own browser. */
export interface MapOthers {
  /** Somebody else's story. The map is the host's, and only they change it. */
  readonly guest?: boolean;
  /** What the engine needs beside the story, so that all of them see the same. */
  asked: (
    messages: readonly SavedMessage[],
    people: readonly string[],
  ) => Pick<MapQuestion, "shared_ids" | "shared_seed" | "told" | "players">;
}

/** What a map needs of the story that it belongs to. A scene can stand in for one. */
export type MapStory = Pick<
  Story,
  | "id"
  | "state"
  | "saved"
  | "roleplay"
  | "told"
  | "books"
  | "pieces"
  | "same"
  | "unsure"
  | "persona"
  | "nameOf"
  | "formerNames"
  | "open"
  | "close"
  | "allow"
  | "trySave"
  | "changePiece"
> & {
  /** Nobody walks about in it, and there is nothing to share or to play. */
  readonly isScene?: boolean;
};

type MapMemory = Pick<StoryMemory, "open" | "close" | "knownTo">;

/** One of the user's own, opened only for its map. */
function storyOf(data: Data, id: string): { story: MapStory; memory: MapMemory } {
  const story = new Story(data, id);
  return { story, memory: new StoryMemory({ data, story, ...WITHOUT_AI }) };
}

/** The map of a scene. Nobody remembers anything in one. */
export function sceneMap(data: Data, scene: SceneAsStory): MapPage<SceneAsStory> {
  const memory = { open: () => Promise.resolve(), close: () => {}, knownTo: () => [] };
  return new MapPage(data, scene.id, { story: scene, memory, isNew: true });
}

/** The map of one story, while its page is open: what shows, and what one does to it. */
export class MapPage<S extends MapStory = MapStory> {
  readonly story: S;
  readonly maps: Maps;
  /** Only read here. This page asks no AI for anything. */
  private readonly memory: MapMemory;
  private readonly isOwn: boolean;

  /** Also the places that the persona does not know. Only until the page closes. */
  showHidden = $state(false);
  picked = $state.raw<Picked>();
  /** The next place that is picked gets a way to this one, or loses it. */
  joining = $state.raw<MapPlace>();
  /** The last thing that could not be done. */
  problem = $state<string>();
  offer = $state.raw<Offer>();

  private wanted = $state<string>();
  private lookedAt = $state<string>();

  constructor(
    readonly data: Data,
    id: string,
    /** One that is open already, which whoever opened it closes. One that `isNew` opens
     * and closes with this page. */
    given?: { story: S; memory: MapMemory; isNew?: boolean },
    /** Read again each time, because it can arrive later. */
    private readonly getOthers: () => MapOthers | undefined = () => undefined,
  ) {
    this.pictures = new Pictures(data);
    this.isOwn = !given || !!given.isNew;
    const { story, memory } = given ?? storyOf(data, id);
    this.story = story as S;
    this.memory = memory;
    this.maps = new Maps(data, id, {
      settings: () => this.story.saved?.map,
      same: () => this.story.same,
      knowing: () => {
        const view = this.showHidden ? this.everything : this.known;
        return view ? knowingOf(view) : { places: [], ways: [] };
      },
      isFixed: () => this.others?.guest ?? false,
      saveHomes: (homes) =>
        this.story.trySave([], (now) => ({ ...now, map: { ...now.map, homes } })),
    });
  }

  get others(): MapOthers | undefined {
    return this.getOthers();
  }

  async open(): Promise<void> {
    if (this.isOwn) await this.story.open();
    if (this.story.state !== "open") return;
    await Promise.all([this.maps.open(), this.isOwn ? this.memory.open() : undefined]);
  }

  close(): void {
    this.pictures.close();
    this.maps.close();
    if (!this.isOwn) return;
    this.memory.close();
    this.story.close();
  }

  // The places

  private readonly pieces = $derived.by(() => this.story.books.flatMap(({ pieces }) => pieces));
  /** By id. A place that turned out to be another is under both ids. */
  private readonly lore = $derived.by(() => {
    const lore = new Map(this.pieces.map((one) => [one.id, one]));
    for (const { piece, is } of this.story.same) {
      const other = lore.get(is);
      if (other) lore.set(piece, other);
    }
    return lore;
  });
  /** What the engine works the places and the people out from. */
  question(maps: StoryMap[] = this.maps.all, hidden = false): MapQuestion | undefined {
    const { story, memory } = this;
    const { roleplay } = story;
    const settings = this.maps.settings;
    if (!roleplay || !settings) return undefined;
    const people = story.isScene ? [] : peopleIn(story).map(({ id }) => id);
    return {
      ...this.others?.asked(story.told, people),
      story: story.id,
      persona: roleplay.playing,
      settings,
      maps,
      hidden,
      people: people.map((id) => ({ id, name: story.nameOf({ character: id }) })),
      pieces: this.pieces,
      former_names: story.formerNames(),
      messages: [...story.told],
      ledger: roleplay.ledger,
      memories: memory.knownTo(roleplay.playing),
    };
  }
  /**
   * All of the maps that says which places there are. Painting and moving things
   * leaves it as it is, and then a long story is not read again.
   */
  private readonly named = $derived.by(() =>
    JSON.stringify(
      this.maps.all.map(({ id, inside, spots, within, thought_of, called }) => {
        return [id, inside, spots.map(({ place }) => place), within, thought_of, called];
      }),
    ),
  );
  private view(hidden: boolean): MapView | undefined {
    void this.named;
    const question = this.question(untrack(() => this.maps.all), hidden);
    return question && storyMap(question);
  }
  private readonly known = $derived.by(() => this.view(false));
  /** With hidden places too. */
  private readonly everything = $derived.by(() => this.view(true));
  private readonly places = $derived.by(() => {
    const view = this.showHidden ? this.everything : this.known;
    return new Map(allOf(view).map((one) => [one.id, one]));
  });

  private readonly around = $derived.by((): readonly ShownPerson[] => {
    const { maps, showHidden } = this;
    if (maps.changing) {
      // The ways may be moving just now, so nobody walks along the old ones.
      const people = this.known?.people ?? [];
      return people.map((one) => (one.walk ? { ...one, walk: { ...one.walk, route: null } } : one));
    }
    const question = this.question(maps.all, showHidden);
    return question ? storyMap(question).people : [];
  });
  /** Who is on the map that is looked at, and how many are inside of each place. */
  readonly crowd = $derived.by(() => {
    const { story, ground, maps, around } = this;
    return peopleOn(ground, maps.atlas.maps, around, story.saved?.playing ?? "", (id) => {
      const accent = story.pieces.get(id)?.accent;
      return { name: story.nameOf({ character: id }), ...(accent ? { accent } : {}) };
    });
  });
  private readonly self = $derived.by(() =>
    this.known?.people.find(({ id }) => id === this.story.saved?.playing),
  );
  /** Where the persona is. */
  readonly here = $derived.by((): MapPlace | undefined => this.self?.at ?? undefined);
  /** The same, or the room of that house, if the story named one. */
  readonly room = $derived.by(() => this.self?.room ?? this.here);
  /** Where one can go from there, as far as the persona knows, also on another map. */
  waysFrom(place: MapPlace): MapPlace[] {
    const ways = (this.known?.ways ?? []).filter((way) => way.includes(place));
    return ways.map(([from, to]) => (from === place ? to : from));
  }
  /** The story's time when the persona was last there. Undefined if they never were. */
  lastAt(place: MapPlace): string | undefined {
    return this.places.get(place)?.last_there?.time;
  }

  piece(place: MapPlace): Piece | undefined {
    return place.startsWith("piece:") ? this.lore.get(place.slice("piece:".length)) : undefined;
  }

  nameOf(place: MapPlace): string {
    return this.called(place, this.places.get(place)?.name);
  }
  /** The places that the persona knew before this message, by their names. Whoever names a
   * hidden one by chance must not learn from us that it is there. */
  knownByName(message: string): { place: MapPlace; name: string }[] {
    const question = this.question();
    const messages = question?.messages.filter(({ id }) => id !== message) ?? [];
    const view = question && storyMap({ ...question, messages });
    return allOf(view).map(({ id, name }) => ({ place: id, name: this.called(id, name) }));
  }

  /** By the user's own name for it, or else the one that the engine gives. */
  private called(
    place: MapPlace,
    given: string | undefined,
    atlas: Pick<Atlas, "called"> = this.maps.atlas,
  ): string {
    const own = atlas.called.find((one) => one.place === place)?.name;
    const name = own ?? given;
    if (place.startsWith("piece:")) return name || "A place without a name";
    const small = place.slice("loose:".length);
    if (name && name !== small) return name;
    // The first letter may be more than one unit long.
    const [first = "", ...rest] = small;
    return first.toUpperCase() + rest.join("");
  }

  /** What the persona knows, also while more than that shows. The assistant gets no
   * more, and no name from anywhere else. */
  readonly knows = $derived.by((): Knowing & { names: NamedPlace[] } => {
    const { known } = this;
    if (!known) return { places: [], ways: [], names: [] };
    const names = allOf(known).filter((one) => one.known !== "shown");
    const ids = new Set(names.map(({ id }) => id));
    const { places, ways } = knowingOf(known);
    return {
      places: places
        .filter(({ place }) => ids.has(place))
        .map((one) => (one.near && !ids.has(one.near) ? { ...one, near: null } : one)),
      ways: ways.filter((way) => way.every((place) => ids.has(place))),
      names: names.map(({ id, name }) => ({ place: id, name: this.called(id, name) })),
    };
  });
  /** The others, also by what they are called. */
  readonly unknown = $derived.by((): MapPlace[] => {
    const known = new Set(this.knows.places.map(({ place }) => place));
    const others = allOf(this.everything).filter(({ id }) => !known.has(id));
    const both = others.flatMap(({ id, name }) => [id, loose(this.called(id, name))]);
    return both.filter((one) => !known.has(one));
  });
  private isKnown(place: MapPlace): boolean {
    return this.knows.places.some((one) => one.place === place);
  }

  pictureOf(place: MapPlace): string | null {
    const piece = this.piece(place);
    // A hidden place that the persona has only heard of has a name and nothing else.
    const isOnlyName = piece?.spoiler && this.places.get(place)?.known === "named";
    return isOnlyName && !this.showHidden ? null : (piece?.picture ?? null);
  }

  /** What everybody may read about it. */
  textOf(place: MapPlace): string {
    const shown = this.places.get(place);
    return shown?.summary || shown?.sections.find(({ text }) => text)?.text || "";
  }

  /** Whether the persona knows what is written about it, and not only its name. */
  knowsAbout(place: MapPlace): boolean {
    const known = place.startsWith("piece:") && this.known?.places.find(({ id }) => id === place);
    return !!known && known.known !== "shown" && (!!known.summary || known.sections.length > 0);
  }

  private isTaken(name: string): boolean {
    return (
      allOf(this.everything).some((one) => one.id === loose(name) || same(one.name, name)) ||
      this.maps.atlas.called.some((one) => same(one.name, name)) ||
      [...this.lore.values()].some((piece) => same(piece.name, name))
    );
  }

  private freshName(name: string): string {
    if (!this.isTaken(name)) return name;
    let number = 2;
    while (this.isTaken(`${name} ${number}`)) number += 1;
    return `${name} ${number}`;
  }

  // The map that is looked at

  /** The one on which the persona is, or the one that the story began with. A house that
   * was laid out by itself comes first only with more than one room, and while nothing
   * else is known around it. */
  private readonly home = $derived.by(() => {
    const { room } = this;
    const { maps } = this.maps.atlas;
    const on = (place: MapPlace) => maps.find((map) => isOn(map, place));
    const inner = room && on(room);
    const outer = inner?.laid_out && inner.inside ? on(inner.inside) : undefined;
    const isAround = outer && (outer.spots.length > 1 || inner!.spots.length < 2);
    return (isAround ? outer : inner)?.map;
  });
  readonly ground = $derived.by((): Ground => {
    const { wanted, maps, home } = this;
    const isThere = maps.changing || maps.atlas.maps.some(({ map }) => map === maps.idOf(wanted ?? ""));
    const ground = maps.ground((isThere && wanted) || home || maps.first);
    return { ...ground, theme: { ...ground.theme, from: ground.theme.from || this.guess } };
  });
  get floor(): string {
    const { floors, spots } = this.ground;
    const isThere = floors.some(({ id }) => id === this.lookedAt);
    if (this.lookedAt !== undefined && isThere) return this.lookedAt;
    // Not the lowest one: whoever looks into a house from outside does not begin in the cellar.
    const first = floors.find(({ id }) => id === FIRST_FLOOR) ?? floors[0];
    return spots.find(({ place }) => place === this.room)?.floor ?? first?.id ?? FIRST_FLOOR;
  }
  set floor(floor: string | undefined) {
    this.lookedAt = floor;
  }

  /** By the words of the story. Nothing is stored until the user chooses. */
  private readonly guess = $derived.by(() => {
    const first = (this.known?.places ?? []).slice(0, 4).map(({ name }) => name);
    return themeFor([this.story.saved?.name ?? "", ...first]);
  });
  /** The theme that the app chose by itself, until the user answers or changes the map. */
  get guessed(): string | undefined {
    const { maps, guess, ground } = this;
    const isChosen = !!maps.saved(ground.map) || guess === "plain";
    return isChosen || !ground.spots.length ? undefined : guess;
  }

  /** It has rooms or floors, or it is still blank and inside a place. */
  get isInside(): boolean {
    const { shapes, floors } = this.ground;
    return floors.length > 1 || shapes.some(({ ground }) => ground === "room");
  }

  /**
   * The map that is looked at with only what the persona knows, also while hidden
   * places or everyone shows. Whatever leaves the browser is made from this.
   * Undefined if they do not know this map, or if that cannot be said now.
   */
  toTell(): { ground: Ground; nameOf: (place: MapPlace) => string } | undefined {
    const { knows, maps, story, ground } = this;
    // While a version of the story's own is missing, nobody can say what it hides.
    if (story.unsure || !maps.settings) return undefined;
    const names = new Map(knows.names.map(({ place, name }) => [place, name]));
    const atlas = drawMaps(story.id, maps.settings.seed, maps.all, knows);
    const told = atlas.maps.find(({ map }) => map === ground.map);
    if (!told) return undefined;
    const from = told.theme.from || this.guess;
    return {
      ground: { ...told, theme: { ...told.theme, from } },
      nameOf: (place) => this.called(place, names.get(place), atlas),
    };
  }

  /** The picture of the floor that is looked at. */
  get under(): string | null {
    return this.ground.floors.find(({ id }) => id === this.floor)?.picture ?? null;
  }

  nameOfMap(ground: Ground): string {
    if (ground.somewhere) return "Somewhere";
    if (ground.name) return ground.name;
    return ground.inside ? this.nameOf(ground.inside) : this.story.saved?.name || "The map";
  }

  /** From the largest map down to this one. */
  readonly trail = $derived.by(() => {
    const line: { id: string; name: string }[] = [];
    for (let at: Ground | undefined = this.ground; at && line.length < 9; ) {
      line.unshift({ id: at.map, name: this.nameOfMap(at) });
      const { inside }: Ground = at;
      at = inside ? this.maps.atlas.maps.find((map) => isOn(map, inside)) : undefined;
    }
    return line;
  });

  visit(map: string): void {
    this.wanted = map;
    this.lookedAt = undefined;
    this.picked = this.joining = undefined;
  }

  /** The map of a place, if anything on it is known. */
  mapIn(place: MapPlace): Ground | undefined {
    return this.maps.atlas.maps.find(({ inside }) => inside === place);
  }

  // Changing it

  begin(): void {
    // Where one is stays where one is, also when a smaller map becomes blank.
    this.wanted = this.ground.map;
    this.maps.changing = true;
  }

  finish(): void {
    this.maps.changing = false;
    this.picked = this.joining = this.belongs = undefined;
    void this.maps.flush();
  }

  undo(): void {
    this.picked = this.joining = undefined;
    const map = this.ground.map;
    const around = this.trail.at(-2)?.id;
    this.maps.undo();
    // The map of a house that is gone with it would only be blank.
    const { maps } = this.maps.atlas;
    if (around && !maps.some((one) => one.map === this.maps.idOf(map))) this.visit(around);
  }

  /** Whether all of it was done. If not, `problem` says why. */
  take(steps: MapStep[], stroke?: string, map = this.ground.map, why: Partial<typeof REFUSED> = {}): boolean {
    const [refused] = this.maps.change(map, steps, stroke, this.guess);
    this.problem = refused && (why[refused[1]] ?? REFUSED[refused[1]]);
    return !refused;
  }

  /** Everything comes closer together, so that there is more around it. */
  makeRoom(): boolean {
    this.offer = undefined;
    return this.take(["make_room"], undefined, undefined, {
      impossible: "There is a picture under this map, so it keeps its size.",
      full: "This map is as large as it can be. A place can have a map of its own for more.",
    });
  }

  /** What `take` would store. */
  toStore(steps: MapStep[], map: string): Draft[] {
    return this.maps.toStore(map, steps, this.guess);
  }

  /** Next to whatever is picked, or where there is room. */
  private get near(): MapWhere {
    return this.picked && !("laid" in this.picked) ? { beside: this.picked } : "anywhere";
  }

  addPlace(): void {
    const place = loose(this.freshName("New place"));
    const added = this.take([{ place: { place, at: this.near, floor: this.floor } }]);
    if (added) this.picked = { place };
  }

  addRooms(count: number): void {
    const { floor } = this;
    const steps: MapStep[] = [];
    let at = this.near;
    let first: MapItem | undefined;
    for (let number = 1; steps.length < count; number++) {
      const place = loose(`Room ${number}`);
      if (this.isTaken(`Room ${number}`)) continue;
      const id = crypto.randomUUID();
      steps.push({ ground: { id, ground: "room", size: "usual", place, at, floor } });
      at = { beside: { place } };
      first ??= { place };
    }
    this.take(steps);
    if (isThere(this.maps.ground(this.ground.map), first)) this.picked = first;
  }

  /** A part of a room that lies higher. */
  addPlatform(): void {
    const { floor, ground } = this;
    const rooms = ground.shapes.filter((one) => one.ground === "room" && one.floor === floor);
    const { picked } = this;
    const room =
      rooms.find(({ id, belongs }) =>
        picked && "place" in picked
          ? belongs === picked.place
          : picked && "shape" in picked && id === picked.shape,
      ) ?? rooms[0];
    if (!room) return void (this.problem = "Add a room first. A platform stands in a room.");
    const item = { shape: crypto.randomUUID() };
    const at = { in: { shape: room.id } };
    const added = this.take([
      { ground: { id: item.shape, ground: "ground", size: "small", place: null, at, floor } },
      { look: { item, looks: { height: 2 } } },
    ]);
    if (added) this.picked = item;
  }

  addStairs(): void {
    const { floor, ground } = this;
    const at = ground.floors.findIndex(({ id }) => id === floor);
    const other = ground.floors[at + 1] ?? ground.floors[at - 1];
    if (!other) {
      return void (this.problem = "Stairs need a second floor. “Floor” makes one.");
    }
    const stairs = crypto.randomUUID();
    const added = this.take([
      { stairs: { id: stairs, kind: "stairs", at: this.near, floors: [floor, other.id] } },
    ]);
    if (added) this.picked = { stairs };
  }

  addFloor(where: "above" | "below"): void {
    const { floors } = this.ground;
    const above = where === "above";
    const beside = (above ? floors.at(-1) : floors[0])?.id ?? FIRST_FLOOR;
    const names = floors.map((floor) => floor.name);
    const wanted = above ? ORDINALS.map((one) => `${one} floor`) : ["Cellar", "Second cellar"];
    const name = wanted.find((one) => !names.includes(one)) ?? "";
    const id = crypto.randomUUID();
    if (!this.take([{ floor: { id, name, beside, above } }])) return;
    this.picked = undefined;
    this.lookedAt = id;
  }

  addThing(thing: MapThingKind, form: string): void {
    const id = crypto.randomUUID();
    const added = this.take([{ thing: { id, thing, form, at: this.near, floor: this.floor } }]);
    if (added) this.picked = { thing: id };
  }

  addMarker(sign: string): void {
    const marker = crypto.randomUUID();
    const added = this.take([{ marker: { id: marker, sign, at: this.near, floor: this.floor } }]);
    if (added) this.picked = { marker };
  }

  // Painting

  /** What the brush can hold on this map. */
  readonly sowing = $derived.by((): Sowing => {
    const kept = this.maps.saved(this.maps.first)?.brushes ?? [];
    const { theme } = this.ground;
    const from = themeCalled(theme.from);
    return sowing(themeOf(from, ownOf(theme)), from, kept, this.made, this.addresses);
  });
  /** A hidden place to which everything belongs that is painted now, so that it is as hidden. */
  belongs = $state.raw<MapPlace>();

  beginPainting(): void {
    const { picked } = this;
    const place = picked && "place" in picked ? picked.place : undefined;
    this.belongs = place && !this.isKnown(place) ? place : undefined;
    this.picked = undefined;
  }

  /** To what a brush there belongs. Around a hidden place it would show where that is. */
  secretOf(area: MapArea): MapPlace | undefined {
    if (this.belongs || typeof area === "string") return this.belongs;
    const placeOf = (item: MapItem) => {
      if ("place" in item) return item.place;
      return "shape" in item ? this.ground.shapes.find(({ id }) => id === item.shape)?.belongs : undefined;
    };
    const places =
      "around" in area
        ? [placeOf(area.around)]
        : "in" in area
          ? [placeOf(area.in)]
          : "between" in area
            ? area.between.map(placeOf)
            : "along" in area
              ? area.along
              : [];
    return places.find((place) => place && !this.isKnown(place)) ?? undefined;
  }

  /** The step that a brush makes there. */
  private brushed(id: string, area: MapArea, brush: Brush): MapStep {
    const { hold, mix, apart, alike, ground, colour, wipe } = brush;
    const [floor, belongs] = [this.floor, this.secretOf(area) ?? null];
    if (hold === "things") {
      if (wipe) return { clear: { area, floor } };
      return { scatter: { id, mix: this.sowing.stored(mix), area, apart, alike, floor, belongs } };
    }
    const paint =
      hold === "colour"
        ? { ground: null, form: "", colour: wipe ? "" : colour, wipe }
        : { ground, form: "", colour: "", wipe };
    return { paint: { id, paint, area, floor, belongs } };
  }

  private busyUntil = 0;
  /** One stroke of a finger. Things are laid while it moves, as often as the device manages. */
  paint(points: MapPoint[], width: number, brush: Brush, { key, done }: { key: string; done: boolean }): void {
    const began = performance.now();
    if (!done && (brush.hold !== "things" || began < this.busyUntil)) return;
    const { problem } = this;
    this.take([this.brushed(key, { stroke: { points, width } }, brush)], key);
    // It says once that the map is full, and not with every movement.
    if (!done) this.problem = problem;
    void this.ground;
    const now = performance.now();
    this.busyUntil = now + (now - began) * 2;
  }

  /** The same without a finger. Whether anything changed. */
  paintThere(area: MapArea, brush: Brush): boolean {
    const before = this.maps.all;
    return this.take([this.brushed(crypto.randomUUID(), area, brush)]) && this.maps.all !== before;
  }

  keepMix(name: string, mix: Brush["mix"]): void {
    this.take([{ brush: { id: crypto.randomUUID(), name: plain(name), mix: this.sowing.stored(mix) } }]);
  }

  forgetMix(id: string): void {
    this.take([{ take_off_brush: id }]);
  }

  // Things of one's own

  /** All that the user made for the maps of this story, wherever they stand. */
  readonly made = $derived.by(() => this.maps.saved(this.maps.first)?.own ?? []);
  private readonly pictures: Pictures;
  private readonly pictured = $derived.by(() =>
    this.made.flatMap(({ made }) => ("picture" in made ? made.picture : [])),
  );
  /** Where their pictures are, by the id of each, once it is there. */
  readonly addresses = $derived.by(() =>
    Object.fromEntries(
      [...this.pictured, ...this.shownElsewhere].flatMap((id) => {
        const src = this.pictures.get(id);
        return src ? [[id, src]] : [];
      }),
    ),
  );
  loadPictures(): void {
    for (const id of this.pictured) this.pictures.want(id);
  }

  /**
   * Keeps something that the user made. If it was kept before, all that stand on the
   * maps change with it. What is at `where` becomes one of these, "new" puts one down,
   * and "sign" a sign with its picture.
   */
  keepOwn(own: MapOwnThing, where?: MapItem | "new" | "sign"): boolean {
    if (!this.hasRoomFor(own)) return false;
    const [item, more] = this.putting(own.id, where);
    const isKept = this.take([{ own }, ...more]);
    if (isKept && item) this.picked = item;
    return isKept;
  }
  private hasRoomFor({ id }: MapOwnThing): boolean {
    if (this.made.length < MOST_OWN || this.made.some((one) => one.id === id)) return true;
    this.problem = `A story has room for ${MOST_OWN} things of your own. Take one away first.`;
    return false;
  }
  /** What puts it there, and what is picked then. */
  private putting(own: string, where?: MapItem | "new" | "sign"): [MapItem | undefined, MapStep[]] {
    const [id, thing] = [crypto.randomUUID(), { own }];
    const spot = { at: this.near, floor: this.floor };
    if (!where) return [undefined, []];
    if (where === "new") return [{ thing: id }, [{ thing: { id, thing, form: "", ...spot } }]];
    if (where === "sign") {
      const item = { marker: id };
      return [item, [{ marker: { id, sign: "pin", ...spot } }, { look: { item, looks: { own } } }]];
    }
    // Its colour is one of those that the user chose now.
    const looks = "marker" in where ? { own } : { thing, form: "", colour: "" };
    return [where, [{ look: { item: where, looks } }]];
  }

  /** Those that stand on a map become plain marks. */
  forgetOwn(id: string): void {
    this.take([{ take_off_own: id }]);
  }

  /** A picture that the user made, as a sign for themselves. */
  addOwnMarker(own: string): void {
    const [item, steps] = this.putting(own, "sign");
    if (this.take(steps)) this.picked = item;
  }

  // From the other stories

  private found = $state.raw<readonly Theirs[]>([]);
  private shownElsewhere = $state.raw<readonly string[]>([]);
  /** The copies that were made here, by the id of what they are copies of. */
  private readonly copies = new SvelteMap<string, string>();
  /** What the user made for other stories and does not have in this one. */
  readonly elsewhere = $derived.by(() => {
    const isHere = ({ key }: Theirs) => this.made.some(({ id }) => id === this.copies.get(key));
    return newHere(this.found, this.made).filter((one) => !isHere(one));
  });

  /** When the stories cannot be read just now, there is nothing to offer. */
  async lookElsewhere(): Promise<void> {
    this.found = await madeElsewhere(this.data, this.story.id).catch(() => []);
  }
  /** Fetches the pictures of those that show. */
  showElsewhere(theirs: readonly Theirs[]): void {
    const shown = theirs.flatMap(({ own: { made } }) => ("picture" in made ? made.picture : []));
    this.shownElsewhere = shown;
    for (const id of shown) this.pictures.want(id);
  }

  /** Puts a copy of it on this map, or a sign with its picture. */
  async copyFrom({ key, own }: Theirs, where: "new" | "sign"): Promise<void> {
    if (!this.hasRoomFor(own)) return;
    try {
      const copies = await copied([own], {
        there: this.made,
        load: (picture) => this.data.loadPicture(picture),
        keep: (bytes) => this.maps.savePicture(this.maps.first, bytes),
      });
      const copy = copies.get(own.id)!;
      if (this.keepOwn(copy, where)) this.copies.set(key, copy.id);
    } catch {
      if (this.maps.isClosed()) return;
      this.problem = "The picture could not be copied. Look whether you are connected, and try again.";
    }
  }

  /** What is picked, and what has to happen first in the same step of Undo. */
  private own(item: Picked): [MapItem, MapStep[]] {
    if (!("laid" in item)) return [item, []];
    const id = crypto.randomUUID();
    return [{ thing: id }, [{ lift: { ...item.laid, id } }]];
  }

  /** The same thing as one that can be changed. */
  lift(item: Picked): MapItem | undefined {
    const [own, steps] = this.own(item);
    if (steps.length && !this.take(steps)) return undefined;
    this.picked = own;
    return own;
  }

  move(item: Picked, to: MapPoint, isPast = false): void {
    const [own, steps] = this.own(item);
    const { shapes, spots, floors } = this.ground;
    const walls = areaOf(this.wallsOf(own));
    const was = "place" in own ? spots.find(({ place }) => place === own.place)?.at : undefined;
    // Its walls can reach the edge while the middle of it is still far from there.
    const isAtEdge = walls && was && [0, 1].some((way) => {
      const by = to[way]! - was[way]!;
      return walls.from[way]! + by < 0 || walls.to[way]! + by > EDGE;
    });
    const floor = floors.length > 1 ? this.floor : floors[0]?.id;
    const onto = shapes.find((one) => {
      const isHouse = one.belongs && one.ground === "building" && one.floor === floor;
      return isHouse && !("place" in own && one.belongs === own.place) && isIn(to, areaOf(one));
    })?.belongs;
    const isDone = this.take([...steps, { move: { item: own, to: { exactly: to } } }]);
    if (isDone) this.picked = own;
    if (isPast || isAtEdge) this.offerRoom();
    else if (isDone && onto && "place" in own) {
      const { place } = own;
      this.offer = {
        text: `${this.nameOf(place)} stands beside ${this.nameOf(onto)}.`,
        label: "Put it inside",
        take: () => this.carry(place, { inside: onto }),
      };
    }
  }
  private offerRoom(): void {
    this.problem = undefined;
    this.offer = { text: "This is the edge of the map.", label: "Make room", take: () => this.makeRoom() };
  }
  /** The walls of a place, or a room that nobody named. */
  private wallsOf(item: MapItem): GroundShape | undefined {
    return this.ground.shapes.find(({ id, belongs, ground }) => {
      if ("shape" in item) return id === item.shape;
      return "place" in item && belongs === item.place && (ground === "building" || ground === "room");
    });
  }

  stretch(shape: string, wide: number, high: number): void {
    const area = areaOf(this.wallsOf({ shape }));
    this.take([{ stretch: { shape, wide, high } }]);
    if (area && (area.from[0] + wide > EDGE || area.from[1] + high > EDGE)) this.offerRoom();
  }

  look(item: MapItem, looks: MapLooks, stroke?: string): boolean {
    return this.take([{ look: { item, looks } }], stroke);
  }

  takeOff(item: Picked): void {
    const [own, steps] = this.own(item);
    if (this.take([...steps, { take_off: { item: own } }])) this.picked = undefined;
  }

  copy(item: Picked): void {
    const [own, steps] = this.own(item);
    const id = crypto.randomUUID();
    if (this.take([...steps, { copy: { item: own, id } }])) this.picked = renamed(own, id);
  }

  /** A place in the spot of a thing. */
  makePlace(item: Picked): void {
    const [own, steps] = this.own(item);
    const thing = "thing" in own && this.ground.things.find(({ id }) => id === own.thing);
    const at = "laid" in item ? item.laid.at : thing && thing.at;
    if (!at) return;
    const place = loose(this.freshName("New place"));
    const added = this.take([
      ...steps,
      { take_off: { item: own } },
      { place: { place, at: { exactly: at }, floor: this.floor } },
    ]);
    if (added) this.picked = { place };
  }

  /** Known places that the user took off this map. */
  readonly leftOff = $derived.by((): MapPlace[] => {
    const known = new Set(this.maps.knowing.places.map(({ place }) => place));
    return (this.maps.saved(this.ground.map)?.left_off ?? []).filter((one) => known.has(one));
  });

  putBack(place: MapPlace): void {
    this.take([{ place: { place, at: "anywhere", floor: this.floor } }]);
  }

  nameMap(name: string): void {
    this.take([{ map: { name: plain(name), distance: null, look: null } }]);
  }

  /** Shows where people really are. It changes this screen and nothing that an AI is told. */
  async showEveryone(everyone: boolean): Promise<void> {
    const isSaved = await this.story.trySave([], (now) => ({ ...now, map: { ...now.map, everyone } }));
    if (!isSaved) this.problem = "That could not be saved on this device.";
  }

  /** What a person's usual place can be: all that the persona knows, on any map. */
  readonly haunts = $derived.by((): MapPlace[] => {
    const { maps } = this.maps.atlas;
    const drawn = new Set(this.known?.drawn.map(({ id }) => id));
    const places = [...this.places.keys()].filter(
      (place) => !drawn.has(place) && maps.some((map) => isOn(map, place)),
    );
    return places.sort((one, two) => this.nameOf(one).localeCompare(this.nameOf(two)));
  });
  /** By person, where they go when nothing else is going on. */
  readonly homes = $derived.by((): ReadonlyMap<string, MapPlace> => {
    const homes = this.maps.settings?.homes ?? [];
    return new Map(homes.map(({ who, place }) => [who, place]));
  });
  setHome(who: string, place: MapPlace | undefined): void {
    const { roleplay } = this.story;
    if (!roleplay || this.homes.get(who) === place) return;
    // Whoever left the story needs none.
    const here = new Set(peopleOf(roleplay));
    const others = [...this.homes].flatMap(([one, at]) =>
      one !== who && here.has(one) ? [{ who: one, place: at }] : [],
    );
    this.maps.settle(place ? [...others, { who, place }] : others);
  }

  /** Nobody notes where people are heading, so they stay where they were last seen. */
  get isStill(): boolean {
    return this.story.saved?.ledger.runs === "off";
  }

  /** Whether this story has a map at all. */
  async turn(on: boolean): Promise<void> {
    const isSaved = await this.story.trySave([], (now) => ({ ...now, map: { ...now.map, on } }));
    if (!isSaved) this.problem = "That could not be saved on this device.";
  }

  /** Makes a way between two places, or takes it away. */
  join(from: MapPlace, to: MapPlace): void {
    const { ways } = this.ground;
    const isWay = ways.some((way) => [way.from, way.to].every((one) => one === from || one === to));
    this.take([isWay ? { part: { from, to } } : { join: { from, to, bends: [] } }]);
  }

  /** Flat or in three dimensions. Whoever may not change the map sees it so until they leave. */
  setLook(look: MapLook): void {
    if (this.maps.canChange) this.take([{ map: { name: null, distance: null, look } }]);
    else this.lookOnly = look;
  }
  lookOnly = $state<MapLook>();
  readonly drawnAs = $derived(this.lookOnly ?? this.ground.look);

  setTheme(theme: MapTheme, stroke?: string): void {
    this.take([{ theme }], stroke);
  }

  /** What a place is called. The name of a piece changes in the whole story. */
  async rename(place: MapPlace, wanted: string): Promise<void> {
    const name = plain(wanted);
    if (!name || name === this.nameOf(place)) return;
    if (!same(name, this.nameOf(place)) && this.isTaken(name)) {
      return void (this.problem = "Another place has that name already.");
    }
    const piece = this.piece(place);
    if (piece) return this.savePiece(piece.id, (now) => ({ ...now, name }));
    const how = allOf(this.known).find(({ id }) => id === place)?.known;
    const isFromStory = how === "named" || how === "visited";
    if (!same(name, this.nameOf(place)) && isFromStory) {
      return void (this.problem =
        "The story calls it that. Make it a place of this story first, then give it another name.");
    }
    if (this.look({ place }, { name })) this.picked = { place: loose(name) };
  }

  /** Begins a map of a place, or goes on with the one that it has. */
  makeMap(place: MapPlace): void {
    // One that was laid out by itself is there before it is saved.
    const drawn = this.mapIn(place)?.map;
    const own = this.maps.all.find(({ inside }) => inside === place)?.id;
    const map = own ?? drawn ?? crypto.randomUUID();
    this.begin();
    if (map !== drawn && !this.maps.saved(map)) {
      const isMade = this.take([{ map_of: { place, id: map, name: "" } }], undefined, undefined, { impossible: TOO_DEEP });
      if (!isMade) return;
    }
    this.visit(map);
  }

  /**
   * Takes a place to another map, or into a place that may have no map yet. Its rooms and
   * whoever is there go along. A building outdoors is a room indoors, and the other way.
   */
  carry(place: MapPlace, to: { map: string } | { inside: MapPlace }): boolean {
    this.offer = undefined;
    const from = this.ground;
    const steps: MapStep[] = [];
    let map = "map" in to ? to.map : (this.mapIn(to.inside)?.map ?? this.maps.all.find(({ inside }) => inside === to.inside)?.id);
    if (map === undefined) {
      map = crypto.randomUUID();
      steps.push({ map_of: { place: (to as { inside: MapPlace }).inside, id: map, name: "" } });
    }
    const there = this.maps.ground(map);
    const isIndoors = ("inside" in to || !!there.inside) && !there.shapes.some(({ ground }) => ground === "building");
    const floor = (there.floors.find(({ id }) => id === FIRST_FLOOR) ?? there.floors[0])?.id ?? FIRST_FLOOR;
    const at: MapWhere = from.inside && isOn(there, from.inside) ? { beside: { place: from.inside } } : "anywhere";
    const walls = isIndoors ? "room" : this.wallsOf({ place }) ? "building" : null;
    steps.push({ carry: { place, to: map, at, floor, walls, size: null, id: crypto.randomUUID() } });
    if (!this.take(steps, undefined, undefined, { impossible: TOO_DEEP, full: "There is no room for it there." })) return false;
    this.visit(this.maps.idOf(map));
    this.floor = this.ground.spots.find((one) => one.place === place)?.floor;
    this.picked = { place };
    return true;
  }

  /** Puts a larger map around this one, on which it lies in a place. */
  putAround(name: string): void {
    const map = crypto.randomUUID();
    const place = loose(name);
    if (this.isTaken(name)) return void (this.problem = "Another place has that name already.");
    const around: MapStep[] = [
      { around: { place, id: map, name: "" } },
      { look: { item: { place }, looks: { name: plain(name) } } },
    ];
    this.begin();
    if (this.take(around)) this.visit(map);
  }

  /** Makes a piece of the story out of a place that so far only has a name. */
  async makePiece(place: MapPlace): Promise<string | undefined> {
    const { saved } = this.story;
    if (!saved || !place.startsWith("loose:")) return undefined;
    const name = this.nameOf(place);
    const piece = newPiece({ built_in: "place" }, []);
    // The story goes on calling it that, also if the user gives it another name.
    const words = { ...piece.usage.words, any: [name] };
    // Someone who saw it only with "Show hidden places" on must not know it from now on.
    const content = { ...piece, name, spoiler: !this.isKnown(place), usage: { ...piece.usage, words } };
    const drafts: Draft[] = [];
    // One that was deleted has no name, and takes nothing more.
    const isThere = (id: string) => this.story.books.some(({ book }) => book.id === id && book.name);
    let book = saved.books.find(isThere);
    if (!book) {
      const made = { ...emptyBook(), name: saved.name || "Lore", for_story: true };
      book = made.id;
      drafts.push({ id: book, collection: "lorebook", parent: null, content: made });
    }
    const parent = book;
    drafts.push({ id: piece.id, collection: "lore", parent, content });
    try {
      await this.data.saveAll(drafts);
    } catch {
      this.problem = "That could not be saved on this device.";
      return undefined;
    }
    if (!saved.books.includes(parent)) {
      const isSaved = await this.story.trySave([], (now) => ({
        ...now,
        books: [...now.books, parent],
      }));
      if (!isSaved) return undefined;
    }
    this.become(place, piece.id);
    return piece.id;
  }
  private become(place: MapPlace, piece: string): void {
    const map = this.maps.all.find((one) => isOn(one, place));
    // Where nobody put it on a map, its name leads from one to the other.
    if (map) this.take([{ become: { place, now: `piece:${piece}` } }], undefined, map.id);
  }
  /** The same, of a page that was made elsewhere. */
  async becomes(place: MapPlace, piece: string): Promise<void> {
    this.become(place, piece);
    await this.maps.flush();
    if (this.maps.failed) throw new Error("the map is not saved");
  }

  /** See `OpenMap`. Nothing that is hidden from the persona is named, and it does not count
   * either. A place whose page says anything, for whomever, is not one of them. */
  readonly undescribed = $derived.by((): { place: MapPlace; name: string }[] => {
    const { known, maps, story } = this;
    if (!known || story.unsure || !maps.canChange || !maps.settings?.on) return [];
    const plain = new Set(maps.saved(maps.first)?.plain_left ?? []);
    const pages = [...this.lore.values()];
    const all = this.knows.names.filter(({ place, name }) => {
      if (APP_NAMED.test(name) || !maps.atlas.maps.some((map) => isOn(map, place))) return false;
      // A room is named with its house. A page for “Kitchen” would be one for every kitchen.
      if (place.startsWith("loose:")) return place === loose(name) && !plain.has(place) && !pages.some((one) => same(one.name, name));
      const page = this.piece(place);
      return !!page && hasNoText(page);
    });
    // Where somebody is comes first, and then what was named last.
    const people = known.people.filter(({ shown }) => !shown);
    const isBusy = ({ place }: NamedPlace) => people.some(({ at, room }) => at === place || room === place);
    return [...all].reverse().sort((one, two) => Number(isBusy(two)) - Number(isBusy(one)));
  });

  private async savePiece(id: string, change: (now: Piece) => Piece): Promise<void> {
    try {
      await this.story.changePiece(id, change);
    } catch {
      this.problem = "That could not be saved on this device.";
    }
  }
}

const isThere = ({ spots }: Ground, item: MapItem | undefined) =>
  item !== undefined && "place" in item && spots.some(({ place }) => place === item.place);

/** The numbers on a map end there. */
const EDGE = 4095;
function areaOf(shape: GroundShape | undefined): { from: MapPoint; to: MapPoint } | undefined {
  const points = shape?.edges.flat() ?? [];
  if (!points.length) return undefined;
  const [across, down] = [points.map(([x]) => x), points.map(([, y]) => y)];
  return { from: [Math.min(...across), Math.min(...down)], to: [Math.max(...across), Math.max(...down)] };
}
const isIn = ([x, y]: MapPoint, area: ReturnType<typeof areaOf>) =>
  !!area && x >= area.from[0] && x <= area.to[0] && y >= area.from[1] && y <= area.to[1];

/** The same kind of thing with another id. */
function renamed(item: MapItem, id: string): MapItem {
  if ("shape" in item) return { shape: id };
  if ("thing" in item) return { thing: id };
  return "stairs" in item ? { stairs: id } : { marker: id };
}
