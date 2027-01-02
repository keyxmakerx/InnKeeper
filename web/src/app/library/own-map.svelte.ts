import type { WholeMaps } from "../../engine/map";
import { openMap } from "../../engine/saved";
import type { MapOffer } from "../../engine/types/MapOffer";
import type { MapPick } from "../../engine/types/MapPick";
import type { OfferedName } from "../../engine/types/OfferedName";
import type { MapPlace } from "../../protocol/MapPlace";
import type { Piece } from "../../protocol/Piece";
import type { PublicStory } from "../../protocol/PublicStory";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { StoryMap } from "../../protocol/StoryMap";
import type { Data } from "../data";
import type { Story } from "../chat/story.svelte";
import { MapPage, type MapStory, sceneMap } from "../map/page.svelte";
import { SceneAsStory } from "../map/scene.svelte";
import { mapsOf } from "./lines";

/** The maps of one of the user's stories or scenes, with the hidden places too, for
    taking one out of it or putting one in. Changes nothing. */
export class OwnMaps {
  private readonly page: MapPage<MapStory>;
  /** What only a story that is played has. */
  private readonly played?: Story;

  constructor(
    data: Data,
    readonly story: string,
    isScene = false,
  ) {
    if (isScene) this.page = sceneMap(data, new SceneAsStory(data, story));
    else {
      const page = new MapPage<Story>(data, story);
      this.page = page;
      this.played = page.story;
    }
    this.page.showHidden = true;
  }

  open(): Promise<void> {
    return this.page.open();
  }
  close(): void {
    this.page.close();
  }

  get saved(): SavedRoleplay | undefined {
    return this.page.story.saved;
  }
  /** False if one of the maps does not open. Then nothing can be added either. */
  get canChange(): boolean {
    return this.page.maps.canChange;
  }
  get first(): string {
    return this.page.maps.first;
  }
  /** As they are stored now. */
  get stored(): StoryMap[] {
    return this.page.maps.all;
  }
  readonly places: MapPlace[] = $derived.by(() => this.page.maps.knowing.places.map(({ place }) => place));

  /** Those that have something on them. */
  readonly maps = $derived.by(() =>
    this.page.maps.atlas.maps.map((ground) => ({ id: ground.map, name: this.page.nameOfMap(ground) })),
  );

  get isOpen(): boolean {
    const { maps, story } = this.page;
    return story.state === "open" && !!maps.settings && maps.state !== "opening" && maps.state !== "closed";
  }
  /** Why nothing may be taken out of this story, though it is open. */
  get why(): string | undefined {
    const { story } = this.page;
    if (!this.isOpen || !story.unsure) return undefined;
    return this.played?.arriving
      ? "This story is still arriving on this device. Try again in a moment."
      : "Something that was changed in this story does not open here, and what you hid could show without it. Open the story to see what can be done.";
  }
  /** Places whose text an AI has added to or put together, out of this story. */
  readonly written: ReadonlySet<string> = $derived.by(() => {
    const { own, same } = this.played ?? { own: [], same: [] };
    const is = new Map(same.map(({ piece, is }) => [piece, is]));
    const ais = own.filter(({ by, now, state }) => by === "ai" && !("short" in now) && state !== "waits");
    return new Set(ais.map(({ piece }) => `piece:${is.get(piece) ?? piece}`));
  });

  /** Places that only somebody who is a spoiler brings along, with their lorebook. Nothing on
      the place itself says so. */
  readonly secret: ReadonlySet<string> = $derived.by(() => {
    const { story } = this.page;
    const { saved } = story;
    if (!saved) return new Set<string>();
    const people = [...story.pieces.values()];
    // Lore of a story alone is in a book with the story's id.
    const open = new Set([this.story, ...saved.books, ...people.flatMap(({ spoiler, voice }) => (spoiler ? [] : (voice?.books ?? [])))]);
    const theirs = story.books.filter(({ book }) => !open.has(book.id));
    return new Set(theirs.flatMap(({ pieces }) => pieces.map(({ id }) => `piece:${id}`)));
  });

