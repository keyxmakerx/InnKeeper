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
import { core } from "./core";
import { decideGlobal, pictureGlobal, streamGlobal } from "./global";
import { decideOwn, ownAccepts, pictureOwn, streamOwn } from "./own";
import { AiError } from "./problem";
import type { OwnService } from "./service";
import { failed, worked } from "./spent";
import type { Chat, Readers, ReplyEvent } from "./stream";

export { limitsUsed, listGlobalModels } from "./global";
export { askUsage, keepsRecord, listOwnModels, type ModelInfo } from "./own";
export { AiError, explain, LOCAL_HELP, type Problem } from "./problem";
export { isLocal, type OwnService, PRESETS, type Preset, staysHere } from "./service";
export { askAgain, checkWorks, lasts } from "./spent";
export { type Chat, type Readers, type ReplyEvent, sameService } from "./stream";

/** A service of the user's own, or a model the admin offers. */
export type Target = { own: OwnService } | { global: OfferedModel };

const listeners = new Set<(target: Target) => void>();

/** Tells whenever a service has answered. Stop it with the function it gives. */
export function onUse(listener: (target: Target) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function answered(target: Target): void {
  worked(target);
  for (const listener of listeners) listener(target);
}

/**
 * Asks for a reply. This, `decide` and `makePicture` are the only ways to send
 * anything of a roleplay anywhere. They send
 * nothing and throws `not_agreed` unless `readers`, the list kept with the
 * roleplay, has the target's `readerOf`.
 */
export async function* stream(
  target: Target,
  { isBackground, ...chat }: Chat,
  readers: Readers,
  signal?: AbortSignal,
): AsyncGenerator<ReplyEvent> {
  if (isBackground && (await accepts(target)).low_saves) {
    chat.params = { ...chat.params, reasoning_effort: "low" };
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
