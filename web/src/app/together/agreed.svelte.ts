import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../protocol/ServiceRef";
import { sameService } from "../ai/stream";
import type { Data } from "../data";
import { type Bookmark, bookmarks, type HostBook, type Person, withoutKeys } from "./book";
import type { ServiceShown } from "./parts";

/** What the others are told about an AI service, or undefined while that is not known. */
export type Describe = (service: ServiceRef) => Omit<ServiceShown, "id"> | undefined;

/** Who in a shared story has not said yes to exactly this service. Under another name it
 * is asked for anew. */
export function missingFor({ people, described }: HostBook, service: ServiceRef, describe: Describe): Person[] {
  const known = described.find((one) => sameService(one.service, service));
  // Without a connection it is still the one that everybody said yes to.
  const now = known && (describe(service) ?? known);
  const isIt = (one: ServiceShown) => one.id === known?.id && one.name === now?.name && one.local === now.local;
  return people.filter(({ gone, agreed }) => !gone && !agreed.services.some(isIt));
}

/** Asks everybody in the story whether these may read it. They hear of it while the host
 * has the story open. */
export const ask = (book: Bookmark<HostBook>, services: readonly ServiceRef[]): Promise<HostBook> =>
  book.change((now) => {
    const fresh = services.filter((one) => !now.wanted.some((other) => sameService(one, other)));
    return fresh.length > 0 ? { ...now, wanted: [...now.wanted, ...fresh] } : now;
  });

/**
 * Which AI services may read the stories in a person's own records. A story lists them
 * itself. In one that is shared, only those count that everybody else in it has said yes
 * to. Whatever sends something of a story asks here, and nowhere else.
 */
export class Agreements {
  private books: ReadonlyMap<string, Bookmark<HostBook>> = $state.raw(new Map());
  /** Shared too, and no service may read them. */
  private closed: ReadonlySet<string> = $state.raw(new Set());

  constructor(
    private readonly data: Data,
    private readonly describe: Describe,
  ) {}

  /** Call it right before anything goes out: another window may have let somebody in. */
  async read(): Promise<void> {
    const closed = await withoutKeys(this.data);
    const hosted = (await bookmarks(this.data)).filter((one): one is Bookmark<HostBook> => one.now.role === "host");
    this.closed = closed;
    this.books = new Map(hosted.map((one) => [one.now.chat, one]));
  }

  isShared(story: string): boolean {
    return this.books.has(story) || this.closed.has(story);
  }

  readersOf({ id, readers }: Pick<SavedRoleplay, "id" | "readers">): readonly ServiceRef[] {
    const book = this.books.get(id)?.now;
    if (this.closed.has(id)) return [];
    return book ? readers.filter((one) => missingFor(book, one, this.describe).length === 0) : readers;
  }

  /** Whether the others were asked already, and somebody has not said yes. */
  isAsked(story: string, service: ServiceRef): boolean {
    const book = this.books.get(story)?.now;
    // Nobody can be asked now.
    if (this.closed.has(story)) return true;
    return book !== undefined && book.wanted.some((one) => sameService(one, service)) && missingFor(book, service, this.describe).length > 0;
  }

  /** Instead of allowing it. Does nothing if the story is not shared any more. */
  async ask(story: string, service: ServiceRef): Promise<void> {
    const book = this.books.get(story);
    if (book) await ask(book, [service]);
  }
}
