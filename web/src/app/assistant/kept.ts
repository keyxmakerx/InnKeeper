import type { ChatMessage } from "../../protocol/ChatMessage";
import type { MapPlace } from "../../protocol/MapPlace";
import type { Conflict, Data, Item } from "../data";
import type { Content, Field } from "./apply";
import type { NewKind } from "./drafts.svelte";
import type { Apart, Joins, ReadBy } from "./joining";
import { isTakenOut } from "./closely";
import { isEmptied } from "./ownwords";
import type { ThingKind } from "./things";

/** Something that the conversation holds text of. What stood in it is not kept here. */
export interface KeptSource {
  id: string;
  collection: ThingKind;
  /** As the AI was told it. */
  name: string;
}

/** What the person decided about a part. Its text is not kept. */
export type Decided = Pick<Field, "what" | "title"> & { state: "kept" | "gone" };

export interface KeptDraft {
  ref: string;
  collection: ThingKind;
  kind: NewKind | null;
  id: string;
  /** As something new begins. Null for a change to what is there, which is read again. */
  start: Content | null;
  only: { id: string; name: string } | null;
  ofAges: boolean;
  exists: boolean;
  /** Those that are not decided. */
  fields: readonly Field[];
  decided: readonly Decided[];
  /** The line that the AI wrote, which it is told again. */
  line: string | null;
  names: readonly string[];
  careful: boolean;
  marked: boolean;
  borrowed: boolean;
  home: { id: string; name: string } | null;
  book: string | null;
  picked: boolean;
  goes: Joins | null;
  comesIn: boolean;
  told: readonly string[];
  joined: Joins | null;
  readBy: ReadBy | null;
  apartFrom: Apart | null;
  isSettled: boolean;
  isTemplate: boolean;
  awaited: readonly string[];
  arrived: readonly string[];
  /** Not in what an older version kept. */
  madeUp?: string;
  /** The id of the scene that new lore goes with. The same. */
  forScene?: string;
  /** What the map called a place that gets its page with this. The same. */
  place?: MapPlace;
  /** What the person picked of our paintings: the number of a face for somebody new, or the word
   * of a place for a new scene. It becomes their picture once they are kept. The same. */
  painted?: string;
  /** On a new scene: the id of the persona that the person picked to play. The same. */
  plays?: string;
  /** Nobody else wrote any of what the conversation held when this was written. It is only
   * there as a no: without it, nobody can say. */
  byOthers?: false;
}

/** What the desk knows, without who was allowed what. */
export interface KeptDesk {
  refs: readonly (readonly [string, string])[];
  gone: readonly string[];
  sources: readonly KeptSource[];
  /** Stories that the person let a service read whole, without which one. The others were
   * only named in a list. */
  inside: readonly string[];
  /** It holds text that somebody else may have written. */
  texts: boolean;
  /** It holds something that others have published. */
  published: boolean;
  maps: readonly string[];
  /** None of these maps held a name by others. It is only there as a no: of maps without it
   * nobody can say. */
  theirMap?: false;
  /** What the person said no to. */
  refused: readonly string[];
  /** The fields and themes of their menus for close scenes that it holds something of. Only
   * there if it does. */
  menus?: readonly string[];
  /** What they typed, and did not press. */
  typed: readonly string[];
}

/** The conversation with the assistant, in one encrypted record. */
export interface KeptTalk {
  about: "keeper";
  form: 1;
  at: number;
  said: readonly { from: "person" | "assistant"; text: string; drafts: readonly string[] }[];
  /** What the AI gets again. */
  messages: readonly ChatMessage[];
  drafts: readonly KeptDraft[];
  /** How many drafts there were, so that no ref comes twice. */
  made: number;
  desk: KeptDesk;
}

type Records = Pick<Data, "list" | "remove">;

const contentOf = (item: Item | undefined): KeptTalk | undefined => {
  const content = item?.state === "open" ? (item.content as Partial<KeptTalk> | null) : undefined;
  return content?.about === "keeper" ? (content as KeptTalk) : undefined;
};

/** The newest first. Two devices can each have made one. */
export async function readKept(data: Pick<Data, "list">): Promise<{ id: string; talk: KeptTalk }[]> {
  const settings = await data.list("settings");
  return settings
    .flatMap((item) => {
      const talk = contentOf(item);
      return talk ? [{ id: item.id, talk }] : [];
    })
    .sort((a, b) => b.talk.at - a.talk.at || (a.id < b.id ? -1 : 1));
}

