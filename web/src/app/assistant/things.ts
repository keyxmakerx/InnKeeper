import {
  builtInKind,
  EngineError,
  openBook,
  openKind,
  openPiece,
  openScene,
} from "../../engine";
import { openOwn } from "../../engine/own";
import { openMessage, openRoleplay, SavedError, saveRoleplay } from "../../engine/saved";
import type { Accent } from "../../protocol/Accent";
import type { Book } from "../../protocol/Book";
import type { Collection } from "../../protocol/Collection";
import type { Kind } from "../../protocol/Kind";
import type { LibraryLevel } from "../../protocol/LibraryLevel";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { Section } from "../../protocol/Section";
import type { ServiceRef } from "../../protocol/ServiceRef";
import { sameService } from "../ai";
import { inTurnFor } from "../chat/one-by-one";
import { isPrinted, saysOurs, textOfThing } from "../characters/examples/ours";
import { isFromOthers, type Named, type Origin } from "../characters/outside";
import { type Using, whatStoriesUse } from "../characters/using";
import { copiesIn, hasOwnMap, hasOwnSceneMap, whoWroteIn } from "../characters/whose-map";
import { surpriseNumbers } from "../chat/encounters";
import { partOf } from "../characters/story/values";
import { sourcesOf, storyHere, unplaced } from "../chat/sources";
import type { Data, Item } from "../data";
import { Agreements, type Describe } from "../together/agreed.svelte";
import { InStory } from "./instory";
import { type CloseLevel, type CloseThing, menusAs, openMenu } from "./closely";
import { type Level, levelsAs, openLevel } from "./ownwords";

/** One thing of the person's own that the assistant can find. */
export type Thing = { id: string; name: string } & (
  | { collection: "character"; content: Piece }
  | { collection: "persona"; content: Piece }
  | { collection: "lore"; content: Piece; book: string }
  | { collection: "lorebook"; content: Book }
  | { collection: "scene"; content: Scene }
  | { collection: "chat"; content: SavedRoleplay }
  | { collection: "level"; content: Level }
  | { collection: "close"; content: CloseThing }
);

export type ThingKind = Thing["collection"];
export type Person = Extract<Thing, { collection: "character" | "persona" }>;

const SHOWN = ["character", "persona", "lorebook", "scene", "chat"] as const;
/** What names other things that it uses. */
const USERS: readonly Collection[] = ["chat", "character", "persona"];
const WATCHED: readonly Collection[] = [...SHOWN, "lore", "kind", "own"];

/**
 * Everything of the person's own, readable, and what about it no AI may be told.
 * It asks nobody and sends nothing: `Desk` decides what goes out.
 */
export class Things {
  private all: ReadonlyMap<string, Thing> = new Map();
  /** What the person wrote for each level. It is in no list, so no search finds it. */
  private ownLevels: readonly Extract<Thing, { collection: "level" }>[] = [];
  /** The same of their menus for close scenes, without what is in them. */
  private ownMenus: readonly Extract<Thing, { collection: "close" }>[] = [];
  private kinds: readonly Kind[] = [];
  /** The stories that use a thing, by its id. */
  private users: ReadonlyMap<string, readonly SavedRoleplay[]> = new Map();
  /** Whom stories have a version of that brings a lorebook, which the original does not
   * bring or is gone. As they are there. */
  private apart: readonly Person[] = [];
  /** Which stories hold text by others, of those that were looked at. */
  private readonly fromOthers = new Map<string, boolean>();
  /** Of those, the ones in which a stranger wrote something, and not only we. */
  private readonly fromStrangers = new Map<string, boolean>();
  /** All that stands in each thing that a ready-made story of ours brought, unchanged. */
  private ours: ReadonlySet<string> = new Set();
  /** Something came with the app, whatever it says now. */
  private hasShipped = false;
  /** What came from the library. Undefined if nobody can say, or before it was looked up. */
  private taken: ReadonlySet<string | undefined> | undefined;
  /** A story, or somebody whose lorebooks a story uses, does not open. So what
   * seems to be in no story may be in one. */
  private someUnread = false;
  private stale = true;
  private loading: Promise<void> | undefined;
  private closed = false;
  private readonly unsubscribe: () => void;
  private readonly agreements: Agreements;

