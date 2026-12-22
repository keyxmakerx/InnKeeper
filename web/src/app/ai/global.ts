import type { ChatEvent } from "../../protocol/ChatEvent";
import type { ErrorBody } from "../../protocol/ErrorBody";
import type { ErrorCode } from "../../protocol/ErrorCode";
import type { OfferedModel } from "../../protocol/OfferedModel";
import { AiError, type Problem } from "./problem";
import { type Chat, checked, globalReader, pieces, type Readers, type ReplyEvent } from "./stream";

const PROBLEMS: Partial<Record<ErrorCode, Problem>> = {
  unauthorized: "signed_out",
  not_found: "model_gone",
  conflict: "model_moved",
  rate_limited: "slow_down",
  allowance_spent: "allowance_spent",
  too_large: "context_too_long",
};

/** The models the admin offers to everyone. */
export async function listGlobalModels(signal?: AbortSignal): Promise<OfferedModel[]> {
  const response = await ask("/api/relay/models", {}, signal);
  return (await response.json()) as OfferedModel[];
}

/**
 * Streams a reply from a model the admin offers. The text passes through our
 * server's memory on the way.
 */
export async function* streamGlobal(
  model: OfferedModel,
  chat: Chat,
  readers: Readers,
  signal?: AbortSignal,
): AsyncGenerator<ReplyEvent> {
  if (!readers.includes(globalReader(model))) throw new AiError("not_agreed");
  const response = await ask(
    "/api/relay/chat",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...chat, model: model.id, reader: model.reader }),
    },
    signal,
  );
  const decoder = new TextDecoder();
  let waiting = "";
  for await (const piece of pieces(response, signal)) {
    const events = (waiting + decoder.decode(piece, { stream: true })).split("\n\n");
    waiting = events.pop() ?? "";
    for (const event of events) {
      // The rest are comments that keep the connection open.
      if (!event.startsWith("data: ")) continue;
      const parsed = read(event.slice("data: ".length));
      yield* checked([parsed]);
      if (parsed.type === "done") return;
    }
  }
  throw new AiError("interrupted");
}

function read(json: string): ChatEvent {
  try {
    return JSON.parse(json) as ChatEvent;
  } catch {
    // The error of the parser quotes the text, and could end up in a console.
    throw new AiError("interrupted");
  }
}

async function ask(path: string, options: RequestInit, signal?: AbortSignal): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, { ...options, signal: signal ?? null });
  } catch {
    signal?.throwIfAborted();
    throw new AiError("interrupted");
  }
  if (response.ok) return response;
  const body = (await response.json().catch(() => null)) as ErrorBody | null;
  throw new AiError((body && PROBLEMS[body.code]) || "service_failed");
}
