import type { Accepts } from "../../protocol/Accepts";
import type { ChatEvent } from "../../protocol/ChatEvent";
import type { Decided } from "../../protocol/Decided";
import type { ModelPurpose } from "../../protocol/ModelPurpose";
import type { Picture } from "../../protocol/Picture";
import type { PictureSetup } from "../../protocol/PictureSetup";
import type { Question } from "../../protocol/Question";
import { core } from "./core";
import { AiError } from "./problem";
import { isLocal, isOurs, type OwnService, originOf, tidyAddress } from "./service";
import { type Chat, checkAgreed, checked, pieces, type Readers, type ReplyEvent } from "./stream";

interface Call {
  method: "GET" | "POST";
  url: string;
  headers: [string, string][];
  body: string | null;
}

export interface ModelInfo {
  id: string;
  name: string;
  /** A writer, unless it says something else. */
  purpose?: ModelPurpose;
  context_tokens: number | null;
  picture_setup?: PictureSetup;
}

/** The same limits as on our server. */
const MAX_FAILURE_BYTES = 64 * 1024;
const MAX_LIST_BYTES = 8 * 1024 * 1024;
const LIST_TIME = 60_000;
const REPLY_TIME = 15 * 60_000;
const DECISION_TIME = 2 * 60_000;
const MAX_DECISION_BYTES = 1024 * 1024;
const PICTURE_TIME = 5 * 60_000;
const MAX_PICTURE_BYTES = 24 * 1024 * 1024;

/** Streams a reply straight from the user's own service. Our server is not involved. */
export async function* streamOwn(
  service: OwnService,
  chat: Chat,
  readers: Readers,
  signal?: AbortSignal,
): AsyncGenerator<ReplyEvent> {
  checkAgreed(readers, { own: service.id });
  const { chatCall, StreamReader } = await core();
  const json = toJson(service);
  const request = readable(() => chatCall(json, JSON.stringify(chat)));
  const reader = readable(() => new StreamReader(json));
  const whole = limitTime(REPLY_TIME, signal);
  const silence = limitSilence(whole.signal);
  try {
    silence.allow(reader.patience());
    const response = await call(request, silence.signal);
    silence.allow(reader.patience());
    for await (const piece of pieces(response, silence.signal)) {
      // Whoever reads the events may take their time.
      silence.stop();
      yield* checked(JSON.parse(reader.push(piece)) as ChatEvent[]);
      silence.allow(reader.patience());
    }
    silence.stop();
    yield* checked(JSON.parse(reader.finish()) as ChatEvent[]);
  } finally {
    silence.stop();
    whole.stop();
    reader.free();
  }
}

/** Asks the user's own service directly. */
export async function decideOwn(
  service: OwnService,
  state: string,
  questions: Question[],
  readers: Readers,
  signal?: AbortSignal,
): Promise<Decided> {
  checkAgreed(readers, { own: service.id });
  const { decideCall, readDecisions } = await core();
  const json = toJson(service);
  const asked = JSON.stringify(questions);
  const request = readable(() => decideCall(json, state, asked));
  const time = limitTime(DECISION_TIME, signal);
  try {
    const response = await call(request, time.signal);
    const body = await readAll(response, MAX_DECISION_BYTES, time.signal);
    const decided = body && readDecisions(asked, body);
    if (decided === undefined) throw new AiError("service_failed");
    return JSON.parse(decided) as Decided;
  } finally {
    time.stop();
  }
}

/** Asks the user's own service directly. See `makePicture`. */
export async function pictureOwn(
  service: OwnService,
  picture: Picture,
  readers: Readers,
  anyway: boolean,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  checkAgreed(readers, { own: service.id });
  const { pictureCall, readPicture } = await core();
  const json = toJson(service);
  const request = readable(() => pictureCall(json, JSON.stringify(picture)));
  const time = limitTime(PICTURE_TIME, signal);
  try {
    if (!anyway && (await keepsRecord(service, time.signal))) throw new AiError("keeps_record");
    const response = await call(request, time.signal);
    const body = await readAll(response, MAX_PICTURE_BYTES, time.signal);
    const file = body && readPicture(json, body);
    if (file === undefined) throw new AiError("bad_picture");
    return file;
  } finally {
    time.stop();
  }
}

/**
 * Whether a picture program writes descriptions into a file on its computer. It
 * depends on how it was started, so ask again each time.
 */
export async function keepsRecord(service: OwnService, signal?: AbortSignal): Promise<boolean> {
  const { recordCall, keepsRecord } = await core();
  const json = toJson(service);
  const request = readable(() => recordCall(json));
  if (request === undefined) return false;
  const time = limitTime(LIST_TIME, signal);
  try {
    const response = await send(request, time.signal);
    const body = await readAll(response, MAX_LIST_BYTES, time.signal);
    return keepsRecord(response.status, body ?? new Uint8Array());
  } catch (thrown) {
    // Other programs with this format have no such question, and a browser may not
    // see their answer. If nothing works there, the next request says so.
    if (thrown instanceof AiError && !time.signal.aborted) return false;
    throw thrown;
  } finally {
    time.stop();
  }
}