  constructor(
    private readonly data: Data,
    /** What the others in a shared story are told about an AI service. */
    describe: Describe,
  ) {
    this.agreements = new Agreements(data, describe);
    this.unsubscribe = data.subscribe((changes) => {
      if (data.problem === "closed") return this.close();
      if (changes.some(({ collection }) => WATCHED.includes(collection))) this.stale = true;
    });
  }

  /** For what a story keeps beside its messages. */
  get records(): Pick<Data, "list"> {
    return this.data;
  }

  close(): void {
    this.closed = true;
    this.unsubscribe();
    this.all = new Map();
    this.ownLevels = [];
    this.ownMenus = [];
    this.users = new Map();
    this.apart = [];
    this.kinds = [];
    this.ours = new Set();
  }

  /** Which of the covered events in its lorebook it is. The same as on the pages. */
  surpriseNumber(id: string): number | undefined {
    const thing = this.all.get(id);
    if (thing?.collection !== "lore") return undefined;
    const others = [...this.all.values()].filter((one) => one.collection === "lore" && one.book === thing.book);
    return surpriseNumbers(others.flatMap(({ content }) => ("plan" in content && partOf(content) === "events" ? [content] : []))).get(id);
  }

  /** Reads again what has changed. Call it before each look. */
  async ready(): Promise<void> {
    // Whoever asks while it is being read waits too.
    while ((this.stale || this.loading) && !this.closed) {
      this.loading ??= this.load().finally(() => (this.loading = undefined));
      await this.loading;
    }
    // Read each time, because somebody may have come into a story in another window.
    if (!this.closed) await this.agreements.read();
    this.taken = this.ours.size || this.hasShipped ? (await copiesIn(this.data))?.records : undefined;
  }

  private async load(): Promise<void> {
    this.stale = false;
    const [lists, kinds, stories] = await Promise.all([
      Promise.all(SHOWN.map((one) => this.data.list(one))),
      this.data.list("kind"),
      whatStoriesUse(this.data),
    ]);
    const items = lists.flat();
    const books = items.filter(({ collection }) => collection === "lorebook");
    const lore = await Promise.all(books.map(({ id }) => this.data.list("lore", id)));
    const levels = await levelsAs(this.data);
    const menus = await menusAs(this.data);
    if (this.closed) return;
    this.ownLevels = levels.map((one) => ({ id: one.id, name: one.name, collection: "level", content: one }));
    this.ownMenus = menus.map((one) => ({ id: one.id, name: one.name, collection: "close", content: one }));
    this.kinds = kinds.flatMap((one) => attempt(() => openKind(contentOf(one))) ?? []);
    const all = new Map(
      [...items, ...lore.flat()].flatMap((item) => {
        const thing = attempt(() => thingOf(item));
        return thing ? [[thing.id, thing] as const] : [];
      }),
    );
    const ours = await this.findOurs([...items, ...lore.flat()], all);
    if (this.closed) return;
    // From here on without a pause. Something new and the stories that use it are known
    // together, or for a moment it would seem to be in none.
    this.all = all;
    this.ours = ours;
    this.hasShipped = [...all.values()].some(({ content }) => (content as Origin).shipped);
    this.users = this.countUsers(stories);
    this.apart = stories.flatMap(({ own }) => own.flatMap((one) => this.apartIn(one) ?? []));
    this.someUnread =
      stories.some(({ unsure }) => unsure) ||
      items.some(({ id, collection }) => USERS.includes(collection) && !this.all.has(id));
  }

  /** The words are what counts later, because in a story the same thing can have others. */
  private async findOurs(items: readonly Item[], things: ReadonlyMap<string, Thing>): Promise<ReadonlySet<string>> {
    const all = await Promise.all(
      items.map(async (item) => {
        const thing = things.get(item.id) as Named | undefined;
        if (item.state !== "open" || !thing || !saysOurs(thing)) return [];
        // What opens leaves out what this version does not know.
        return (await isPrinted(item as Named)) && (await isPrinted(thing)) ? [textOfThing(thing)] : [];
      }),
    ).catch(() => []);
    // Only what everybody can read in the app itself.
    return new Set(all.flat());
  }

  private countUsers(stories: readonly Using[]): Map<string, SavedRoleplay[]> {
    const users = new Map<string, SavedRoleplay[]>();
    for (const { story, uses } of stories) {
      if (!story) continue;
      for (const id of uses) users.set(id, [...(users.get(id) ?? []), story]);
    }
    return users;
  }

