import { copyExample, examples } from "../characters/examples";
import { recordsOf } from "../characters/records";
import { newPersona } from "../characters/personas";
import type { Piece } from "../../protocol/Piece";
import type { Scene } from "../../protocol/Scene";
import type { ReplyEvent, stream } from "../ai";
import { checkAgreed } from "../ai/stream";
import type { Choice } from "../ai/mine.svelte";
import type { Change, Data, Draft, Item } from "../data";
import { beginFrom, draftsOf } from "./begin";
import { MOST_ANSWERED } from "./ledger.svelte";
import { MOST_PICKED, Playing } from "./playing.svelte";

/** Stands in for the encrypted store in tests. */
export function pretendData() {
  const items = new Map<string, Item>();
  const listeners = new Set<(changes: readonly Change[]) => void>();
  const tell = (changes: readonly Change[]) => {
    for (const listener of [...listeners]) listener(changes);
  };
  const store = {
    problem: null as Data["problem"],
    fails: false,
    items,
    get: async (id: string) => items.get(id),
    list: async (collection: string, parent: string | null = null) =>
      [...items.values()].filter((one) => one.collection === collection && one.parent === parent),
    fetchPage: async () => null,
    /** Replaced by tests in which something arrives. */
    sync: async () => {},
    saveAll: async (drafts: Draft[]) => {
      if (store.fails) throw new Error("the disk is full");
      const saved = drafts.map(({ id = crypto.randomUUID(), collection, parent = null, content }) => {
        const item: Item = { id, collection, parent, synced: true, state: "open", content };
        items.set(id, structuredClone(item));
        return item;
      });
      tell(saved);
      return saved.map(({ id }) => id);
    },
    remove: async (id: string) => {
      const item = items.get(id);
      items.delete(id);
      if (item) tell([item]);
    },
    save: async (draft: Draft) => (await store.saveAll([draft]))[0]!,
    subscribe: (listener: (changes: readonly Change[]) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close: () => {
      store.problem = "closed";
      tell([]);
    },
  };
  return { store, data: store as unknown as Data };
}

/** What the pretend AI does with one request. */
export type Answer = string | Error | "never" | { begins: string } | ((asked: string) => string);

type Cast = Record<"Marta" | "Osric" | "Pim", { character: string }>;

/** Begins the inn story as Sam, with an AI that says what it is told to. */
export async function playInn(answers: Answer[] = [], talk = { limit: 5, pause: 0 }) {
  const { store, data } = pretendData();
  const records = recordsOf(await copyExample(examples[0]!, []));
  const pieces = records.filter(({ collection }) => collection === "character");
  const cast = new Map(pieces.map(({ id, content }) => [id, content as Piece]));
  const scene = records.at(-1)!.content as Scene;
  const persona = newPersona("Sam", "Tall.");
  const made = beginFrom(scene, persona, scene.openings[0], cast);
  const service = { own: crypto.randomUUID() };
  const roleplay = { ...made.roleplay, talk, readers: [service] };
  await store.saveAll([
    ...records,
    { id: persona.id, collection: "persona", parent: null, content: persona },
    ...draftsOf({ ...made, roleplay }),
  ]);

  const model: Choice = {
    ref: { service, model: "small" },
    target: { own: {} } as Choice["target"],
    name: "small",
    service: "Attic",
    context_tokens: 8000,
  };
  const asked: string[] = [];
  /** What the Ledger asks goes by itself, and is answered from `changes`. */
  const read: string[] = [];
  const changes: (object[] | Error)[] = [];
  /** The questions who is next, and what is said to them. */
  const questions: string[] = [];
  const picks: Answer[] = [];
  const pretend: typeof stream = async function* (_target, chat, readers, signal) {
    checkAgreed(readers, service);
    const text = chat.messages.map(({ content }) => content).join("\n");
    if (chat.params?.max_tokens === MOST_ANSWERED) {
      read.push(text);
      const found = changes.shift() ?? [];
      if (found instanceof Error) throw found;
      yield { type: "delta", text: JSON.stringify({ changes: found }) } as ReplyEvent;
      return;
    }
    const isQuestion = chat.params?.max_tokens === MOST_PICKED;
    (isQuestion ? questions : asked).push(text);
    const answer = isQuestion ? (picks.shift() ?? "Who knows?") : (answers.shift() ?? "Hm.");
    const begins = typeof answer === "object" && "begins" in answer;
    if (begins) yield { type: "delta", text: answer.begins } as ReplyEvent;
    if (begins || answer === "never") {
      await new Promise((_, fail) => {
        const stop = () => fail(new DOMException("Stopped", "AbortError"));
        if (signal?.aborted) stop();
        signal?.addEventListener("abort", stop);
      });
    }
    if (answer instanceof Error) throw answer;
    yield { type: "delta", text: typeof answer === "function" ? answer(text) : answer } as ReplyEvent;
    yield { type: "done", reason: "stop" } as ReplyEvent;
  };
  const playing = new Playing({
    data,
    id: roleplay.id,
    models: () => [model],
    fallback: () => model.ref,
    stream: pretend,
  });
  await playing.story.open();
  const ids = [...cast.values()].map(({ id, name }) => [name.split(" ")[0]!, { character: id }] as const);
  const who = Object.fromEntries(ids) as Cast;
  const { story } = playing;
  return { playing, story, store, asked, answers, questions, picks, read, changes, who, scene, persona, pieces: cast };
}