export async function forgetKept(data: Records, but?: string): Promise<void> {
  for (const { id } of await readKept(data)) if (id !== but) await data.remove(id);
}

type Holds = { desk: Pick<KeptDesk, "sources" | "refs" | "menus">; drafts: readonly Pick<KeptDraft, "id" | "collection" | "exists" | "home" | "goes" | "joined" | "only" | "fields" | "decided">[] };

/** All that has to be there, or what was deleted would live on in the conversation. */
export const heldBy = ({ desk, drafts }: Holds): string[] => {
  // A text for a level has no record of its own, see `levelsHeldBy`. A menu neither.
  const levels = new Set([...desk.sources, ...drafts].flatMap(({ id, collection }) => (collection === "level" || collection === "close" ? [id] : [])));
  const all = [
    ...desk.sources.map(({ id }) => id),
    ...desk.refs.map(([, id]) => id),
    ...drafts.flatMap((one) => [...(one.exists ? [one.id] : []), ...placesOf(one)]),
  ];
  return [...new Set(all)].filter((id) => !levels.has(id));
};

/** The texts for a level of which it holds something. One that Keeper only drafts, where
 * nothing stood, is not deleted yet by being empty. */
export const levelsHeldBy = (sources: readonly KeptSource[], drafts: readonly Pick<KeptDraft, "id" | "collection" | "fields" | "decided">[]): string[] => {
  const kept = drafts.filter(({ fields, decided }) => [...fields, ...decided].some(({ what, state }) => what === "level" && state === "kept"));
  return [...new Set([...sources, ...kept].flatMap(({ id, collection }) => (collection === "level" ? [id] : [])))];
};

type Looks = Pick<Data, "get" | "list" | "save" | "remove" | "idFor">;
/** Whether something is deleted that it holds, of these if they are given. */
export async function isGone(data: Looks, talk: Pick<KeptTalk, "desk" | "drafts">, ids?: ReadonlySet<string>): Promise<boolean> {
  const those = heldBy(talk).filter((one) => !ids || ids.has(one));
  const items = await Promise.all(those.map((one) => data.get(one)));
  if (items.some((one) => !one)) return true;
  const { menus = [] } = talk.desk;
  if (menus.length && (!ids || ids.has(await data.idFor("close"))) && (await isTakenOut(data, menus))) return true;
  const levels = levelsHeldBy(talk.desk.sources, talk.drafts);
  // On a new device the texts for the levels can still be on their way.
  if (!levels.length || (ids && !ids.has(await data.idFor("levels")))) return false;
  return isEmptied(data, levels);
}

/** The newest of them, up to so many letters. A record of the server's holds 1 MiB. */
export function lately<T>(all: readonly T[], most: number, textOf: (one: T) => string): T[] {
  let size = 0;
  return all.slice(all.findLastIndex((one) => (size += textOf(one).length) > most) + 1);
}
/** Stories and scenes whose names a draft holds. */
export const placesOf = ({ home, goes, joined, only }: { [K in "home" | "goes" | "joined" | "only"]?: { id: string } | null | undefined }): string[] =>
  [home, goes, joined, only].flatMap((one) => (one ? [one.id] : []));

/** While no conversation is open here: one that holds something that is deleted goes too. */
export function watchKept(data: Looks & Pick<Data, "subscribe" | "problem">, isOpen: () => boolean): () => void {
  return data.subscribe((changes) => {
    if (data.problem === "closed" || isOpen()) return;
    const ids = new Set(changes.map(({ id }) => id));
    // Among the settings stand the texts for the levels and the menus.
    if (ids.size) void dropIfGone(data, ids).catch(() => undefined);
  });
}

async function dropIfGone(data: Looks, ids: ReadonlySet<string>): Promise<void> {
  for (const { id, talk } of await readKept(data)) {
    if (await isGone(data, talk, ids)) await data.remove(id);
  }
}

/** Two devices changed it. The newer one counts, and what was deleted stays deleted.
 * False if it is about something else. */
export async function settleKept(data: Pick<Data, "join" | "pick">, conflict: Conflict): Promise<boolean> {
  const { id, mine, theirs } = conflict;
  const [here, there] = [contentOf(mine), contentOf(theirs)];
  if (here && there) return data.join(conflict, here.at >= there.at ? here : there);
  if ((here && !theirs) || (there && !mine)) {
    await data.pick(id, here ? "theirs" : "mine", undefined, false);
    return true;
  }
  return false;
}