  private apartIn({ piece: id, what, state, now }: OwnPiece): Person | undefined {
    if (state !== "holds" || !("piece" in now)) return undefined;
    if (what !== "character" && what !== "persona") return undefined;
    const original = this.all.get(id)?.content as Piece | undefined;
    const books = now.piece.voice?.books ?? [];
    if (books.every((book) => original && bringsBook(original, book))) return undefined;
    return { id, name: now.piece.name, collection: what, content: now.piece };
  }

  get(id: string): Thing | undefined {
    return this.all.get(id) ?? this.ownLevels.find((one) => one.id === id) ?? this.ownMenus.find((one) => one.id === id);
  }

  /** Reads what the person wrote for a level. Only after they asked for it. */
  async level(level: LibraryLevel): Promise<Thing & { collection: "level" }> {
    const content = await openLevel(this.data, level);
    return { id: content.id, name: content.name, collection: "level", content };
  }

  /** The same for one of their menus. Undefined if it does not open. */
  async menu(level: CloseLevel): Promise<(Thing & { collection: "close" }) | undefined> {
    const content = await openMenu(this.data, level);
    return content && { id: content.id, name: content.name, collection: "close", content };
  }

  list(): Thing[] {
    return [...this.all.values()];
  }

  of<K extends ThingKind>(collection: K): Extract<Thing, { collection: K }>[] {
    return this.list().filter(
      (one): one is Extract<Thing, { collection: K }> => one.collection === collection,
    );
  }

  /** What sort of thing it is, in a word for the person. See `kindForAi`. */
  kindOf(thing: Thing): string {
    const own =
      thing.collection === "lore" && "own" in thing.content.kind ? thing.content.kind.own : undefined;
    return this.kinds.find(({ id }) => id === own)?.name || kindForAi(thing);
  }

  accentOf(content: Thing["content"]): Accent | undefined {
    if (!("kind" in content)) return undefined;
    const { kind, accent } = content;
    return accent ?? ("built_in" in kind ? builtInKind(kind.built_in).accent : undefined);
  }

  /**
   * Whether this service may be told anything of it. A story lists the services
   * that may read it, and in a shared one everybody has to agree. What stories are made of may go where one of those stories
   * may go, and what no story uses is free, as long as every story can be read.
   * What was drafted from other things may hold words of a story, so it is free
   * only for the service that `wrote` it.
   */
  mayGoTo(thing: Thing, service: ServiceRef, wrote = false): boolean {
    const allows = (story: SavedRoleplay) =>
      this.agreements.readersOf(story).some((one) => sameService(one, service));
    // One that is gone or no longer opens may have lost the permission since.
    if (thing.collection === "chat") return this.all.has(thing.id) && allows(thing.content);
    // It can tell what somebody likes, and their stories may use another service. So Keeper asks.
    if (thing.collection === "level" || thing.collection === "close") return false;
    const users = this.users.get(thing.collection === "lore" ? thing.book : thing.id) ?? [];
    if (users.length) return users.some(allows);
    return !this.someUnread && (wrote || !this.isDrafted(thing));
  }

  private isDrafted(thing: Thing): boolean {
    const book = thing.collection === "lore" ? this.all.get(thing.book) : undefined;
    return thing.content.drafted_from_private || (book?.content.drafted_from_private ?? false);
  }

  /**
   * Whether somebody else may have written some of it. See `isStoryFromOthers` for a
   * story, which counts until `inStory` has looked. Its name alone counts only if it may
   * be from a scene by somebody else.
   */
  isFromOutside(thing: Thing, onlyName = false): boolean {
    if (thing.collection === "chat") {
      if (!onlyName) return this.fromOthers.get(thing.id) ?? true;
      const { scene } = thing.content;
      if (scene === null) return false;
      const from = this.all.get(scene);
      return !from || this.isFromOutside(from);
    }
    if (isFromOthers(thing.content)) return true;
    const book = thing.collection === "lore" ? this.all.get(thing.book) : undefined;
    return book?.collection === "lorebook" && isFromOthers(book.content);
  }

