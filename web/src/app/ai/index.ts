/**
 * Everything the rest of the app may use to talk to AI services. All failures
 * are an `AiError`. Stop anything with an `AbortSignal`, which throws the
 * signal's reason. Leaving the loop stops a reply too.
 */
import type { Accepts } from "../../protocol/Accepts";
import type { OfferedModel } from "../../protocol/OfferedModel";
import type { Setting } from "../../protocol/Setting";
import { core } from "./core";
import { streamGlobal } from "./global";
import { ownAccepts, streamOwn } from "./own";
import { AiError } from "./problem";
import { type OwnService, originOf } from "./service";
import type { Chat, Readers, ReplyEvent } from "./stream";

export { listGlobalModels } from "./global";
export { listOwnModels, type ModelInfo } from "./own";
export { AiError, explain, LOCAL_HELP, type Problem } from "./problem";
export { isLocal, type OwnService, PRESETS, type Preset } from "./service";
export type { Chat, Readers, ReplyEvent } from "./stream";

/** A service of the user's own, or a model the admin offers. */
export type Target = { own: OwnService } | { global: OfferedModel };

/**
 * Asks for a reply. This is the only way to send a chat anywhere. It sends
 * nothing and throws `not_agreed` unless `readers`, the list kept with the
 * roleplay, has the target's `readerOf`.
 */
export function stream(
  target: Target,
  chat: Chat,
  readers: Readers,
  signal?: AbortSignal,
): AsyncGenerator<ReplyEvent> {
  return "own" in target
    ? streamOwn(target.own, chat, readers, signal)
    : streamGlobal(target.global, chat, readers, signal);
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
export function readerOf(target: Target): string {
  if ("global" in target) return target.global.reader;
  const origin = originOf(target.own.base_url);
  if (origin === null) throw new AiError("bad_address");
  return origin;
}
