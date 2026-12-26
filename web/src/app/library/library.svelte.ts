import { SvelteMap } from "svelte/reactivity";
import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
import type { MyLibrary } from "../../protocol/MyLibrary";
import { sessionEnded } from "../account";
import type { Data } from "../data";
import { isSeen, type Seen } from "../../ui/library";
import { LibraryApi, LibraryError, type LibraryProblem } from "./api";
import { type Catalogue, EMPTY, follow, type Search, START } from "./catalogue";
import { type Notes, readNotes, saveChoices, saveTaken, type Taken } from "./notes";
import { explain } from "./words";

/** What the library's screens share, for as long as one of them is open. */
export class Library {
  /** The choices are known. Nothing of the catalogue may show before that. */
  ready = $state(false);
  loading = $state(true);
  problem = $state("");
  private catalogue = $state.raw<Catalogue>(EMPTY);
  notes = $state.raw<Notes>({ choices: START, links: [], taken: [] });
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

  private readonly urls = new SvelteMap<string, string>();
  private readonly asked = new Set<string>();
  private readonly unsubscribe: () => void;
  private running: Promise<void> | undefined;
  private reading: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(
    readonly data: Data,
    readonly api: LibraryApi = new LibraryApi(),
  ) {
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
        this.notes = { ...notes, taken: notes.taken.filter((_, at) => there[at]) };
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
