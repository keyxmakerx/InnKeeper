import type { Accepts } from "../../protocol/Accepts";
import type { ChatEvent } from "../../protocol/ChatEvent";
import { core } from "./core";
import { AiError } from "./problem";
import { isLocal, type OwnService, originOf, tidyAddress } from "./service";
import { type Chat, checked, ownReader, pieces, type Readers, type ReplyEvent } from "./stream";

interface Call {
  method: "GET" | "POST";
  url: string;
  headers: [string, string][];
  body: string | null;
}

export interface ModelInfo {
  id: string;
  name: string;
  context_tokens: number | null;
}

/** Streams a reply straight from the user's own service. Our server is not involved. */
export async function* streamOwn(
  service: OwnService,
  chat: Chat,
  readers: Readers,
  signal?: AbortSignal,
): AsyncGenerator<ReplyEvent> {
  if (!readers.includes(ownReader(service))) throw new AiError("not_agreed");
  const { chatCall, StreamReader } = await core();
  const json = toJson(service);
  const request = chatCall(json, JSON.stringify(chat));
  const reader = new StreamReader(json);
  const silence = limitSilence(signal);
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
    reader.free();
  }
}

/** Hangs up when the service sends nothing for longer than it was last allowed. */
function limitSilence(signal?: AbortSignal) {
  const silent = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => clearTimeout(timer);
  return {
    signal: signal ? AbortSignal.any([signal, silent.signal]) : silent.signal,
    allow(milliseconds: number) {
      stop();
      timer = setTimeout(() => silent.abort(new AiError("silent")), milliseconds);
    },
    stop,
  };
}

/** The models a service has. Also shows whether the address and key work. */
export async function listOwnModels(
  service: OwnService,
  signal?: AbortSignal,
): Promise<ModelInfo[]> {
  const { modelsCall, readModels } = await core();
  const json = toJson(service);
  const response = await call(modelsCall(json), signal);
  const models = readModels(json, await response.bytes());
  if (models === undefined) throw new AiError("service_failed");
  return JSON.parse(models) as ModelInfo[];
}

export async function ownAccepts(service: OwnService): Promise<Accepts> {
  return JSON.parse((await core()).serviceAccepts(toJson(service))) as Accepts;
}

function toJson(service: OwnService): string {
  const base_url = tidyAddress(service.base_url);
  if (base_url === null) throw new AiError("bad_address");
  return JSON.stringify({ ...service, base_url });
}

async function call(json: string, signal?: AbortSignal): Promise<Response> {
  const { method, url, headers, body } = JSON.parse(json) as Call;
  const origin = originOf(url);
  if (origin === null) throw new AiError("bad_address");
  const local = isLocal(url);
  const options: RequestInit & { targetAddressSpace?: "loopback" } = {
    method,
    headers,
    body,
    signal: signal ?? null,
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
  let response: Response;
  try {
    response = await fetch(url, options);
  } catch (thrown) {
    signal?.throwIfAborted();
    // The browser hides why. The report of a blocked address comes a moment later.
    if (await policy.blocked()) throw new AiError("address_not_allowed");
    if (!local) throw new AiError("unreachable");
    throw new AiError((await loopbackDenied()) ? "local_blocked" : "local_silent");
  } finally {
    policy.stop();
  }
  if (!response.ok) {
    const body = await response.bytes().catch(() => new Uint8Array());
    const failure = JSON.parse((await core()).readFailure(response.status, body)) as ChatEvent;
    throw failure.type === "error"
      ? new AiError(failure.code, failure.detail)
      : new AiError("service_failed");
  }
  return response;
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