  /** Everything as it is in this story, for the engine to pick from. Undefined until it is
      open, and while nobody can say what the user has hidden in it. */
  readonly whole = $derived.by((): WholeMaps | undefined => {
    const { page, first } = this;
    const { maps, story } = page;
    const settings = maps.settings;
    if (!this.isOpen || !settings || story.unsure) return undefined;
    // The engine knows a place that only the story named without its capitals.
    const known = new Set(maps.all.flatMap(({ called }) => called.map(({ place }) => place)));
    const called = maps.knowing.places
      .filter(({ place }) => place.startsWith("loose:") && !known.has(place))
      .map(({ place }) => ({ place, name: page.nameOf(place) }));
    const blank = openMap(JSON.stringify({ id: first, name: "" }));
    const stored = maps.all.some(({ id }) => id === first) ? maps.all : [blank, ...maps.all];
    return {
      story: this.story,
      seed: settings.seed,
      maps: stored.map((map) => (map.id === first ? { ...map, called: [...map.called, ...called] } : map)),
      places: maps.knowing.places,
      ways: maps.knowing.ways,
      pieces: (this.played?.given() ?? story.books).flatMap(({ pieces }): readonly Piece[] => pieces),
    };
  });

  /** The largest map around this one. */
  around(map: string): string {
    const { maps } = this.page.maps.atlas;
    const seen = new Set<string>();
    for (let at = map; !seen.has(at); ) {
      seen.add(at);
      const inside = maps.find((one) => one.map === at)?.inside;
      const has = (one: { place: MapPlace }) => one.place === inside;
      const outer = inside && maps.find(({ spots, within }) => spots.some(has) || within.some(has));
      if (!outer) return at;
      at = outer.map;
    }
    return map;
  }

  /** The look that this map shows in, also while the app only guesses it. */
  lookOf(map: string): string {
    const { page } = this;
    if (page.ground.map !== map) page.visit(map);
    return page.ground.theme.from;
  }
}

/** What goes along until the user picks: all that is theirs, or, for a story of
    their own, everything but what only the story shows or wrote. */
export function usualPick(
  offer: MapOffer,
  map: string,
  forOwn = false,
  /** Those whose texts are for the user to pick, see `OwnMaps`. */
  written: ReadonlySet<string> = new Set(),
  /** Those that would tell of somebody who is a spoiler, see `OwnMaps`. */
  secret: ReadonlySet<string> = new Set(),
): MapPick {
  const goes = offer.places.filter(
    ({ place, source }) => forOwn ? source !== "story" : source === "own" && !secret.has(place),
  );
  const places = goes.map(({ place }) => place);
  const has = new Set(places);
  return {
    map,
    inner: forOwn
      ? offer.maps.filter(({ map: one, inside }) => one !== map && inside && has.has(inside)).map(({ map }) => map)
      : [],
    places,
    texts: forOwn ? goes.filter(({ place, has_text }) => has_text && !written.has(place)).map(({ place }) => place) : [],
    ways: offer.ways
      .filter(({ drawn, between: [from, to] }) => drawn && has.has(from) && has.has(to))
      .map(({ between }) => between),
    // Names have ticks of their own, and start without one in the library.
    names: forOwn ? offer.names.map(nameKey) : [],
    pictures: forOwn ? offer.maps.flatMap(({ pictures }) => pictures.map(({ id }) => id)) : [],
  };
}

/** What goes along with a scene until the user picks: all places that are theirs, with the
    maps inside. What only an AI may have named is for them to pick, as are names, and what
    would tell of somebody who is a spoiler, see `OwnMaps.secret`. */
