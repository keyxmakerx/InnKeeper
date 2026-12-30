import type { ChatEvent } from "../../protocol/ChatEvent";
import type { Decided } from "../../protocol/Decided";
import type { ErrorBody } from "../../protocol/ErrorBody";
import type { ErrorCode } from "../../protocol/ErrorCode";
import type { OfferedModel } from "../../protocol/OfferedModel";
import type { OwnUse } from "../../protocol/OwnUse";
import type { Picture } from "../../protocol/Picture";
import type { PictureFailed } from "../../protocol/PictureFailed";
import type { Question } from "../../protocol/Question";
import type { RelayErrorCode } from "../../protocol/RelayErrorCode";
import type { SpeechFailed } from "../../protocol/SpeechFailed";
import type { Utterance } from "../../protocol/Utterance";
import type { Voices } from "../../protocol/Voices";
import { fetchShown } from "../account/shown";
import { core } from "./core";
import { limitSilence, readAll } from "./direct";
import { AiError, type Problem } from "./problem";
import { type Chat, checkAgreed, pieces, type Readers, type ReplyEvent } from "./stream";

const PROBLEMS: Partial<Record<ErrorCode, Problem>> = {
  unauthorized: "signed_out",
  not_found: "model_gone",
  conflict: "model_moved",
  rate_limited: "slow_down",
  allowance_spent: "allowance_spent",
  too_large: "context_too_long",
  vault_unproven: "not_shown",
};

/** Our server says every 15 seconds that it is still there. */
const LINE_TIME = 45_000;

/** With a shared model, only the admin can do something about these. */
const forUsers = (code: RelayErrorCode): Problem => {
  if (code === "out_of_credit") return "shared_out_of_credit";
  if (code === "unreachable") return "shared_unreachable";
  return code === "bad_credentials" || code === "not_allowed" ? "shared_no_access" : code;
};

/** The models the admin offers to everyone. */
export async function listGlobalModels(signal?: AbortSignal): Promise<OfferedModel[]> {
  const response = await ask("/api/relay/models", {}, signal);
  return (await response.json()) as OfferedModel[];
}

/** What the user has used today of the daily limits they have here. */
export async function limitsUsed(signal?: AbortSignal): Promise<OwnUse> {
  const response = await ask("/api/relay/usage", {}, signal);
  return (await response.json()) as OwnUse;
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
  const line = limitSilence("interrupted", signal);
  try {
    const response = await post("/api/relay/chat", model, chat, line.signal);
    const decoder = new TextDecoder();
    let waiting = "";
    // Counted from the first piece on: a proxy on the way may hold back small ones.
    for await (const piece of pieces(response, line.signal)) {
      // Whoever reads the events may take their time.
      line.stop();
      const events = (waiting + decoder.decode(piece, { stream: true })).split("\n\n");
      waiting = events.pop() ?? "";
      for (const event of events) {
        // The rest are comments that keep the connection open.
        if (!event.startsWith("data: ")) continue;
        const parsed = read(event.slice("data: ".length));
        if (parsed.type === "error") throw new AiError(forUsers(parsed.code), parsed.detail);
        yield parsed;
        if (parsed.type === "done") return;
      }
      line.allow(LINE_TIME);
    }
    throw new AiError("interrupted");
  } finally {
    line.stop();
  }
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
  let decided: Decided;
  try {
    decided = (await response.json()) as Decided;
  } catch {
    signal?.throwIfAborted();
    throw new AiError("interrupted");
  }
  if (decided.type === "failed") throw new AiError(forUsers(decided.code));
  return decided;
}

const MAX_PICTURE_BYTES = 24 * 1024 * 1024;

/** Asks a model the admin offers. See `makePicture`. */
export async function pictureGlobal(
  model: OfferedModel,
  picture: Picture,
  readers: Readers,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  checkAgreed(readers, { global: model.reader });
  const { cleanPicture } = await core();
  const response = await post("/api/relay/picture", model, { picture }, signal);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for await (const piece of pieces(response, signal)) {
    // Until the last frame begins, zeros only say that the work goes on.
    const start = size > 0 ? 0 : piece.findIndex((byte) => byte !== 0);
    if (start < 0) continue;
    parts.push(piece.subarray(start));
    size += piece.length - start;
    if (size > MAX_PICTURE_BYTES) throw new AiError("bad_picture");
  }
  const frame = await new Blob(parts).bytes();
  if (frame[0] === 2) throw new AiError(readFailed(frame.subarray(1)));
  const whole = frame[0] === 1 && size >= 5;
  if (!whole || new DataView(frame.buffer).getUint32(1) !== size - 5) {
    throw new AiError("interrupted");
  }
  const file = cleanPicture(frame.subarray(5));
  if (file === undefined) throw new AiError("bad_picture");
  return file;
}

const MAX_SOUND_BYTES = 8 * 1024 * 1024;

/** Asks a model the admin offers. See `speak`. */
export async function speakGlobal(
  model: OfferedModel,
  utterance: Utterance,
  readers: Readers,
  signal: AbortSignal = new AbortController().signal,
): Promise<Uint8Array<ArrayBuffer>> {
  checkAgreed(readers, { global: model.reader });
  const { isSound } = await core();
  const response = await post("/api/relay/speak", model, { utterance }, signal);
  const frame = await readAll(response, MAX_SOUND_BYTES + 5, signal);
  if (frame?.[0] === 2) throw new AiError(readFailed(frame.subarray(1)));
  const whole = frame?.[0] === 1 && frame.length > 5;
  if (!whole || new DataView(frame.buffer).getUint32(1) !== frame.length - 5) {
    throw new AiError("interrupted");
  }
  const sound = frame.slice(5);
  if (!isSound(sound)) throw new AiError("service_failed");
  return sound;
}

/** Which voices a model the admin offers has. Empty if it does not say. */
export async function voicesGlobal(model: OfferedModel, signal?: AbortSignal): Promise<Voices> {
  const response = await post("/api/relay/voices", model, {}, signal);
  try {
    return (await response.json()) as Voices;
  } catch {
    signal?.throwIfAborted();
    throw new AiError("interrupted");
  }
}

function readFailed(json: Uint8Array): Problem {
  try {
    return forUsers((JSON.parse(new TextDecoder().decode(json)) as PictureFailed | SpeechFailed).code);
  } catch {
    return "interrupted";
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
    response = await fetchShown(path, { ...options, signal: signal ?? null });
  } catch {
    signal?.throwIfAborted();
    throw new AiError("interrupted");
  }
  if (response.ok) return response;
  const body = (await response.json().catch(() => null)) as ErrorBody | null;
  throw new AiError((body && PROBLEMS[body.code]) || "service_failed");
}
