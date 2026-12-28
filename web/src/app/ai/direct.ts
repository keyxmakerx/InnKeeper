import type { ChatEvent } from "../../protocol/ChatEvent";
import { core } from "./core";
import { AiError, type Problem } from "./problem";
import { isLocal, isOurs, originOf } from "./service";
import { pieces } from "./stream";

/** As the Rust side writes it. */
interface Call {
  method: "GET" | "POST";
  url: string;
  headers: [string, string][];
  body: string | null;
}

const MAX_FAILURE_BYTES = 64 * 1024;

/** Hangs up after this time, whatever still arrives. */
export function limitTime(milliseconds: number, signal?: AbortSignal) {
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(new AiError("timed_out")), milliseconds);
  return {
    signal: signal ? AbortSignal.any([signal, late.signal]) : late.signal,
    stop: () => clearTimeout(timer),
  };
}

/** After a computer or phone slept, a timer goes off before what arrived is read. */
const TO_CATCH_UP = 2_000;

/** Hangs up when nothing at all comes for longer than was last allowed. */
export function limitSilence(problem: Problem, signal?: AbortSignal) {
  const silent = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => clearTimeout(timer);
  const giveUp = () => silent.abort(new AiError(problem));
  return {
    signal: signal ? AbortSignal.any([signal, silent.signal]) : silent.signal,
    allow(milliseconds: number) {
      stop();
      timer = setTimeout(() => (timer = setTimeout(giveUp, TO_CATCH_UP)), milliseconds - TO_CATCH_UP);
    },
    stop,
  };
}

/** The Rust side throws the problem as a plain string. */
export function readable<T>(work: () => T): T {
  try {
    return work();
  } catch (thrown) {
    throw new AiError(typeof thrown === "string" ? (thrown as Problem) : "bad_input");
  }
}

/** The whole body, or nothing if there is more than `limit`. */
export async function readAll(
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

/** Throws unless the service agrees to answer. */
export async function call(json: string, signal: AbortSignal): Promise<Response> {
  const response = await send(json, signal);
  if (response.ok) return response;
  // Without its words, the status still says what is wrong.
  const body = (await readAll(response, MAX_FAILURE_BYTES, signal)) ?? new Uint8Array();
  const failure = JSON.parse((await core()).readFailure(response.status, body)) as ChatEvent;
  throw failure.type === "error"
    ? new AiError(failure.code, failure.detail)
    : new AiError("service_failed");
}

export async function send(json: string, signal: AbortSignal): Promise<Response> {
  const { method, url, headers, body } = JSON.parse(json) as Call;
  const origin = checkedOrigin(url);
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
    throw await reason(policy, local);
  } finally {
    policy.stop();
  }
}

/**
 * Sends something while the page closes. There is no time left for the browser to
 * ask first whether it may, so no header goes with it and no answer comes back.
 * It would follow a redirect, so only for requests that say nothing.
 */
export function sendLast(json: string): void {
  const { method, url, body } = JSON.parse(json) as Call;
  const options: RequestInit = {
    method,
    body,
    mode: "no-cors",
    keepalive: true,
    credentials: "omit",
    referrerPolicy: "no-referrer",
  };
  fetch(url, options).catch(() => {});
}

/** Opens a socket. A browser sends no key with it, and follows no redirect. */
export async function openSocket(json: string, signal: AbortSignal): Promise<WebSocket> {
  const { url } = JSON.parse(json) as Call;
  const origin = checkedOrigin(url);
  const policy = watchPolicy(origin.replace(/^http/, "ws"));
  try {
    const socket = new WebSocket(url.replace(/^http/, "ws"));
    socket.binaryType = "arraybuffer";
    const opened = await new Promise<boolean>((resolve) => {
      socket.onopen = () => resolve(true);
      socket.onclose = () => resolve(false);
      signal.addEventListener("abort", () => resolve(false), { once: true });
      if (signal.aborted) resolve(false);
    });
    if (opened) return socket;
    socket.close();
    signal.throwIfAborted();
    throw await reason(policy, isLocal(url));
  } finally {
    policy.stop();
  }
}

function checkedOrigin(url: string): string {
  const origin = originOf(url);
  if (origin === null) throw new AiError("bad_address");
  if (isOurs(url)) throw new AiError("own_server");
  return origin;
}

/** Why nothing was reached. The browser itself does not tell. */
async function reason(policy: ReturnType<typeof watchPolicy>, local: boolean): Promise<AiError> {
  // The report of a blocked address comes a moment later.
  if (await policy.blocked()) return new AiError("address_not_allowed");
  if (!local) return new AiError("unreachable");
  return new AiError((await loopbackDenied()) ? "local_blocked" : "local_silent");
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
