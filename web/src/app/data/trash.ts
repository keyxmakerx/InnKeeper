import type { Confirmed, LocalRecords, Pending } from "./local";

/**
 * One deletion that can still be taken back. The things themselves stay where they are,
 * sealed as before, and `Data` hides them with all that is below them. No name is in
 * here: the page reads those from the things.
 */
export interface Trash {
  about: "trash";
  form: 1;
  /** When it went in, in milliseconds since 1970 by the server's clock. Null until the
   * server has said what time it is: nothing is cleared by a clock that could be wrong. */
  at: number | null;
  /** What the person picked. The rest of `things` went along. */
  chosen: string[];
  things: Thrown[];
  /** Where the people among them stood, to put them back. */
  places: Place[];
  /** The scenes that had one of the lorebooks. */
  books: { scene: string; book: string }[];
}

export interface Thrown {
  id: string;
  /**
   * The versions of the thing and of all below it, added up, so that a change made since
   * is noticed. 0 once it is being deleted for good. That takes no more room than before,
   * so it also works where there is none left, and nobody can take it out again.
   */
  sum: number;
}

/** Of one person in one scene. */
export interface Place {
  scene: string;
  /** Their line in the cast. */
  member: { piece: string; [field: string]: unknown };
  /** The group they were in, in case it is gone by then. */
  group: { id: string; [field: string]: unknown } | null;
  /** The ways to begin in which they spoke, and those in which they were there. */
  speaks: string[];
  stands: string[];
}

const isObject = (what: unknown): what is Record<string, unknown> =>
  typeof what === "object" && what !== null && !Array.isArray(what);
const isTexts = (what: unknown): what is string[] =>
  Array.isArray(what) && what.every((one) => typeof one === "string");
const isSum = (what: unknown) => Number.isSafeInteger(what) && (what as number) >= 0;

const isThrown = (what: unknown) => isObject(what) && typeof what.id === "string" && isSum(what.sum);
const isPlace = (what: unknown) =>
  isObject(what) &&
  typeof what.scene === "string" &&
  isObject(what.member) &&
  typeof what.member.piece === "string" &&
  (what.group === null || (isObject(what.group) && typeof what.group.id === "string")) &&
  isTexts(what.speaks) &&
  isTexts(what.stands);
const isBook = (what: unknown) =>
  isObject(what) && typeof what.scene === "string" && typeof what.book === "string";

/** Anything else hides nothing, and nothing is deleted because of it. */
export function isTrash(content: unknown): content is Trash {
  if (!isObject(content) || content.about !== "trash" || content.form !== 1) return false;
  const { at, chosen, things, places, books } = content;
  return (
    (at === null || isSum(at)) &&
    isTexts(chosen) &&
    Array.isArray(things) && things.every(isThrown) &&
    Array.isArray(places) && places.every(isPlace) &&
    Array.isArray(books) && books.every(isBook)
  );
}

/** Without these things. With none left the record can go. */
export function without(trash: Trash, gone: ReadonlySet<string>): Trash {
  return {
    ...trash,
    chosen: trash.chosen.filter((id) => !gone.has(id)),
    things: trash.things.filter(({ id }) => !gone.has(id)),
    places: trash.places.filter(({ member }) => !gone.has(member.piece)),
    books: trash.books.filter(({ book }) => !gone.has(book)),
  };
}

/** With these places beside those that it knows. The same object if it knows them all. */
export function withPlaces(trash: Trash, places: readonly Place[], books: Trash["books"]): Trash {
  const at = (one: Place) => `${one.scene} ${one.member.piece}`;
  const [known, held] = [new Set(trash.places.map(at)), new Set(trash.books.map(({ scene, book }) => `${scene} ${book}`))];
  const newPlaces = places.filter((one) => !known.has(at(one)));
  const newBooks = books.filter(({ scene, book }) => !held.has(`${scene} ${book}`));
  if (newPlaces.length + newBooks.length === 0) return trash;
  return { ...trash, places: [...trash.places, ...newPlaces], books: [...trash.books, ...newBooks] };
}

/**
 * One of two versions, so that nobody is ever asked. Things only leave such a record, so
 * what one side took out is out. The exception is what the other device is deleting for
 * good by now: `theirs` is what the server has, and that has been promised.
 */
export function settled(mine: Trash, theirs: Trash): Trash {
  const ours = new Map(mine.things.map((one) => [one.id, one.sum]));
  const gone = new Set(theirs.things.filter(({ id, sum }) => sum !== 0 && !ours.has(id)).map(({ id }) => id));
  // Nor does it stay noted where somebody stood who is out over there.
  const there = new Set(theirs.things.map(({ id }) => id));
  const lost = new Set(mine.things.flatMap(({ id }) => (there.has(id) ? [] : [id])));
  const known = without(mine, lost);
  const left = without(withPlaces(theirs, known.places, known.books), gone);
  const at = mine.at === null || (theirs.at !== null && theirs.at > mine.at) ? theirs.at : mine.at;
  // The sum that belongs to the time that counts.
  const later = at === theirs.at ? undefined : ours;
  const things = left.things.map(({ id, sum }) => ({
    id,
    sum: sum === 0 || ours.get(id) === 0 ? 0 : (later?.get(id) ?? sum),
  }));
  return { ...left, at, things };
}

/** What lies in the trash can, from the records that say so. */
export class Lying {
  /** Each record of the settings that opens, by its id. */
  private known = new Map<string, { blob: string; trash: Trash | undefined }>();
  /** The number of changes to the local copy that this was read at. */
  private at: number | undefined;
  private ids: ReadonlySet<string> = new Set();
  private reading: Promise<unknown> = Promise.resolve();
  /** The one that has not begun yet. */
  private next: Promise<ReadonlySet<string>> | undefined;

  constructor(
    private readonly local: Pick<LocalRecords, "changes" | "in">,
    /** Undefined if it does not open. */
    private readonly open: (row: Confirmed | Pending) => Promise<unknown>,
  ) {}

  /** The ids of the things themselves, as the local copy has them now. Another tab may
   * have changed it a moment ago. */
  now(): Promise<ReadonlySet<string>> {
    // One after the other, so that none of them sees half of it. Whoever asks before the
    // next one begins shares it, because a page can ask for thousands of things at once.
    this.next ??= this.reading.catch(() => undefined).then(() => {
      this.reading = this.next!;
      this.next = undefined;
      return this.read();
    });
    return this.next;
  }

  private async read(): Promise<ReadonlySet<string>> {
    const at = await this.local.changes();
    if (at === this.at) return this.ids;
    const known = new Map<string, { blob: string; trash: Trash | undefined }>();
    for (const row of await this.local.in("settings", "")) {
      if (row.blob === null) continue;
      const before = this.known.get(row.id);
      if (before?.blob === row.blob) {
        known.set(row.id, before);
        continue;
      }
      const content = await this.open(row);
      // One that does not open may do so later, with a key that comes from elsewhere.
      if (content === undefined) continue;
      known.set(row.id, { blob: row.blob, trash: isTrash(content) ? content : undefined });
    }
    this.known = known;
    this.at = at;
    this.ids = new Set(this.all().flatMap(({ trash }) => trash.things.map(({ id }) => id)));
    return this.ids;
  }

  /** Every deletion that can be taken back, as of the last `now`. */
  all(): { id: string; trash: Trash }[] {
    return [...this.known].flatMap(([id, { trash }]) => (trash ? [{ id, trash }] : []));
  }

  /** After learning a key that may open more. */
  forget(): void {
    this.at = undefined;
  }
}
