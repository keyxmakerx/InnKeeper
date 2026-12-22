import type { ChatEvent } from "../../protocol/ChatEvent";
import type { Decided } from "../../protocol/Decided";
import type { ErrorBody } from "../../protocol/ErrorBody";
import type { ErrorCode } from "../../protocol/ErrorCode";
import type { OfferedModel } from "../../protocol/OfferedModel";
import type { Question } from "../../protocol/Question";
import { AiError, type Problem } from "./problem";
import { type Chat, checkAgreed, checked, pieces, type Readers, type ReplyEvent } from "./stream";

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
  checkAgreed(readers, { global: model.reader });
  const response = await post("/api/relay/chat", model, chat, signal);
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

/** Asks a model the admin offers. */
export async function decideGlobal(
  model: OfferedModel,
  state: string,
  questions: Question[],
  readers: Readers,
  signal?: AbortSignal,
): Promise<Decided> {
  checkAgreed(readers, { global: model.reader });
  const response = await post("/api/relay/decide", model, { state, questions }, signal);
  try {
    return (await response.json()) as Decided;
  } catch {
    signal?.throwIfAborted();
    throw new AiError("interrupted");
  }
}

function post(path: string, model: OfferedModel, asked: object, signal?: AbortSignal) {
  const options = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...asked, model: model.id, reader: model.reader }),
  };
  return ask(path, options, signal);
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
