import { SvelteMap } from "svelte/reactivity";
import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
import type { MyLibrary } from "../../protocol/MyLibrary";
import { sessionEnded } from "../account";
import type { Data } from "../data";
import { isSeen, type Seen } from "../../ui/library";
import { LibraryApi, LibraryError, type LibraryProblem } from "./api";
import { type Catalogue, EMPTY, follow, type Search, START } from "./catalogue";
import { laterFor } from "./later";
import { dropFollow, type Notes, readNotes, saveChoices, saveFollow, saveTaken, type Taken } from "./notes";
import { explain } from "./words";

/** What the library's screens share, for as long as one of them is open. */
export class Library {
  /** The choices are known. Nothing of the catalogue may show before that. */
  ready = $state(false);
  loading = $state(true);
  problem = $state("");
  private catalogue = $state.raw<Catalogue>(EMPTY);
  notes = $state.raw<Notes>({ choices: START, links: [], taken: [], follows: [] });
  /** What the user has published. Undefined until it is there. */
  mine = $state.raw<MyLibrary>();

  /** Kept here, so that coming back from an item finds the same list. */
  readonly find = $state<Search>({ kind: "all", words: "", tag: "", order: "newest" });
  scrolled = 0;
  /** How far down the list was drawn. */
  steps = $state(1);

  /** Everything the reader's choices show, the oldest change first. */
  readonly shown: readonly CatalogueEntry[] = $derived(
    this.ready ? [...this.catalogue.entries.values()].filter((one) => isSeen(one, this.notes.choices)) : [],
  );
  readonly hidden = $derived(this.ready ? this.catalogue.entries.size - this.shown.length : 0);
  /** Copies with a newer version in the library, as far as the choices show it. */
  readonly updates = $derived.by(() => {
    const taken = new Map(this.notes.taken.map((one) => [one.item, one]));
    return this.shown.flatMap((entry) => {
      const copy = taken.get(entry.id);
      return copy && entry.revision > Math.max(copy.revision, copy.passed) ? [{ entry, copy }] : [];
    });
  });

