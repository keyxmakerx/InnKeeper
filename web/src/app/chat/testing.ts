import { copyExample, examples } from "../characters/examples";
import { recordsOf } from "../characters/records";
import { newPersona } from "../characters/personas";
import type { ChatParams } from "../../protocol/ChatParams";
import type { ModelRef } from "../../protocol/ModelRef";
import type { Piece } from "../../protocol/Piece";
import type { Scene } from "../../protocol/Scene";
import type { SceneDirector } from "../../protocol/SceneDirector";
import type { Tuning } from "../../protocol/Tuning";
import type { decide, ReplyEvent, stream } from "../ai";
import { checkAgreed } from "../ai/stream";
import type { Choice } from "../ai/mine.svelte";
import type { Change, Conflict, Data, Draft, Item } from "../data";
import { beginFrom, draftsOf } from "./begin";
import { MOST_REMEMBERED } from "../memory/memory.svelte";
import { MOST_ANSWERED } from "./ledger.svelte";
import { MOST_NOTICED, MOST_PICKED, Playing } from "./playing.svelte";

/** The question about lore. */
const LORE =
  "Which background knowledge matters for what happens or is talked about in the last message?";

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
    count: async (collection: string, parent: string | null = null) =>
      [...items.values()].filter((item) => item.collection === collection && item.parent === parent).length,
    list: async (collection: string, parent: string | null = null) =>
      [...items.values()].filter((one) => one.collection === collection && one.parent === parent),
    fetchPage: async () => null,
    idFor: async (what: string) => {
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(what)));
      const hex = Array.from(hash.slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
      return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
    },
    tell,
    /** Replaced by tests in which something arrives. */
    sync: async () => {},
    conflicts: async (): Promise<Conflict[]> => [],
    keepPictures: async (_record: string, _used: string[]) => {},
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
    /** Nothing lies in the trash can of a test that does not say so. */
    lying: async () => [],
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
export type Answer = string | Error | "never" | { begins: string } | ((asked: string) => string) | { waits: Promise<string> };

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
  /** The settings of each reply that was asked for, and what the user has set. */
  const params: ChatParams[] = [];
  const tuning: { own: Tuning | null } = { own: null };
  /** What the Ledger asks goes by itself, and is answered from `changes`. A function
   * gives the forms for what it is asked. */
  const read: string[] = [];
  const changes: (object[] | string | Error | ((asked: string) => object | Promise<object | string>))[] = [];
  /** What memory asks goes by itself, and is answered from `finds`. */
  const remembering: string[] = [];
  const finds: (object | string | Error)[] = [];
  /** What is asked once something that came by itself is over, and what is said to have changed. */
  const over: string[] = [];
  const stays: (object[] | string | Error)[] = [];
  /** The questions what the user enjoys, and what is said to them. */
  const noticing: string[] = [];
  const noticed: string[] = [];
  /** The questions who is next, and what is said to them. */
  const questions: string[] = [];
  const picks: Answer[] = [];
  /** What a model that writes is asked when it directs, and what it writes then. */
  const forms: string[] = [];
  const fills: (string | Error | ((form: string) => string))[] = [];
  const pretend: typeof stream = async function* (_target, chat, readers, signal) {
    checkAgreed(readers, service);
    const text = chat.messages.map(({ content }) => content).join("\n");
    if (chat.params?.max_tokens === MOST_ANSWERED) {
      read.push(text);
      const found = changes.shift() ?? [];
      if (found instanceof Error) throw found;
      const says = typeof found === "function" ? await found(text) : { changes: found };
      yield { type: "delta", text: typeof found === "string" ? found : JSON.stringify(says) } as ReplyEvent;
      return;
    }
    if (chat.params?.max_tokens === MOST_REMEMBERED) {
      remembering.push(text);
      const found = finds.shift() ?? { scenes: [{ text: "They talked." }], memories: [] };
      if (found instanceof Error) throw found;
      const answer = typeof found === "string" ? found : JSON.stringify(found);
      yield { type: "delta", text: answer } as ReplyEvent;
      return;
    }
    if (chat.messages[0]!.content.startsWith("You read a scene of a story in which something happened")) {
      over.push(text);
      const found = stays.shift() ?? [];
      if (found instanceof Error) throw found;
      yield { type: "delta", text: typeof found === "string" ? found : JSON.stringify({ changes: found }) } as ReplyEvent;
      return;
    }
    if (chat.params?.max_tokens === MOST_NOTICED) {
      noticing.push(text);
      yield { type: "delta", text: noticed.shift() ?? "NONE" } as ReplyEvent;
      return;
    }
    if (chat.messages[0]!.content.startsWith("You help run an interactive story. You never")) {
      forms.push(text);
      const filled = fills.shift() ?? "";
      if (filled instanceof Error) throw filled;
      yield { type: "delta", text: typeof filled === "function" ? filled(text) : filled } as ReplyEvent;
      return;
    }
    const isQuestion = chat.params?.max_tokens === MOST_PICKED;
    (isQuestion ? questions : asked).push(text);
    if (!isQuestion) params.push(chat.params ?? {});
    const given = isQuestion ? (picks.shift() ?? "Who knows?") : (answers.shift() ?? "Hm.");
    const answer = typeof given === "object" && "waits" in given ? await given.waits : given;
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
  /** What the user picked for all stories. */
  const usual: { background: ModelRef | null } = { background: null };
  /** The model that may direct. What it is asked, and what it says to each question
   * by the start of its words. It is unsure about everything else. */
  const decider: Choice = { ...model, ref: { service: { own: crypto.randomUUID() }, model: "tiny" } };
  const directing: { state: string; asks: string[] }[] = [];
  const directions: (Record<string, string | boolean> | Error | "never")[] = [];
  /** What it was told when it was asked for lore that fits, and what it picks by name. */
  const loreAsked: { state: string; names: string[] }[] = [];
  const lore: string[] = [];
  const pretendToDecide: typeof decide = async (_target, state, questions, readers, signal) => {
    checkAgreed(readers, decider.ref.service);
    if (questions[0]!.ask === LORE) {
      const names = (questions[0]!.options ?? []).map(({ name }) => name);
      loreAsked.push({ state, names });
      return [names.map((name) => (lore.includes(name) ? 0.45 : 0.01))];
    }
    directing.push({ state, asks: questions.map(({ ask }) => ask) });
    const says = directions.shift() ?? {};
    if (says instanceof Error) throw says;
    if (says === "never") {
      await new Promise((_, fail) => signal?.addEventListener("abort", () => fail(signal.reason)));
    }
    return questions.map(({ ask, options = [] }) => {
      const said = Object.entries(says).find(([begins]) => ask.startsWith(begins))?.[1];
      if (said === undefined) return null;
      if (typeof said === "boolean") return [said ? 0.95 : 0.05];
      return options.map(({ name }) => (name.startsWith(said) ? 0.95 : 0.01));
    });
  };
  const options = {
    data,
    isShared: () => false,
    id: roleplay.id,
    models: () => [model],
    fallback: () => model.ref,
    background: () => usual.background,
    tuningOf: () => tuning.own,
    deciders: () => [decider],
    stream: pretend,
    decide: pretendToDecide,
  };
  const playing = new Playing(options);
  await playing.open();
  const ids = [...cast.values()].map(({ id, name }) => [name.split(" ")[0]!, { character: id }] as const);
  const who = Object.fromEntries(ids) as Cast;
  const { story } = playing;
  /** Has the scene directed, and allows that model to read it. */
  const direct = (what: Partial<SceneDirector> = {}) =>
    story.save([], (now) => ({
      ...now,
      director: { ...now.director, model: decider.ref, ...what },
      readers: [...now.readers, decider.ref.service],
    }));
  return { options, model, params, tuning, usual, direct, decider, directing, directions, loreAsked, lore, forms, fills, playing, story, store, asked, answers, questions, picks, read, remembering, finds, over, stays, noticing, noticed, data, changes, who, scene, persona, pieces: cast };
}
