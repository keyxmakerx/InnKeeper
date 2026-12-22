import type { ChatEvent } from "../../protocol/ChatEvent";
import type { ChatRequest } from "../../protocol/ChatRequest";
import type { OfferedModel } from "../../protocol/OfferedModel";
import { AiError } from "./problem";
import type { OwnService } from "./service";

/** What to say, without who says it. */
export type Chat = Omit<ChatRequest, "model" | "reader">;

/**
 * The services that may read a roleplay, by their `readerOf` name. The user
 * agrees to each one.
 */
export type Readers = readonly string[];

/**
 * Both kinds are names in one list, and the server sees the ids of a user's own
 * records. It must not be able to offer a model that passes for one of them. So
 * the version of the id, its 15th character, says which kind it is.
 */
const named = (version: "4" | "8", id: string) => id.slice(0, 14) + version + id.slice(15);
export const ownReader = ({ id }: Pick<OwnService, "id">) => named("4", id);
export const globalReader = ({ reader }: Pick<OfferedModel, "reader">) => named("8", reader);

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
