import { checkPublish, EngineError, prepareItem, tidyLabel, type ToPublish } from "../../engine";
import { addMaps, mapName, prepareMaps, type WholeMaps } from "../../engine/map";
import { openRoleplay, SavedError } from "../../engine/saved";
import type { ImportedBook } from "../../engine/types/ImportedBook";
import type { MapBeside } from "../../engine/types/MapBeside";
import type { MapPick } from "../../engine/types/MapPick";
import type { Numbers } from "../../engine/types/Numbers";
import type { Prepared } from "../../engine/types/Prepared";
import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
import type { Kind } from "../../protocol/Kind";
import type { LibraryItem } from "../../protocol/LibraryItem";
import type { LibraryLevel } from "../../protocol/LibraryLevel";
import type { Piece } from "../../protocol/Piece";
import type { Publish } from "../../protocol/Publish";
import type { Published } from "../../protocol/Published";
import type { PublicStory } from "../../protocol/PublicStory";
import type { PublicTie } from "../../protocol/PublicTie";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { Trait } from "../../protocol/Trait";
import { cleanPicture } from "../../wasm/inn_wasm";
import { MADE_BY } from "../characters/examples";
import { redraw } from "../characters/pictures.svelte";
import { changedHere } from "../chat/sources";
import { withoutWaiting } from "../chat/waiting";
import type { Data } from "../data";
import { type LibraryApi, LibraryError } from "./api";
import { twoAtATime } from "./copy";
import { type Marked, marked } from "../characters/drafted";
import { type Behind, behind } from "../characters/ties";
import { mapsOf, piecesOf } from "./lines";
import type { Link, Source, Taken } from "./notes";
import { withPlayer } from "./private";

/** Something of the user's own that could be published. */
export type Own =
  | { kind: "character"; content: Piece }
  | { kind: "lorebook"; content: ImportedBook }
  /** `map` only if it goes along. */
  | { kind: "scene"; content: Scene; map?: OwnMap | undefined }
  | ({ kind: "story" } & OwnStory)
  | { kind: "map"; content: OwnMap };

/** What the pieces of a story are in it, where it has something of its own. */
export type InStory = Pick<Holdings, "characters" | "books">;

/** One map of a story or a scene, with what of it goes along. */
export interface OwnMap {
  id: string;
  name: string;
  summary: "";
  whole: WholeMaps;
  pick: MapPick;
  /** The look that it shows in while none is chosen. */
  look: string;
}

/** All that an item can be made from. */
export interface Holdings {
  characters: readonly Piece[];
  scenes: readonly Scene[];
  stories: readonly OwnStory[];
  kinds: readonly Kind[];
  books: readonly ImportedBook[];
  /** Only to say whom a tie leads to. None of them goes along. */
  personas?: readonly Piece[];
}

export const sourceOf = ({ kind, content }: Own): Source =>
  kind === "map"
    ? { kind, id: content.id, story: content.whole.story }
    : { kind, id: kind === "lorebook" ? content.book.id : content.id };

/** Undefined if it was deleted, and for a map, which has to be opened first. */
export function find({ kind, id }: Source, all: Holdings): Own | undefined {
  if (kind === "map") return undefined;
  const is = (one: { id: string }) => one.id === id;
  if (kind === "lorebook") {
    const content = all.books.find(({ book }) => is(book));
    return content && { kind, content };
  }
  if (kind === "character") {
    const content = all.characters.find(is);
    return content && { kind, content };
  }
  if (kind === "scene") {
    const content = all.scenes.find(is);
    return content && { kind, content };
  }
  const story = all.stories.find(({ content }) => is(content));
  return story && { kind, ...story };
}

export interface OwnStory {
  content: SavedRoleplay;
  here?: InStory;
  /** How many of its events stay behind, because they have not begun. */
  waiting?: number;
}

/** Where its characters and lorebooks are. */
const partsOf = (own: Own, all: Holdings) => (own.kind === "story" && own.here) || all;

const castOf = (own: Own, all: Holdings, { characters } = partsOf(own, all)): Piece[] =>
  own.kind === "scene" || own.kind === "story"
    ? own.content.cast.flatMap(({ piece }) => characters.find(({ id }) => id === piece) ?? [])
    : [];

