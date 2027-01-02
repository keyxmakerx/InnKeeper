/**
 * Everything the rest of the app may use to talk to AI services. All failures
 * are an `AiError`. Stop anything with an `AbortSignal`, which throws the
 * signal's reason. Leaving the loop stops a reply too.
 */
import type { Accepts } from "../../protocol/Accepts";
import type { OfferedModel } from "../../protocol/OfferedModel";
import type { Picture } from "../../protocol/Picture";
import type { Question } from "../../protocol/Question";
import type { Setting } from "../../protocol/Setting";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { Utterance } from "../../protocol/Utterance";
import type { Voices } from "../../protocol/Voices";
import { core } from "./core";
import { decideGlobal, pictureGlobal, speakGlobal, streamGlobal, voicesGlobal } from "./global";
import { decideOwn, ownAccepts, pictureOwn, speakOwn, streamOwn, voicesOwn } from "./own";
import { AiError } from "./problem";
import type { OwnService } from "./service";
import { failed, worked } from "./spent";
import type { Chat, Readers, ReplyEvent } from "./stream";
import { alwaysThinks, lookUpThinking, sawThinking } from "./thinks";

export { contextOf } from "./context";
export { limitsUsed, listGlobalModels } from "./global";
export { askUsage, keepsRecord, listOwnModels, type ModelInfo } from "./own";
export { AiError, explain, LOCAL_HELP, type Problem } from "./problem";
export { isLocal, type OwnService, PRESETS, type Preset, staysHere } from "./service";
export { askAgain, checkWorks, lasts } from "./spent";
export { type Chat, type Readers, type ReplyEvent, sameService } from "./stream";
export { alwaysThinks, canSkipThinking, lookUpThinking, sawThinking, thinksByItself, usualEffort } from "./thinks";

/** Tokens for the thoughts of a model that thinks by itself, in work in the background. */
const TO_THINK = 4_000;
/** What a model surely holds, if nobody says. */
const SMALL_CONTEXT = 8_192;

/** How much of that fits beside what is asked and answered. Some services refuse more. */
function roomToThink({ messages }: Pick<Chat, "messages">, answer: number, context: number): number {
  const bytes = new TextEncoder().encode(messages.map(({ content }) => content).join("")).length;
  // A token has about four bytes, so this leaves something over.
  return Math.max(0, Math.min(TO_THINK, Math.floor(context - answer - bytes / 3)));
}

/** A service of the user's own, or a model the admin offers. */
export type Target = { own: OwnService } | { global: OfferedModel };

/** What a service was used for. Speech is counted by itself, because a reply has many parts. */
export type Use = "asked" | "aloud";
type Listener = (target: Target, use: Use) => void;
const listeners = new Set<Listener>();

