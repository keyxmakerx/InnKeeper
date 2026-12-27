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
export function answerOf({ said }: Talk): Pick<Said, "found" | "published" | "links" | "drafts" | "clearings"> {
  const all = said.slice(said.findLastIndex(({ from }) => from === "person") + 1);
  return {
    found: all.flatMap(({ found }) => found),
    published: all.flatMap(({ published }) => published),
    links: all.flatMap(({ links }) => links),
    drafts: all.flatMap(({ drafts }) => drafts),
    clearings: all.flatMap(({ clearings }) => clearings),
  };
}