/** The lorebooks that belong to it, for the user to tick. */
export function booksOf(own: Own, all: Holdings): ImportedBook[] {
  if (own.kind === "lorebook" || own.kind === "map") return [];
  const people = own.kind === "character" ? [own.content] : castOf(own, all);
  const direct = own.kind === "character" ? [] : own.content.books;
  const ids = new Set([...direct, ...people.flatMap(({ voice }) => voice?.books ?? [])]);
  return partsOf(own, all).books.filter(({ book }) => ids.has(book.id));
}

/** The pieces whose names or texts go along with a map. */
export function piecesIn({ whole, pick }: OwnMap): Piece[] {
  const places = new Set<string>(pick.places);
  return whole.pieces.filter(({ id }) => places.has(`piece:${id}`));
}

/** What the assistant wrote after it had read private things, and nobody has read over yet. */
export function unreadIn(own: Own, all: Holdings, books: readonly string[]): Marked[] {
  const book = ({ book, pieces }: ImportedBook): Marked[] => [
    { collection: "lorebook", parent: null, content: book },
    ...pieces.map((content): Marked => ({ collection: "lore", parent: book.id, content })),
  ];
  if (own.kind === "map") {
    const bookOf = (piece: Piece) =>
      all.books.find(({ pieces }) => pieces.some(({ id }) => id === piece.id))?.book.id ?? null;
    return marked(
      piecesIn(own.content).map(
        (content): Marked => ({ collection: "lore", parent: bookOf(content), content, story: own.content.whole.story }),
      ),
    );
  }
  const ticked = new Set(books);
  const placed = own.kind === "scene" && own.map ? piecesIn(own.map) : [];
  const itself: Marked[] =
    own.kind === "lorebook"
      ? book(own.content)
      : [{ collection: own.kind === "story" ? "chat" : own.kind, parent: null, content: own.content }];
  return marked([
    ...itself,
    ...castOf(own, all).map((content): Marked => ({ collection: "character", parent: null, content })),
    ...booksOf(own, all)
      .filter(({ book }) => ticked.has(book.id))
      .flatMap(book),
    // Those of the ticked lorebooks are in there already.
    ...booksOf(own, all)
      .filter(({ book }) => !ticked.has(book.id))
      .flatMap(({ book, pieces }) =>
        pieces
          .filter(({ id }) => placed.some((one) => one.id === id))
          .map((content): Marked => ({ collection: "lore", parent: book.id, content })),
      ),
  ]);
}

/** Someone in it begins a story with something in the Ledger, which no copy takes along. */
export const beginsWith = (own: Own, all: Holdings): boolean =>
  [...(own.kind === "character" ? [own.content] : []), ...castOf(own, all)].some(
    ({ voice }) => voice !== null && voice.ledger.lines.length + voice.ledger.outfits.length > 0,
  );

/** It has a note to the AIs that write, which no copy takes along. */
export const keepsNote = (own: Own): boolean =>
  (own.kind === "scene" || own.kind === "story") && Boolean(own.content.note?.text.trim());

/** Who made the maps that these were taken from, as long as they are in the library.
    Only the note of that says so when none of their places has a text. */
export const makersOfMaps = (
  { pick }: OwnMap,
  taken: readonly Taken[],
  entry: (item: string) => CatalogueEntry | undefined,
): string[] =>
  taken
    .filter(({ record }) => record === pick.map || pick.inner.includes(record))
    .flatMap(({ item }) => entry(item)?.creator.name ?? []);

/** Those who are to be asked first: neither the user nor InnKeeper with its examples. */
export const othersIn = (makers: Iterable<string>, mine: readonly { name: string }[]): string[] =>
  [...new Set(makers)].filter((one) => one !== MADE_BY && !mine.some(({ name }) => name === one));

/** Who made it, as far as it says so. Empty if the user did. */
export function makersOf(own: Own, all: Holdings, books: readonly string[]): string[] {
  const chosen = partsOf(own, all).books.filter(({ book }) => books.includes(book.id));
  const direct =
    own.kind === "lorebook"
      ? [own.content.book.creator, ...own.content.pieces.map(({ creator }) => creator)]
      : own.kind === "story"
        ? []
        : own.kind === "map"
          ? piecesIn(own.content).map(({ creator }) => creator)
          : [
              own.content.creator,
              ...(own.kind === "scene" && own.map ? piecesIn(own.map).map(({ creator }) => creator) : []),
            ];
  const names = [
    ...direct,
    ...castOf(own, all).map(({ creator }) => creator),
    ...chosen.flatMap(({ book, pieces }) => [book.creator, ...pieces.map(({ creator }) => creator)]),
  ];
  return [...new Set(names.filter(Boolean))];
}