export function scenePick(
  offer: MapOffer,
  map: string,
  secret: ReadonlySet<string> = new Set(),
  /** It was played, so a way that nobody drew can say where somebody went. */
  played = false,
): MapPick {
  const maps = new Set([map]);
  const has = new Set<MapPlace>();
  // The outer ones come first.
  for (const one of offer.maps) {
    if (one.inside && has.has(one.inside)) maps.add(one.map);
    if (!maps.has(one.map)) continue;
    for (const { place, map: on, source, in_spoiler } of offer.places) {
      if (on === one.map && source === "own" && !in_spoiler && !secret.has(place)) has.add(place);
    }
  }
  return {
    map,
    inner: [...maps].filter((one) => one !== map),
    places: [...has],
    texts: [],
    ways: offer.ways
      .filter(({ between, drawn }) => (drawn || !played) && between.every((one) => has.has(one)))
      .map(({ between }) => between),
    names: [],
    pictures: [],
  };
}

/** The maps out of which a scene's places can be picked: all but those inside of a place
    that is a spoiler and does not go along. */
export function openMaps(offer: MapOffer, pick: MapPick): Set<string> {
  const open = new Set([pick.map]);
  const sourceOf = new Map(offer.places.map((one) => [one.place, one]));
  // The outer ones come first.
  for (const { map, inside } of offer.maps) {
    const outer = inside && sourceOf.get(inside);
    if (!outer || !open.has(outer.map)) continue;
    const hidden = outer.source === "spoiler" || outer.in_spoiler;
    if (!hidden || pick.places.includes(outer.place)) open.add(map);
  }
  return open;
}

/** These places with every place and map around them, up to the map that goes along. */
export function withOuter(
  offer: MapOffer,
  map: string,
  places: ReadonlySet<MapPlace>,
): { places: Set<MapPlace>; inner: Set<string> } {
  const all = new Set(places);
  const inner = new Set<string>();
  const mapOf = new Map(offer.places.map((one) => [one.place, one.map]));
  // A set goes on with what is added on the way.
  for (const place of all) {
    const on = mapOf.get(place);
    if (!on || on === map) continue;
    inner.add(on);
    const inside = offer.maps.find((one) => one.map === on)?.inside;
    if (inside) all.add(inside);
  }
  return { places: all, inner };
}

/** The same pick without what is not there any more. Nothing new is added. */
export function stillThere(pick: MapPick, offer: MapOffer): MapPick {
  const names = new Set(offer.names.map((one) => nameKey(one).join()));
  const places = new Set(offer.places.map(({ place }) => place));
  const maps = new Set(offer.maps.map(({ map }) => map));
  const pictures = new Set(offer.maps.flatMap(({ pictures }) => pictures.map(({ id }) => id)));
  const ways = new Set(offer.ways.map(({ between }) => wayKey(between)));
  return {
    map: pick.map,
    inner: pick.inner.filter((one) => maps.has(one)),
    places: pick.places.filter((one) => places.has(one)),
    texts: pick.texts.filter((one) => places.has(one)),
    ways: pick.ways.filter((one) => ways.has(wayKey(one))),
    names: pick.names.filter((one) => names.has(one.join())),
    pictures: pick.pictures.filter((one) => pictures.has(one)),
  };
}

/** The pick as it is remembered. */
export function withoutNames({ names: _, ...pick }: MapPick): Omit<MapPick, "names"> {
  return pick;
}

/** The pick of an update. Names that the item shows already stay in it. */
export function pickAgain(
  last: Omit<MapPick, "names">,
  offer: MapOffer,
  before: PublicStory | undefined,
): MapPick {
  const maps = (before && mapsOf(before)?.maps) ?? [];
  const known = {
    map: new Set(maps.slice(1).map(({ name }) => name)),
    floor: new Set(maps.flatMap(({ floors }) => floors.map(({ name }) => name))),
    ground: new Set(maps.flatMap(({ shapes }) => shapes.map(({ name }) => name))),
  };
  const names = offer.names.filter(({ on, name }) => known[on].has(name)).map(nameKey);
  // A picture under the map stays, whatever an older pick says.
  return { ...stillThere({ ...last, names }, offer), pictures: [] };
}

export const nameKey = ({ map, id }: OfferedName): [string, string] => [map, id];

export const wayKey = (between: readonly [MapPlace, MapPlace]): string => [...between].sort().join("\n");