/** Tells whenever a service has answered. Stop it with the function it gives. */
export function onUse(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function answered(target: Target, use: Use = "asked"): void {
  worked(target);
  for (const listener of listeners) listener(target, use);
}

/**
 * Asks for a reply. This, `decide`, `makePicture` and `speak` are the only ways to
 * send anything of a roleplay anywhere. They send nothing and throw `not_agreed`
 * unless `readers`, the list kept with the roleplay, has the target's `readerOf`.
 */
export async function* stream(
  target: Target,
  { background, context, ...chat }: Chat,
  readers: Readers,
  signal?: AbortSignal,
): AsyncGenerator<ReplyEvent> {
  if (background) {
    const { can_skip_thinking, low_saves, thinks_first } = await accepts(target);
    const params = { ...chat.params };
    if (background === "form" && can_skip_thinking) params.no_thoughts = true;
    else if (low_saves) params.reasoning_effort = "low";
    await lookUpThinking(target);
    const thinks = alwaysThinks(target) || (thinks_first && !params.no_thoughts);
    // A service counts thoughts and answer together.
    const answer = params.max_tokens;
    if (thinks && answer) params.max_tokens = answer + roomToThink(chat, answer, context ?? SMALL_CONTEXT);
    chat.params = params;
  }
  let first = true;
  const events =
    "own" in target
      ? streamOwn(target.own, chat, readers, signal)
      : streamGlobal(target.global, chat, readers, signal);
  try {
    for await (const event of events) {
      if (first) answered(target);
      first = false;
      // Without room for them, thoughts use up the whole answer, each time anew.
      if (background && event.type === "reasoning") sawThinking(target, chat.params.no_thoughts);
      yield event;
    }
  } catch (thrown) {
    throw failed(target, thrown);
  }
}

/**
 * Asks a model whose purpose is `decisions`, up to 16 questions about `state`,
 * which is plain text or a JSON object as text. For each question the answer has
 * how likely every option is, from 0 to 1 and in their order. For a question
 * without options it has one number: how likely yes is. It is `null` where the
 * model gave no valid answer, so every caller needs a way to go on without one.
 */
export async function decide(
  target: Target,
  state: string,
  questions: Question[],
  readers: Readers,
  signal?: AbortSignal,
): Promise<(number[] | null)[]> {
  try {
    const decided = await ("own" in target
      ? decideOwn(target.own, state, questions, readers, signal)
      : decideGlobal(target.global, state, questions, readers, signal));
    if (decided.type === "failed") throw new AiError(decided.code);
    answered(target);
    return decided.answers;
  } catch (thrown) {
    throw failed(target, thrown);
  }
}

/**
 * Has one picture made, which can take minutes. The file holds nothing but the
 * picture, and nothing keeps it: that is for the user to decide.
 *
 * Throws `keeps_record` before anything is sent if the program would write the
 * description down. For the user's own program they may want it `anyway`.
 */
export async function makePicture(
  target: Target,
  picture: Picture,
  readers: Readers,
  { anyway = false, signal }: { anyway?: boolean; signal?: AbortSignal } = {},
): Promise<Blob> {
  const asked =
    "own" in target
      ? pictureOwn(target.own, picture, readers, anyway, signal)
      : pictureGlobal(target.global, picture, readers, signal);
  const file = await asked.catch((thrown: unknown) => {
    throw failed(target, thrown);
  });
  answered(target);
  return new Blob([file as Uint8Array<ArrayBuffer>], { type: TYPES[file[0]!] ?? "" });
}

/**
 * Has one part of a message spoken, as a sound file that nothing keeps. Voices
 * come from `voicesOf`.
 */
export async function speak(
  target: Target,
  utterance: Utterance,
  readers: Readers,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const asked =
    "own" in target
      ? speakOwn(target.own, utterance, readers, signal)
      : speakGlobal(target.global, utterance, readers, signal);
  const sound = await asked.catch((thrown: unknown) => {
    throw failed(target, thrown);
  });
  answered(target, "aloud");
  return sound.buffer;
}

/** What a model for speech can speak with. Nothing of a roleplay is sent for it. */
export function voicesOf(target: Target, signal?: AbortSignal): Promise<Voices> {
  return "own" in target ? voicesOwn(target.own, signal) : voicesGlobal(target.global, signal);
}

/** By their first byte. The Rust side has checked that it is one of these. */
const TYPES: Record<number, string> = { 0x89: "image/png", 0xff: "image/jpeg", 0x52: "image/webp" };

/** What is added to every description. Show it beside the one of the user. */
export async function pictureWords(intimate: boolean): Promise<string> {
  return (await core()).pictureWords(intimate);
}

/** Models that refused `choices`, until the page is reloaded. */
const plain = new Set<string>();

/**
 * Asks for answers from a list instead of free text, as `choices` in
 * `ChatRequest` describes. Gives the number picked for each question, or `null`
 * where the model gave no valid answer. Every caller needs a way to go on
 * without one.
 */
export async function choose(
  target: Target,
  chat: Chat & { choices: number[] },
  readers: Readers,
  signal?: AbortSignal,
): Promise<(number | null)[]> {
  const { choices, ...free } = chat;
  const model = "own" in target ? `${target.own.id} ${target.own.model}` : target.global.id;
  const ask = async (asked: Chat) => {
    let reply = "";
    for await (const event of stream(target, asked, readers, signal)) {
      if (event.type === "delta") reply += event.text;
    }
    return reply;
  };
  let reply: string;
  if (plain.has(model)) {
    reply = await ask(free);
  } else {
    try {
      reply = await ask(chat);
    } catch (problem) {
      // Perhaps it does not know this way of asking. The words alone may do.
      if (!(problem instanceof AiError && problem.problem === "service_failed")) throw problem;
      reply = await ask(free);
      plain.add(model);
    }
  }
  const { readChoices } = await core();
  return JSON.parse(readChoices(Uint8Array.from(choices), reply)) as (number | null)[];
}

/** The rows of the settings screens. */
export async function settingsTable(): Promise<Setting[]> {
  return JSON.parse((await core()).settingsTable()) as Setting[];
}

/** Which settings the target's model uses, and whether it can run the assistant. */
export async function accepts(target: Target): Promise<Accepts> {
  return "global" in target ? target.global.accepts : ownAccepts(target.own);
}

/** What to add to a roleplay's list once the user agrees. */
export function readerOf(target: Target): ServiceRef {
  return "global" in target ? { global: target.global.reader } : { own: target.own.id };
}