export interface Draft {
  story: PublicStory;
  /** The private pictures, by their numbers in the story. */
  pictures: string[];
  numbers: Numbers;
  /** Titles of sections, and ties, that stay behind, because no AI may read them. */
  leftOut: string[];
  /** Who the ties lead to that stay behind, because these are not in the item. */
  tiesLeftOut: Behind[];
  tagsLeftOut: string[];
  /** What of a map never gets into the library. */
  beside?: MapBeside | undefined;
}

/** The front of an item, in words that may differ from the private ones. */
export const frontOf = ({ body, books }: PublicStory) =>
  body === "lorebook"
    ? books[0]!
    : "character" in body
      ? body.character
      : "scene" in body
        ? body.scene
        : body.map;

/** The texts that an AI or a reader gets as prose. Titles and trigger words stay. */
const PROSE = new Set(["line", "summary", "text", "examples", "instructions", "description", "point", "fact"]);

export function replaceNames(at: object, names: readonly string[]): void {
  for (const [key, value] of Object.entries(at)) {
    if (typeof value === "string" && PROSE.has(key)) {
      (at as Record<string, unknown>)[key] = names.reduce(withPlayer, value);
    } else if (key === "traits") {
      // Their names stand in a line of the text.
      for (const one of value as Trait[]) {
        one.name = names.reduce(withPlayer, one.name);
        one.text = names.reduce(withPlayer, one.text);
      }
    } else if (key === "ties") {
      for (const one of value as PublicTie[]) {
        one.what = names.reduce(withPlayer, one.what);
        one.line = names.reduce(withPlayer, one.line);
        // A tie leads to whoever plays, or to somebody else whose name only holds it.
        if (one.to === null && names.includes(one.name.trim())) one.name = "{{user}}";
      }
    } else if (typeof value === "object" && value) replaceNames(value, names);
  }
}

function preparedMap({ whole, pick, look }: OwnMap, kinds: readonly Kind[], numbers?: Numbers) {
  const [made, beside] = prepareMaps(whole, pick, kinds, numbers);
  keepLook(made, look);
  return { ...made, beside };
}

/** Elsewhere the app would guess another look, from the words of another story. */
function keepLook({ story }: Pick<Prepared, "story">, look: string) {
  for (const { theme } of mapsOf(story)?.maps ?? []) theme.from ||= look;
}

/** The scene with its map. A hidden place out of a lorebook that stays needs one for its name. */
function withMap(scene: Prepared, { whole, pick, look }: OwnMap, kinds: readonly Kind[]): Prepared {
  const made = addMaps(scene, whole, pick, kinds);
  finishMap(made, look, scene.story.books.length);
  return made;
}

/** What the engine leaves open of a map that came along: its look, and the name of the
    lorebook after the user's own ones. */
export function finishMap(made: Pick<Prepared, "story">, look: string, books: number): void {
  keepLook(made, look);
  for (const book of made.story.books.slice(books)) book.name = "Places on the map";
}

/** A map may have no name of its own, and shows the story's then. Elsewhere it goes
    by the item's, and so does the book with the texts of its places. */
function nameWithin({ body, books }: PublicStory) {
  if (body === "lorebook" || !("map" in body)) return;
  const { name, maps } = body.map;
  if (maps[0]) maps[0].name ||= mapName(name);
  for (const book of books) book.name ||= name;
}

/** The front may have another name in the library than the person's own has. */
function nameTies(story: PublicStory) {
  const names = new Map(piecesOf(story).map(({ number, name }) => [number, name]));
  for (const { ties = [] } of piecesOf(story)) {
    for (const tie of ties) if (tie.to !== null) tie.name = names.get(tie.to) ?? tie.name;
  }
}