  /** The same, but what we ship ourselves is by no stranger, as long as nobody changed it. */
  isFromStrangers(thing: Thing, onlyName = false): boolean {
    if (!this.isFromOutside(thing, onlyName)) return false;
    if (thing.collection === "chat") {
      if (!onlyName) return this.fromStrangers.get(thing.id) ?? true;
      const from = this.all.get(thing.content.scene ?? "");
      return !from || this.isFromStrangers(from);
    }
    const isStrange = (one: Thing) => isFromOthers(one.content as Origin) && !this.isOurs(one);
    if (isStrange(thing)) return true;
    const book = thing.collection === "lore" ? this.all.get(thing.book) : undefined;
    return !!book && isStrange(book);
  }
  private isOurs(thing: Thing): boolean {
    return !!this.taken && !this.taken.has(thing.id) && saysOurs(thing as Named) && (!!(thing.content as Origin).shipped || this.ours.has(textOfThing(thing as Named)));
  }

  /** Whether nobody else can have named anything on the map of this story or scene. */
  async hasOwnMap(id: string): Promise<boolean> {
    const thing = this.all.get(id);
    if (thing?.collection === "scene") return hasOwnSceneMap(this.data, id);
    return thing?.collection === "chat" && hasOwnMap(this.data, thing.content, this.isShared(thing));
  }

  /** Hidden from whoever plays, so the assistant says nothing of it either. That
   * goes for the lorebooks of nobody but such a character too. */
  isSpoiler(thing: Thing): boolean {
    if (thing.collection === "lorebook") {
      const owners = this.ownersOf(thing.id);
      return owners.length > 0 && owners.every(({ content }) => content.spoiler);
    }
    if (thing.collection === "chat" || thing.collection === "scene" || thing.collection === "level" || thing.collection === "close") return false;
    if (thing.content.spoiler) return true;
    const book = thing.collection === "lore" ? this.all.get(thing.book) : undefined;
    return book !== undefined && this.isSpoiler(book);
  }

  /** Whom a lorebook comes along with, also if only in a story's own version. */
  ownersOf(book: string): Person[] {
    const brings = ({ content }: Person) => bringsBook(content, book);
    const owners = [...this.of("character"), ...this.of("persona")].filter(brings);
    const known = new Set(owners.map(({ id }) => id));
    return [...owners, ...this.apart.filter((one) => !known.has(one.id) && brings(one))];
  }

  storiesWith(book: string): readonly SavedRoleplay[] {
    return this.users.get(book) ?? [];
  }

  /** Everything that names this lorebook, a scene and a character too, and a story that has it
   * only through a version of its own. */
  usersOf(book: string): string[] {
    const named = this.list().flatMap(({ id, content }) => {
      const books = "books" in content ? content.books : "voice" in content ? (content.voice?.books ?? []) : [];
      return books.includes(book) ? [id] : [];
    });
    return [...named, ...this.storiesWith(book).map(({ id }) => id)];
  }

  /** Whether others are in this story too, so that they have to agree as well. */
  isShared({ id }: Pick<Thing, "id">): boolean {
    return this.agreements.isShared(id);
  }

  /** The services that everybody in a story lets read it. */
  readersOf(story: SavedRoleplay): readonly ServiceRef[] {
    return this.agreements.readersOf(story);
  }

  /** Asks the others in a shared story whether this service may read it. */
  askOthers({ id }: Pick<Thing, "id">, service: ServiceRef): Promise<void> {
    return this.agreements.ask(id, service);
  }

  /** Whether the others were asked already, and somebody has not said yes. */
  isAsked({ id }: Pick<Thing, "id">, service: ServiceRef): boolean {
    return this.agreements.isAsked(id, service);
  }

  /** Lets a service read one story from now on, as the question in the chat does.
   * Only for a story that is not shared. */
  async allow(story: string, service: ServiceRef): Promise<void> {
    await this.agreements.read();
    if (this.agreements.isShared(story)) return;
    await inTurnFor(this.data, story, async () => {
      const item = await this.data.get(story);
      if (item?.state !== "open") return;
      const now = openRoleplay(JSON.stringify(item.content));
      if (now.readers.some((one) => sameService(one, service))) return;
      const content = JSON.parse(
        saveRoleplay({ ...now, readers: [...now.readers, service] }),
      ) as unknown;
      await this.data.save({ id: story, collection: "chat", content });
      this.stale = true;
    });
  }

