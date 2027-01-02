import type { Book } from "../../../protocol/Book";
import type { Piece } from "../../../protocol/Piece";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { Scene } from "../../../protocol/Scene";
import type { StoryMap } from "../../../protocol/StoryMap";
import type { Data, Item, Trash } from "../../data";
import { grouped, type Home } from "../homes";
import { homesIn, lyingItems } from "./lying";
import { DAYS } from "./throwing";

/** One thing on the page of the trash can. */
export interface Thing {
  id: string;
  kind: "people" | "lore" | "stories" | "map";
  name: string;
  line: string;
  picture: string | null;
  /** The person would find out about it by playing. The page covers its name and line. */
  covered: boolean;
  /** The names of other stories and scenes on the page that have it too. */
  also: readonly string[];
  /** Another device changed it after it was deleted. */
  changed: boolean;
  /** What has to come back with it, such as whoever is in a story, and itself. */
  needs: readonly string[];
}

/** What was deleted together, and belongs together. */
export interface Group {
  key: string;
  title: string;
  /** The scene or story itself lies here with it, or it was in a scene that is still there,
   * or that was deleted later. */
  what: "scene" | "story" | "still" | "later" | "none";
  /** The scene or story itself was changed on another device after it was deleted. */
  changed: boolean;
  /** The scene or story, if it lies here. */
  home?: string;
  line: string;
  /** When it was deleted, in milliseconds. Null while no server has said what time it is. */
  at: number | null;
  things: readonly Thing[];
  /** All that comes back with the group. */
  ids: readonly string[];
  /** What can be deleted for good with it. The rest is still needed by something else here. */
  ends: readonly string[];
}

export interface Shelf {
  groups: readonly Group[];
  /** Some of the person's settings do not open here. One of them could be a list of what lies here. */
  unreadable: boolean;
}

/** Before it is known what else here needs it, and what changed. */
type Found = Omit<Group, "ends" | "changed">;

const count = (many: number, one: string, more: string) => `${many.toLocaleString("en")} ${many === 1 ? one : more}`;

/** Everything that lies in the trash can, the newest first. */
export async function readTrash(data: Data): Promise<Shelf> {
  const [records, settings, visible] = await Promise.all([
    data.lying(),
    data.list<{ about?: unknown }>("settings"),
    data.list<Scene>("scene"),
  ]);
  const known = new Set(records.map(({ id }) => id));
  const unreadable = settings.some(
    (item) => item.state !== "open" || (item.content?.about === "trash" && !known.has(item.id) && !isEmpty(item.content)),
  );
  const scenes = new Map(visible.map((one) => [one.id, one]));
  const seen = new Set<string>();
  const groups: Found[] = [];
  const newest = [...records].sort((a, b) => (b.trash.at ?? Infinity) - (a.trash.at ?? Infinity));
  const all = await lyingItems(records, data);
  const homes = await homesIn(data, all);
  const later = new Set<string>();
  for (const one of all.values()) {
    if (one.collection !== "scene") continue;
    scenes.set(one.id, one as Item<Scene>);
    later.add(one.id);
  }
  for (const { id, trash } of newest) {
    // Two devices can have thrown away the same. It stands here once.
    const items = trash.things.flatMap((one) => (seen.has(one.id) ? [] : (all.get(one.id) ?? [])));
    for (const one of items) seen.add(one.id);
    groups.push(...(await groupsOf(data, id, trash, items, homes, scenes, later)));
  }
  const changed = records.length ? await data.changedLying() : new Set<string>();
  const shown = groups.map((group) => ({
    ...group,
    changed: !!group.home && changed.has(group.home),
    things: group.things.map((one) => ({ ...one, changed: changed.has(one.id) })),
    ends: endsOf(group, homes),
  }));
  return { groups: shown, unreadable };
}

const isEmpty = (content: object) => "things" in content && Array.isArray(content.things) && content.things.length === 0;