/** The readable copy, before anything is sent. Throws an `EngineError`. */
export function draft(
  own: Own,
  all: Holdings,
  ticked: readonly string[],
  words: Link["words"],
  numbers?: Numbers,
  /** Ties that go along by name, though whom they lead to does not. */
  ties: readonly string[] = [],
): Draft {
  const texts = new Set<string>(own.kind === "map" ? own.content.pick.texts : []);
  const books =
    own.kind === "lorebook" ? [own.content] : booksOf(own, all).filter(({ book }) => ticked.includes(book.id));
  const cast = castOf(own, all);
  const what = (own: Exclude<Own, { kind: "map" }>): ToPublish =>
    own.kind === "character"
      ? { character: own.content }
      : own.kind === "lorebook"
        ? "lorebook"
        : own.kind === "scene"
          ? { scene: [own.content, cast] }
          : { story: [own.content, cast] };
  const prepared = (own: Exclude<Own, { kind: "map" }>) => {
    const made = prepareItem(what(own), books, all.kinds, all.characters, numbers, ties);
    return own.kind === "scene" && own.map ? withMap(made, own.map, all.kinds) : made;
  };
  const made =
    own.kind === "map" ? preparedMap(own.content, all.kinds, numbers) : { ...prepared(own), beside: undefined };
  const { story, beside } = made;
  const { ages = {}, without = [], ...front } = words;
  Object.assign(frontOf(story), front);
  if (own.kind === "map") nameWithin(story);
  nameTies(story);
  for (const piece of piecesOf(story)) piece.age = ages[piece.number] ?? piece.age;
  if (without.length) replaceNames(story, without);
  const sections = [
    ...(own.kind === "scene" || own.kind === "story" ? own.content.sections : []),
    ...(own.kind === "character" ? own.content.sections : []),
    ...(own.kind === "map" ? piecesIn(own.content).filter(({ id }) => texts.has(`piece:${id}`)) : []).flatMap(
      ({ sections }) => sections,
    ),
    ...cast.flatMap(({ sections }) => sections),
    ...books.flatMap(({ pieces }) => pieces.flatMap(({ sections }) => sections)),
  ];
  const left = new Set(made.left_out);
  const people = [
    ...(own.kind === "character" ? [own.content] : []),
    ...(own.kind === "map" ? piecesIn(own.content) : []),
    ...cast,
    ...books.flatMap(({ pieces }) => pieces),
  ];
  const known = [...all.characters, ...(all.personas ?? []), ...all.books.flatMap(({ pieces }) => pieces)];
  return {
    story,
    pictures: made.pictures,
    numbers: made.numbers,
    leftOut: [...sections.flatMap(({ id, title }) => (left.has(id) ? [title || "Untitled"] : [])), ...behind(people, made.left_out, known).map(({ label }) => label)],
    tiesLeftOut: behind(people, made.ties_left_out, known),
    tagsLeftOut: words.tags ? [] : made.tags_left_out,
    beside,
  };
}

/** Spelled as the library does, each once. */
export const tidy = (words: readonly string[]): string[] => [
  ...new Set(words.flatMap((word) => tidyLabel(word) ?? [])),
];

/** The server takes this much for one picture. */
const MAX_BYTES = 4 << 20;

export class PictureProblem extends Error {
  constructor(readonly code: "offline" | "unreadable" | "too_large") {
    super(code);
  }
}

/** Only the pixels of the private pictures, exactly as they will be sent. */
export async function redrawAll(
  data: Pick<Data, "loadPicture">,
  ids: readonly string[],
): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const drawn = new Map<string, Uint8Array<ArrayBuffer>>();
  await twoAtATime(ids, async (id) => {
    const bytes = await data.loadPicture(id).catch(() => {
      throw new PictureProblem("offline");
    });
    const fresh = await redraw(new Blob([bytes])).catch(() => {
      throw new PictureProblem("unreadable");
    });
    const clean = cleanPicture(fresh);
    if (!clean) throw new PictureProblem("unreadable");
    if (clean.length > MAX_BYTES) throw new PictureProblem("too_large");
    drawn.set(id, new Uint8Array(clean));
  });
  return drawn;
}

/** What the user sees on the last screen, and nothing else is sent. */
export interface Ready {
  creator: string;
  level: LibraryLevel;
  themes: string[];
  note: string;
  draft: Draft;
  drawn: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
  /** The item as it is in the library, for an update. */
  before?: LibraryItem;
  /** The published picture for a private one, from the last time. */
  known: Record<string, string>;
}

