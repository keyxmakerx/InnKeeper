import type { Knowing } from "../../engine/map";
import type { KnownPlace } from "../../engine/types/KnownPlace";
import type { MapPlace } from "../../protocol/MapPlace";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { StoryMap } from "../../protocol/StoryMap";

/** What the map needs of a story while it is open. */
export interface Told {
  /** Whom the user plays. */
  persona: string;
  /** Oldest first. */
  branch: readonly SavedMessage[];
  /** Every piece in the story's lorebooks. */
  lore: readonly Piece[];
}

/** The places of a story, for its persona and for whoever wants to see all. */
export interface Places {
  known: Knowing;
  /** With hidden places too. */
  all: Knowing;
  /** What the story calls the loose ones. */
  names: ReadonlyMap<MapPlace, string>;
  /** The story's time when the persona was last there. */
  last: ReadonlyMap<MapPlace, string>;
  /** Where the persona is. */
  here: MapPlace | undefined;
}

const plain = (name: string) => name.trim().split(/\s+/).join(" ").toLowerCase();

/** A place without a piece. Upper and lower case make no difference. */
export const loose = (name: string): MapPlace => `loose:${plain(name)}`;

export const isPlace = ({ kind }: Piece) => "built_in" in kind && kind.built_in === "place";

/** Everything that a map names as a place. */
const placesOn = (map: StoryMap): MapPlace[] => [
  ...(map.inside ? [map.inside] : []),
  ...map.spots.map(({ place }) => place),
  ...map.within.flatMap(({ place, inside }) => [place, inside]),
];

/** Whether somebody who reads this hears of a place. */
function names(text: string, name: string): boolean {
  const [words, wanted] = [plain(text), plain(name)];
  for (let at = words.indexOf(wanted); wanted && at >= 0; at = words.indexOf(wanted, at + 1)) {
    const around = (words[at - 1] ?? " ") + (words[at + wanted.length] ?? " ");
    if (!/[\p{L}\p{N}]/u.test(around)) return true;
  }
  return false;
}

/** Collects places in the order in which somebody comes to know them. */
class Notebook {
  private readonly places = new Map<MapPlace, KnownPlace>();
  private readonly ways = new Map<string, [MapPlace, MapPlace]>();

  knows(place: MapPlace): boolean {
    return this.places.has(place);
  }

  note(place: MapPlace, been: boolean, near?: MapPlace): void {
    const known = this.places.get(place);
    if (known) known.been ||= been;
    else this.places.set(place, { place, been, near: near && this.knows(near) ? near : null });
  }

  join(from: MapPlace, to: MapPlace): void {
    if (from !== to) this.ways.set([from, to].sort().join("\n"), [from, to]);
  }

  get knowing(): Knowing {
    const ways = [...this.ways.values()];
    return {
      places: [...this.places.values()],
      ways: ways.filter((way) => way.every((place) => this.knows(place))),
    };
  }
}

/**
 * Works out which places there are and which of them the persona knows. `withOwn`
 * adds those that only a map names.
 */
export function placesOf({ persona, branch, lore }: Told): Places {
  const pieces = lore.filter(isPlace);
  const byName = new Map<string, MapPlace>();
  for (const piece of pieces) {
    for (const name of [piece.name, ...piece.usage.words.any]) {
      if (!byName.has(plain(name))) byName.set(plain(name), `piece:${piece.id}`);
    }
  }
  const [known, all] = [new Notebook(), new Notebook()];
  const spoken = new Map<MapPlace, string>();
  const last = new Map<MapPlace, string>();
  for (const piece of pieces) if (!piece.spoiler) known.note(`piece:${piece.id}`, false);
  const secret = pieces.filter(({ spoiler }) => spoiler);

  let [scene, time]: [MapPlace | undefined, string] = [undefined, ""];
  let here: MapPlace | undefined;
  for (const { from, present, stamp, out_of_character, text } of branch) {
    const name = stamp?.stamp.place.trim();
    if (stamp?.stamp.time) time = stamp.stamp.time;
    if (name) {
      scene = byName.get(plain(name)) ?? loose(name);
      if (scene.startsWith("loose:")) spoken.set(scene, name);
      all.note(scene, true);
    }
    const spoke = typeof from === "object" && "persona" in from && from.persona === persona;
    // Where nobody noted who was there, the persona knows nothing of it.
    if (!spoke && (present === "unknown" || !present.known.includes(persona))) continue;
    if (out_of_character) continue;
    if (scene) {
      known.note(scene, true, here);
      if (here) known.join(here, scene);
      here = scene;
      last.set(scene, time);
    }
    for (const { id, name } of secret) {
      if (!known.knows(`piece:${id}`) && names(text, name)) known.note(`piece:${id}`, false, here);
    }
  }
  for (const { id, links } of pieces) {
    for (const other of links) known.join(`piece:${id}`, `piece:${other}`);
  }

  const { places, ways } = known.knowing;
  const rest = new Notebook();
  for (const { place, near } of places) rest.note(place, true, near ?? undefined);
  for (const { place } of all.knowing.places) rest.note(place, true);
  for (const { id } of pieces) rest.note(`piece:${id}`, true);
  for (const [from, to] of ways) rest.join(from, to);
  for (const { id, links } of pieces) {
    for (const other of links) rest.join(`piece:${id}`, `piece:${other}`);
  }
  return { known: { places, ways }, all: rest.knowing, names: spoken, last, here };
}

/**
 * With the loose places that somebody put on a map and no message ever named. They
 * are the user's own idea, and no secret. `all` says which ones messages name.
 */
export function withOwn(knowing: Knowing, all: Knowing, maps: readonly StoryMap[]): Knowing {
  const named = new Set(all.places.map(({ place }) => place));
  const own = new Set(maps.flatMap(placesOn).filter((place) => place.startsWith("loose:")));
  const more = [...own].filter((place) => !named.has(place));
  if (!more.length) return knowing;
  return {
    places: [...knowing.places, ...more.map((place) => ({ place, been: false, near: null }))],
    ways: knowing.ways,
  };
}
