import { SvelteMap } from "svelte/reactivity";
import { newPiece } from "../../engine";
import type { Collection } from "../../protocol/Collection";
import type { Piece } from "../../protocol/Piece";
import type { Reader } from "../../protocol/Reader";
import type { Section } from "../../protocol/Section";
import type { ModelRef } from "../../protocol/ModelRef";
import type { Choice, Models } from "../ai/mine.svelte";
import type { Change, Data, Draft, Item } from "../data";
import type { Said, Talk } from "./talk.svelte";

/** The parts of `Data` that the assistant uses, without a server or locks. */
export class Store {
  problem: string | null = null;
  private readonly items = new Map<string, Item>();
  private readonly listeners = new Set<(changes: Change[]) => void>();

  put(collection: Collection, content: { id: string }, parent: string | null = null): void {
    const { id } = content;
    this.items.set(id, { id, collection, parent, synced: true, state: "open", content });
    this.tell([{ id, collection, parent }]);
  }
  /** The record stays, but does not open. */
  breaks(id: string, state: "locked" | "damaged" | "newer"): void {
    const { collection, parent } = this.items.get(id)!;
    this.items.set(id, { id, collection, parent, synced: true, state });
    this.tell([{ id, collection, parent }]);
  }
  close(): void {
    this.problem = "closed";
    this.items.clear();
    this.tell([]);
  }
  get = async (id: string) => this.items.get(id);
  lying = async () => [];
  count = async (collection: Collection, parent: string | null = null) => (await this.list(collection, parent)).length;
  list = async (collection: Collection, parent: string | null = null) =>
    [...this.items.values()].filter((one) => one.collection === collection && one.parent === parent);
  save = async ({ id = crypto.randomUUID(), collection, parent, content }: Draft) => {
    this.put(collection, { ...(content as object), id }, parent ?? this.items.get(id)?.parent);
    return id;
  };
  remove = async (id: string) => {
    const gone = [...this.items.values()].filter((one) => one.id === id || one.parent === id);
    for (const one of gone) this.items.delete(one.id);
    this.tell(gone.map(({ id, collection, parent }) => ({ id, collection, parent })));
  };
  sync = async () => {};
  private readonly ids = new Map<string, string>();
  /** The same for the same words. */
  idFor = async (what: string) => {
    const id = this.ids.get(what) ?? crypto.randomUUID();
    this.ids.set(what, id);
    return id;
  };
  saveAll = async (drafts: Draft[]) => Promise.all(drafts.map((one) => this.save(one)));
  subscribe = (listener: (changes: Change[]) => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private tell(changes: Change[]): void {
    for (const listener of this.listeners) listener(changes);
  }
  get data(): Data {
    return this as unknown as Data;
  }
}

export const section = (title: string, text: string, reader: Reader = "everyone"): Section => ({
  id: crypto.randomUUID(),
  title,
  text,
  reader,
  locked: false,
  place: null,
  shows: null,
});

export const person = (name: string, part: Partial<Piece> = {}): Piece => ({
  ...newPiece({ built_in: "person" }, []),
  name,
  ...part,
});

export const modelsOf = (choices: Choice[], speakers: Choice[] = []): Models => {
  const picked = new SvelteMap<"keeper", ModelRef | null>();
  return {
    choices,
    services: [],
    offered: [],
    speakers,
    get keeper() {
      return picked.get("keeper") ?? null;
    },
    wantedFor: () => picked.get("keeper") ?? null,
    setKeeper: (ref: ModelRef | null) => void picked.set("keeper", ref),
    default: choices[0]?.ref ?? null,
    find: (ref: ModelRef) => choices.find((one) => JSON.stringify(one.ref) === JSON.stringify(ref)),
  } as unknown as Models;
};

/** The whole answer to what the person wrote last, whichever bubble its parts stand in. */
export function answerOf({ said }: Talk): Pick<Said, "found" | "published" | "links" | "drafts" | "clearings" | "maps"> {
  const all = said.slice(said.findLastIndex(({ from }) => from === "person") + 1);
  return {
    found: all.flatMap(({ found }) => found),
    published: all.flatMap(({ published }) => published),
    links: all.flatMap(({ links }) => links),
    drafts: all.flatMap(({ drafts }) => drafts),
    clearings: all.flatMap(({ clearings }) => clearings),
    maps: all.flatMap(({ maps }) => maps),
  };
}

/** Enough of somebody new, so that no more is asked of the AI. */
export const WHOLE = {
  sections: [
    { title: "Profile", text: "Works from the first light until the lamps go out. Came down from the hills at sixteen with one bag, and stayed because an old neighbour gave them a bed. The neighbour is gone now, and the house has been too quiet since. Writes to a sister once a month and hears back twice a year." },
    { title: "Appearance", text: "Tall and a little stooped, with cropped grey hair and pale eyes. Wears the same brown coat all year, mended at both elbows." },
    { title: "Personality", text: "Patient with children and short with anybody who hurries. Wants to be asked for advice and never offers it. Avoids talk of the hills. Bad at taking thanks, and worse at saying no to a friend." },
    { title: "Background", text: "Once left a sick friend alone for a night of work. The friend lived, and neither of them has ever spoken of it. Since then nobody who knocks is sent away." },
    { title: "Way of talking", text: "Low and slow, with long stops. Says less when angry, and asks about the weather when moved." },
  ],
  examples: 'Sam: "Did you sleep?"\nThem: "A little. The wind was loud."',
};

/** What happens by itself in a new scene, so that no more is asked of the AI. */
export const EVENTS = [
  { title: "Event 1: The bell", text: "The bell on the quay rings, and nobody is near the rope." },
  { title: "Event 2: The boat", text: "An empty boat drifts in with a lamp that still burns." },
];