  /** What people the user follows published or changed since the user looked, the newest first.
      Only what the choices show, or the names would tell of the rest. */
  readonly news = $derived.by(() => {
    const follows = new Map(this.notes.follows.map(({ creator, seen }) => [creator, seen]));
    const updates = new Set(this.updates.map(({ entry }) => entry));
    return this.shown.flatMap((entry) => {
      const seen = follows.get(entry.creator.id);
      const known = seen?.get(entry.id) ?? 0;
      return seen && entry.revision > known && !updates.has(entry) ? [{ entry, isNew: !known }] : [];
    }).reverse();
  });
  /** Their names come from the library, so somebody who has nothing to show has none here. */
  readonly following = $derived.by(() => {
    const names = new Map(this.shown.map(({ creator }) => [creator.id, creator.name]));
    return this.notes.follows
      .flatMap(({ creator: id }) => (names.has(id) ? [{ id, name: names.get(id)! }] : []))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  private readonly urls = new SvelteMap<string, string>();
  private readonly asked = new Set<string>();
  private readonly unsubscribe: () => void;
  private running: Promise<void> | undefined;
  private reading: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly later: ReturnType<typeof laterFor>;

  constructor(
    readonly data: Data,
    readonly api: LibraryApi = new LibraryApi(),
  ) {
    this.later = laterFor(data);
    this.unsubscribe = data.subscribe((changes) => {
      if (data.problem !== "closed" && changes.some(({ collection }) => collection === "settings")) {
        void this.read();
      }
    });
    void this.read();
  }

  /** Any entry, also one that the choices hide. Ask `isShown` before showing it. */
  entry(id: string): CatalogueEntry | undefined {
    return this.ready ? this.catalogue.entries.get(id) : undefined;
  }

  isShown = (entry: CatalogueEntry) => isSeen(entry, this.notes.choices);

  /** Looks for what is new. */
  refresh(): Promise<void> {
    this.running ??= (async () => {
      this.loading = true;
      try {
        const next = await follow(this.api, this.catalogue);
        if (this.closed) return;
        this.catalogue = next;
        this.problem = "";
      } catch (error) {
        this.problem = this.say(error);
      } finally {
        this.loading = false;
        this.running = undefined;
      }
    })();
    return this.running;
  }

  async refreshMine(): Promise<void> {
    const mine = await this.api.mine();
    if (!this.closed) this.mine = mine;
  }

  /** What to tell the user about a failed call. */
  say(error: unknown, own?: Partial<Record<LibraryProblem, string>>): string {
    if (error instanceof LibraryError && error.code === "unauthorized") void sessionEnded();
    return explain(error, own);
  }

  private read(): Promise<void> {
    this.reading = this.reading.then(async () => {
      try {
        const notes = await readNotes(this.data);
        // A copy that was deleted needs no update.
        const there = await Promise.all(notes.taken.map(({ record }) => this.data.get(record)));
        if (this.closed) return;
        this.notes = {
          ...notes,
          taken: notes.taken.filter((_, at) => there[at]),
          follows: this.later.over(notes.follows),
        };
        this.ready = true;
      } catch (error) {
        // The store closed, and the shell takes the page away.
        if (this.data.problem !== "closed" && !this.closed) throw error;
      }
    });
    return this.reading;
  }

  async choose(choices: Seen): Promise<void> {
    this.notes = { ...this.notes, choices };
    await saveChoices(this.data, choices);
  }

  /** Says nothing more about this version. */
  pass(copy: Taken, revision: number): Promise<void> {
    return saveTaken(this.data, { ...copy, passed: revision });
  }

  // Following

  follows = (creator: string) => this.notes.follows.some((one) => one.creator === creator);

  private note(change: () => Promise<void>): Promise<void> {
    return this.later.inTurn(change).then(() => this.read());
  }

  /** What there is now counts as seen, also what the choices hide: turning a level on
      later must not make old things news. */
  follow(creator: string): Promise<void> {
    const seen = [...this.catalogue.entries.values()]
      .filter((one) => one.creator.id === creator)
      .map((one) => [one.id, one.revision] as const);
    return this.note(() => saveFollow(this.data, { creator, seen: new Map(seen) }, { begins: true }));
  }

  unfollow(creator: string): Promise<void> {
    return this.note(() => dropFollow(this.data, creator));
  }

  /** Those of them that are news, by who made them. */
  private unseen(entries: readonly CatalogueEntry[]): Map<string, Map<string, number>> {
    const unseen = new Map<string, Map<string, number>>();
    for (const { id, revision, creator } of entries) {
      const known = this.notes.follows.find((one) => one.creator === creator.id)?.seen;
      if (!known || (known.get(id) ?? 0) >= revision) continue;
      const some = unseen.get(creator.id) ?? new Map<string, number>();
      unseen.set(creator.id, some.set(id, revision));
    }
    return unseen;
  }

  /** The user looked at these. They are no news any more, and that is saved later. */
  saw(entries: readonly CatalogueEntry[]): void {
    const unseen = this.unseen(entries);
    if (!unseen.size) return;
    this.later.add(unseen);
    this.notes = { ...this.notes, follows: this.later.over(this.notes.follows) };
  }

  /** The user said so for all the news, which is saved at once. */
  async sawNews(): Promise<void> {
    const unseen = this.unseen(this.news.map(({ entry }) => entry));
    if (!unseen.size) return;
    const { entries } = this.catalogue;
    const still = (item: string) => entries.has(item);
    await this.note(async () => {
      for (const [creator, seen] of unseen) await saveFollow(this.data, { creator, seen }, { still });
    });
  }

  // Pictures

  /** Undefined until it is there. */
  picture(id: string | null | undefined): string | undefined {
    return id ? this.urls.get(id) : undefined;
  }

  /** Only for something that is on the screen: it tells the server what is read. */
  want(id: string | null | undefined): void {
    if (!id || this.asked.has(id)) return;
    this.asked.add(id);
    this.api.picture(id).then(
      (picture) => {
        if (!this.closed) this.urls.set(id, URL.createObjectURL(picture));
      },
      () => this.asked.delete(id),
    );
  }

  close(): void {
    this.closed = true;
    this.unsubscribe();
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }
}