async function groupsOf(
  data: Data,
  record: string,
  trash: Trash,
  items: readonly Item[],
  homes: readonly Home[],
  scenes: ReadonlyMap<string, Item<Scene>>,
  later: ReadonlySet<string>,
): Promise<Found[]> {
  const ids = new Set(items.map(({ id }) => id));
  const here = homes.filter(({ id }) => ids.has(id));
  const placed = new Set<string>();
  const once = (all: readonly Item[]) => all.filter(({ id }) => !placed.has(id) && placed.add(id));
  const groups: Found[] = [];
  const at = trash.at;

  const tops = here.filter(({ scene, what }) => what === "scene" || !here.some((one) => one.id === scene));
  const under = new Map(grouped(items, here, ({ id }) => id).flatMap(({ home, items }) => (home ? [[home.id, items]] : [])));
  for (const home of tops) {
    placed.add(home.id);
    const stories = here.filter((one) => one.what === "story" && one.scene === home.id && one.id !== home.id);
    for (const { id } of stories) placed.add(id);
    const people = once((under.get(home.id) ?? []).filter(({ id }) => !here.some((one) => one.id === id)));
    const things = [
      ...(await Promise.all(people.map((one) => thingOf(data, one, homes, home.id)))),
      ...(await mapsOf(data, home)),
      ...(await Promise.all(stories.map((one) => storyThing(data, one)))),
    ];
    const item = items.find(({ id }) => id === home.id)!;
    groups.push({
      key: `${record}-${home.id}`,
      title: home.name || "No name",
      what: home.what,
      home: home.id,
      line: home.what === "story" ? await lengthOf(data, home.id) : item.state === "open" ? (item.content as Scene).summary : "",
      at,
      things,
      ids: [...new Set([home, ...stories].flatMap(({ id, uses }) => [id, ...uses]))],
    });
  }

  const left = items.filter(({ id }) => !placed.has(id));
  const from = (id: string) => [...trash.places.flatMap(({ scene, member }) => (member.piece === id ? [scene] : [])), ...trash.books.flatMap(({ scene, book }) => (book === id ? [scene] : []))];
  const stood = new Map<string, Item[]>();
  for (const one of left) {
    const scene = from(one.id).find((id) => scenes.get(id)?.state === "open") ?? "";
    stood.set(scene, [...(stood.get(scene) ?? []), one]);
  }
  // What was in no scene stands last.
  for (const [scene, those] of [...stood].sort(([a], [b]) => Number(!a) - Number(!b))) {
    const item = scenes.get(scene);
    const things = await Promise.all(those.map((one) => thingOf(data, one, homes)));
    groups.push({
      key: `${record}-${scene}`,
      title: item?.state === "open" ? item.content.name || "No name" : "In no story or scene",
      what: !item ? "none" : later.has(scene) ? "later" : "still",
      line: !item ? "" : later.has(scene) ? "You deleted this scene later, so it is in here by itself. What you bring back goes into it again." : "This scene is still there. What you bring back goes into it again.",
      at,
      things,
      ids: things.flatMap(({ needs }) => needs),
    });
  }
  return groups;
}

/** Whatever another story or scene here has too stays for that one, and so does everybody
 * if nobody can say whom it has. */
function endsOf({ ids, home }: Found, homes: readonly Home[]): string[] {
  const goes = new Set(ids);
  const others = homes.filter((one) => !goes.has(one.id) && one.id !== home);
  return ids.filter((id) => homes.some((one) => one.id === id) || !others.some(({ uses, closed }) => closed || uses.has(id)));
}

async function thingOf(data: Data, item: Item, homes: readonly Home[], home?: string): Promise<Thing> {
  const also = homes.filter((one) => one.id !== home && one.scene !== home && one.uses.has(item.id)).map(({ name }) => name || "No name");
  const kind = item.collection === "lorebook" || item.collection === "lore" ? "lore" : "people";
  const thing: Thing = { id: item.id, kind, name: "", line: "", picture: null, covered: false, also, changed: false, needs: [item.id] };
  if (item.state !== "open") return { ...thing, line: "It does not open on this device." };
  if (item.collection === "lorebook") {
    const entries = await data.listLying("lore", item.id);
    return { ...thing, name: (item.content as Book).name, line: count(entries.length, "entry", "entries") };
  }
  const { name, summary, picture, spoiler } = item.content as Piece;
  const book = item.parent ? await data.getLying<Book>(item.parent) : undefined;
  const from = book?.state === "open" && book.content.name ? `Lore of “${book.content.name}”` : "";
  return { ...thing, name, line: summary || from, picture: picture ?? null, covered: !!spoiler };
}

const storyThing = async (data: Data, { id, name, uses }: Home): Promise<Thing> => ({
  id, kind: "stories", name, line: await lengthOf(data, id), picture: null, covered: false, also: [], changed: false, needs: [id, ...uses],
});

const lengthOf = async (data: Data, story: string) =>
  count((await data.listLying<SavedRoleplay>("message", story)).length, "message", "messages");

/** Maps come back with their story or scene, and never by themselves. */
async function mapsOf(data: Data, { id }: Home): Promise<Thing[]> {
  const maps = await data.listLying<Partial<StoryMap>>("map", id);
  // One inside a place can be called after something hidden, and nothing here says what is.
  const nameOf = ({ name, inside }: Partial<StoryMap>) => (inside ? "A map inside it" : name);
  return maps.map((one) => ({
    id: one.id, kind: "map", name: (one.state === "open" && nameOf(one.content)) || "Its map", line: "", picture: null, covered: false, also: [], changed: false, needs: [],
  }));
}

const DAY = 86_400_000;
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** "Deleted today, 30 days left". */
export function lastsFor(at: number | null, now = Date.now()): { line: string; soon: boolean } {
  if (at === null) return { line: `The ${DAYS} days have not begun yet`, soon: false };
  // A day of the clock change has 23 or 25 hours.
  const days = Math.max(0, Math.round((midnight(now) - midnight(at)) / DAY));
  const when = days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
  const left = Math.min(DAYS, Math.ceil((at + DAYS * DAY - now) / DAY));
  const rest = left > 0 ? `${left} ${left === 1 ? "day" : "days"} left` : "goes the next time you open InnKeeper";
  return { line: `Deleted ${when}, ${rest}`, soon: left < 4 };
}