/**
 * What goes to the server. A picture that is not uploaded yet gets a stand-in, and
 * never its private id, so that no mistake could send one.
 */
export function asPublish(ready: Ready, uploaded: ReadonlyMap<string, string> = new Map()): Publish {
  const { creator, level, themes, note, draft, before } = ready;
  return {
    update: before ? { id: before.entry.id, base_revision: before.entry.revision } : null,
    creator,
    level,
    themes,
    pictures: draft.pictures.map((id) => published(ready, id) ?? uploaded.get(id) ?? crypto.randomUUID()),
    note: before ? note : "",
    story: draft.story,
  };
}

/** The id of a picture that the item already shows. */
export const published = ({ known, before }: Ready, id: string): string | undefined =>
  known[id] !== undefined && before?.pictures.includes(known[id]) ? known[id] : undefined;

/** Uploads what is new and publishes it. Only after the user confirmed. */
export class Sender {
  /** Kept for another try. */
  private readonly uploaded = new Map<string, string>();

  constructor(private readonly api: LibraryApi) {}

  async send(ready: Ready): Promise<Published & { pictures: Record<string, string> }> {
    // Refused here first, so that no picture goes up for nothing.
    checkPublish(asPublish(ready));
    const fresh = ready.draft.pictures.filter((id) => !published(ready, id) && !this.uploaded.has(id));
    await twoAtATime(fresh, async (id) => {
      this.uploaded.set(id, (await this.api.addPicture(ready.drawn.get(id)!)).id);
    });
    const item = asPublish(ready, this.uploaded);
    const pictures = Object.fromEntries(ready.draft.pictures.map((id, at) => [id, item.pictures[at]!]));
    const old = ready.before ? undefined : new Set((await this.api.mine()).items.map(({ id }) => id));
    try {
      const done = await this.api.publish(item);
      this.uploaded.clear();
      return { ...done, pictures };
    } catch (error) {
      if (!(error instanceof LibraryError) || error.code !== "offline") throw error;
      // The answer got lost, and the item may be there. Sending it again would
      // publish it twice.
      const { items } = await this.api.mine().catch(() => {
        throw error;
      });
      const done = items.find(({ id, revision, name }) =>
        ready.before
          ? id === ready.before.entry.id && revision === ready.before.entry.revision + 1
          : !old!.has(id) && name === frontOf(item.story).name,
      );
      if (!done) throw error;
      this.uploaded.clear();
      return { id: done.id, revision: done.revision, pictures };
    }
  }

  /** Takes back what was uploaded and not used. The server would do it after a day. */
  async discard(): Promise<void> {
    const ids = [...this.uploaded.values()];
    this.uploaded.clear();
    await Promise.allSettled(ids.map((id) => this.api.discardPicture(id)));
  }
}

/** Every story of the user's own that opens, as it is on the branch on screen. */
export async function storiesIn(data: Pick<Data, "get" | "list">): Promise<OwnStory[]> {
  const items = await data.list("chat");
  const stories = await Promise.all(
    items.map(async (item): Promise<OwnStory[]> => {
      if (item.state !== "open") return [];
      try {
        return [(await storyIn(data, openRoleplay(JSON.stringify(item.content)))) ?? []].flat();
      } catch (error) {
        if (error instanceof SavedError || error instanceof EngineError) return [];
        throw error;
      }
    }),
  );
  return stories.flat();
}

async function storyIn(
  data: Pick<Data, "get" | "list">,
  content: SavedRoleplay,
): Promise<OwnStory | undefined> {
  const whole = await changedHere(data, content, true);
  if (!whole) return { content };
  // The original could show what the person has hidden in the story.
  if (whole.unknown.length > 0) return undefined;
  const here = withoutWaiting(whole, whole.own, whole.branch);
  // A book that is only in this story, or that was deleted, has no name. What the
  // person calls their story is not for others to see.
  const books = here.books.map(({ book, pieces }) => ({
    book: { ...book, name: book.name || "Lore" },
    pieces,
  }));
  return {
    content: here.roleplay,
    here: { characters: [...new Set(here.pieces.values())], books },
    waiting: here.waiting,
  };
}
