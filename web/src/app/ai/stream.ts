import type { ChatEvent } from "../../protocol/ChatEvent";
import type { ChatRequest } from "../../protocol/ChatRequest";
import { AiError } from "./problem";

/** What to say, without who says it. */
export type Chat = Omit<ChatRequest, "model" | "reader">;

/**
 * The services that may read a roleplay, by their `readerOf` name. The user
 * agrees to each one.
 */
export type Readers = readonly string[];

/** Failures are thrown as `AiError` instead. `done` is always the last event. */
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
): AsyncGenerator<Uint8Array> {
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
