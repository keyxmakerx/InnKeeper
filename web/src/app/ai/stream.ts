import type { ChatEvent } from "../../protocol/ChatEvent";
import type { ChatRequest } from "../../protocol/ChatRequest";
import type { ServiceRef } from "../../protocol/ServiceRef";
import { AiError } from "./problem";

/** What to say, without who says it. */
export type Chat = Omit<ChatRequest, "model" | "reader"> & {
  /** Work in the background, and Keeper's answers. For "facts" the model is asked to think
   * little, where that costs less than leaving it alone. For a "form", such as the Ledger's,
   * what is to be remembered or a few answers to pick from, it is told not to think at all,
   * if it can do that: a small Qwen thought past 6,000 tokens and remembered nothing. One that
   * thinks all the same gets room for it beside `max_tokens`, as far as `context` allows. */
  background?: "facts" | "form" | undefined;
  /** How many tokens the model reads and writes together, if that is known. */
  context?: number | null | undefined;
};

/**
 * The services that may read a roleplay, each as `readerOf` gives it. The user
 * agrees to each one.
 */
export type Readers = readonly ServiceRef[];

/** Whether both name the same service. The only place that compares two. */
export function sameService(a: ServiceRef, b: ServiceRef): boolean {
  return "own" in a ? "own" in b && a.own === b.own : "global" in b && a.global === b.global;
}

/** Both sending functions call this before anything else. */
export function checkAgreed(readers: Readers, service: ServiceRef): void {
  if (!readers.some((agreed) => sameService(agreed, service))) throw new AiError("not_agreed");
}

/** Failures are thrown as `AiError` instead. `done` is always the last event. A tool call
 * comes as soon as it is whole. If `refused` is thrown after it, forget it. */
export type ReplyEvent = Exclude<ChatEvent, { type: "error" }>;

/** Passes events on up to the first failure, and throws that. */
export function* checked(events: ChatEvent[]): Generator<ReplyEvent> {
  for (const event of events) {
    if (event.type === "error") throw new AiError(event.code, event.detail);
    yield event;
  }
}

/** The body as it arrives. Leaving the loop early hangs up. */
export async function* pieces(
  response: Response,
  signal?: AbortSignal,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const reader = response.body?.getReader();
  if (!reader) return;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } catch (thrown) {
    signal?.throwIfAborted();
    // Broken off. What came so far decides whether the reply is whole.
    if (!(thrown instanceof TypeError)) throw thrown;
  } finally {
    reader.cancel().catch(() => {});
  }
}