/** Hangs up when the service sends nothing for longer than it was last allowed. */
function limitSilence(signal: AbortSignal) {
  const silent = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => clearTimeout(timer);
  return {
    signal: AbortSignal.any([signal, silent.signal]),
    allow(milliseconds: number) {
      stop();
      timer = setTimeout(() => silent.abort(new AiError("silent")), milliseconds);
    },
    stop,
  };
}

/** Hangs up after this time, whatever still arrives. */
function limitTime(milliseconds: number, signal?: AbortSignal) {
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(new AiError("timed_out")), milliseconds);
  return {
    signal: signal ? AbortSignal.any([signal, late.signal]) : late.signal,
    stop: () => clearTimeout(timer),
  };
}

/** The Rust side throws a plain string when it cannot read what it is given. */
function readable<T>(work: () => T): T {
  try {
    return work();
  } catch {
    throw new AiError("bad_input");
  }
}

/** The whole body, or nothing if there is more than `limit`. */
async function readAll(
  response: Response,
  limit: number,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for await (const piece of pieces(response, signal)) {
    size += piece.length;
    if (size > limit) return undefined;
    parts.push(piece);
  }
  return new Blob(parts).bytes();
}

/** The models a service has. Also shows whether the address and key work. */
export async function listOwnModels(
  service: OwnService,
  signal?: AbortSignal,
): Promise<ModelInfo[]> {
  const { modelsCall, readModels } = await core();
  const json = toJson(service);
  const request = readable(() => modelsCall(json));
  const time = limitTime(LIST_TIME, signal);
  try {
    const body = await readAll(await call(request, time.signal), MAX_LIST_BYTES, time.signal);
    const models = body && readModels(json, body);
    if (models === undefined) throw new AiError("service_failed");
    return JSON.parse(models) as ModelInfo[];
  } finally {
    time.stop();
  }
}

export async function ownAccepts(service: OwnService): Promise<Accepts> {
  const { serviceAccepts } = await core();
  const json = toJson(service);
  return JSON.parse(readable(() => serviceAccepts(json))) as Accepts;
}

function toJson(service: OwnService): string {
  const base_url = tidyAddress(service.base_url);
  if (base_url === null) throw new AiError("bad_address");
  return JSON.stringify({ ...service, base_url });
}

/** Throws unless the service agrees to answer. */
async function call(json: string, signal: AbortSignal): Promise<Response> {
  const response = await send(json, signal);
  if (response.ok) return response;
  // Without its words, the status still says what is wrong.
  const body = (await readAll(response, MAX_FAILURE_BYTES, signal)) ?? new Uint8Array();
  const failure = JSON.parse((await core()).readFailure(response.status, body)) as ChatEvent;
  throw failure.type === "error"
    ? new AiError(failure.code, failure.detail)
    : new AiError("service_failed");
}

async function send(json: string, signal: AbortSignal): Promise<Response> {
  const { method, url, headers, body } = JSON.parse(json) as Call;
  const origin = originOf(url);
  if (origin === null) throw new AiError("bad_address");
  if (isOurs(url)) throw new AiError("own_server");
  const local = isLocal(url);
  const options: RequestInit & { targetAddressSpace?: "loopback" } = {
    method,
    headers,
    body,
    signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    // A redirect would carry the key and the text somewhere else.
    redirect: "error",
  };
  // Lets a page served over https reach a program on this computer, once the
  // user agrees. Browsers without this check ignore it.
  if (local) options.targetAddressSpace = "loopback";

  const policy = watchPolicy(origin);
  try {
    return await fetch(url, options);
  } catch (thrown) {
    signal.throwIfAborted();
    // The browser hides why. The report of a blocked address comes a moment later.
    if (await policy.blocked()) throw new AiError("address_not_allowed");
    if (!local) throw new AiError("unreachable");
    throw new AiError((await loopbackDenied()) ? "local_blocked" : "local_silent");
  } finally {
    policy.stop();
  }
}

/** Notices when the content policy of this page stops a request to `origin`. */
function watchPolicy(origin: string) {
  let seen = false;
  const notice = (event: SecurityPolicyViolationEvent) => {
    if (URL.parse(event.blockedURI)?.origin === origin) seen = true;
  };
  const page = globalThis.document;
  page?.addEventListener("securitypolicyviolation", notice);
  return {
    blocked: async () => {
      if (!seen) await new Promise((resolve) => setTimeout(resolve, 50));
      return seen;
    },
    stop: () => page?.removeEventListener("securitypolicyviolation", notice),
  };
}

async function loopbackDenied(): Promise<boolean> {
  try {
    const name = "loopback-network" as PermissionName;
    return (await navigator.permissions.query({ name })).state === "denied";
  } catch {
    // This browser has no such permission.
    return false;
  }
}