  /** Whether this story uses it, so that it can have a version of its own there. */
  isUsedIn(thing: Thing, story: string): boolean {
    if (thing.collection !== "character" && thing.collection !== "persona" && thing.collection !== "lore") return false;
    const users = this.users.get(thing.collection === "lore" ? thing.book : thing.id) ?? [];
    return users.some(({ id }) => id === story);
  }

  /** The names of stories with a version of their own of it. */
  async storiesApart(thing: Thing): Promise<string[]> {
    const users = this.users.get(thing.collection === "lore" ? thing.book : thing.id) ?? [];
    const apart = await Promise.all(
      users.map(async (story) => {
        const own = await this.data.list("own", story.id);
        return own.some((item) => {
          const one = attempt(() => openOwn(contentOf(item)));
          return one?.piece === thing.id && one.state === "holds" && !("short" in one.now);
        });
      }),
    );
    return users.flatMap(({ name }, at) => (apart[at] ? [name || "a story without a name"] : []));
  }

  /**
   * A story with its own versions, on the branch that the person plays. Undefined
   * while something of it does not open, because that may be what they hid there.
   */
  async inStory(story: SavedRoleplay): Promise<InStory | undefined> {
    const who = await whoWroteIn(this.data, story, this.isShared(story), await copiesIn(this.data));
    this.fromOthers.set(story.id, who !== "own");
    this.fromStrangers.set(story.id, who === "others");
    const items = await this.data.list("message", story.id);
    const messages = new Map(
      items.flatMap((item) => {
        const message = attempt(() => openMessage(JSON.stringify(contentOf(item))));
        return message ? [[message.id, message] as const] : [];
      }),
    );
    const branch: SavedMessage[] = [];
    let next = story.newest;
    while (next !== null) {
      const message = messages.get(next);
      if (!message) break;
      branch.push(message);
      // Damaged data could lead in a circle.
      messages.delete(next);
      next = message.after;
    }
    branch.reverse();
    const sources = await sourcesOf(this.data, story);
    if (sources.unknown.length > 0) return undefined;
    if (unplaced(sources.own, next === null, branch).length > 0) return undefined;
    return new InStory(story, branch, storyHere(story, branch, sources), sources.own);
  }
}

const bringsBook = (piece: Piece, book: string) => piece.voice?.books.includes(book) ?? false;

/** The sections that an AI may read. Every text of a thing goes through here. */
export function sectionsForAi(thing: Thing): readonly Section[] {
  if (!("sections" in thing.content)) return [];
  return thing.content.sections.filter(({ reader }) => reader !== "nobody");
}

/** The line that sums it up. A story's own is only for its page and for no AI. */
export const lineForAi = (thing: Thing): string =>
  thing.collection === "chat" ? "" : thing.content.summary.trim();

/** Without the name of a kind that the person or somebody else made: it can come
 * along with a copied item, and carries no mark of that. */
export function kindForAi(thing: Thing): string {
  if (thing.collection === "chat") return "story";
  if (thing.collection === "level") return "text";
  if (thing.collection === "close") return "menu";
  if (thing.collection !== "lore") return thing.collection;
  return "built_in" in thing.content.kind ? thing.content.kind.built_in : "lore";
}

const contentOf = (item: Item): unknown => {
  if (item.state !== "open") throw new Unreadable();
  return item.content;
};

function thingOf(item: Item): Thing {
  const { id, collection, parent } = item;
  const content = contentOf(item);
  if (collection === "chat") {
    const story = openRoleplay(JSON.stringify(content));
    return { id, name: story.name, collection, content: story };
  }
  if (collection === "lorebook") {
    const book = openBook(content);
    return { id, name: book.name, collection, content: book };
  }
  if (collection === "scene") {
    const scene = openScene(content);
    return { id, name: scene.name, collection, content: scene };
  }
  const piece = openPiece(content);
  if (collection === "lore") return { id, name: piece.name, collection, content: piece, book: parent! };
  return { id, name: piece.name, collection: collection as "character" | "persona", content: piece };
}

class Unreadable extends Error {}

/** Undefined for a record that does not open or that a newer app wrote. */
function attempt<T>(open: () => T): T | undefined {
  try {
    return open();
  } catch (error) {
    if (error instanceof EngineError || error instanceof SavedError || error instanceof Unreadable) {
      return undefined;
    }
    throw error;
  }
}
