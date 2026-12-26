import type { Accepts } from "../../protocol/Accepts";
import type { ChatEvent } from "../../protocol/ChatEvent";
import type { Decided } from "../../protocol/Decided";
import type { ModelPurpose } from "../../protocol/ModelPurpose";
import type { Picture } from "../../protocol/Picture";
import type { PictureSetup } from "../../protocol/PictureSetup";
import type { Question } from "../../protocol/Question";
import type { ServiceUsage } from "../../protocol/ServiceUsage";
import type { Utterance } from "../../protocol/Utterance";
import type { Voices } from "../../protocol/Voices";
import type { WorkflowParts } from "../../protocol/WorkflowParts";
import { comfyPicture } from "./comfy";
import { core } from "./core";
import { call, limitTime, readable, readAll, send } from "./direct";
import { AiError } from "./problem";
import { isLocal, type OwnService, tidyAddress } from "./service";
import { type Chat, checkAgreed, checked, pieces, type Readers, type ReplyEvent } from "./stream";

export interface ModelInfo {
  id: string;
  name: string;
  /** A writer, unless it says something else. */
  purpose?: ModelPurpose;
  context_tokens: number | null;
  /** Only in the service's own list, if it says so. Not kept. */
  tools?: boolean | null;
  /** Only in the service's own list. Not kept. */
  reads_scans?: boolean;
  picture_setup?: PictureSetup;
}

/** The same limits as on our server. */
const MAX_LIST_BYTES = 8 * 1024 * 1024;
const LIST_TIME = 60_000;
const REPLY_TIME = 15 * 60_000;
const DECISION_TIME = 2 * 60_000;
const MAX_DECISION_BYTES = 1024 * 1024;
const PICTURE_TIME = 5 * 60_000;
const SPEECH_TIME = 60_000;
const MAX_SOUND_BYTES = 8 * 1024 * 1024;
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
      for (const event of checked(JSON.parse(reader.push(piece)) as ChatEvent[])) {
        yield event;
        // Some services leave the connection open after the last word.
        if (event.type === "done") return;
      }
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
  const comfy = service.kind === "comfyui";
  if (comfy && !service.picture_setup?.workflow) throw new AiError("needs_workflow");
  const request = comfy ? "" : readable(() => pictureCall(json, JSON.stringify(picture)));
  const time = limitTime(PICTURE_TIME, signal);
  try {
    if (!anyway && (await keepsRecord(service, time.signal))) throw new AiError("keeps_record");
    if (comfy) {
      // Says whether its version is too old.
      await listOwnModels(service, time.signal);
      return await comfyPicture(json, picture, time.signal);
    }
    const response = await call(request, time.signal);
    const body = await readAll(response, MAX_PICTURE_BYTES, time.signal);
    const file = body && readable(() => readPicture(json, body));
    if (file === undefined) throw new AiError("bad_picture");
    return file;
  } finally {
    time.stop();
  }
}

/** Asks the user's own service directly. See `speak`. */
export async function speakOwn(
  service: OwnService,
  utterance: Utterance,
  readers: Readers,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  checkAgreed(readers, { own: service.id });
  const { speechCall, isSound } = await core();
  const json = toJson(service);
  const request = readable(() => speechCall(json, JSON.stringify(utterance)));
  const time = limitTime(SPEECH_TIME, signal);
  try {
    const sound = await readAll(await call(request, time.signal), MAX_SOUND_BYTES, time.signal);
    if (sound === undefined || !isSound(sound)) throw new AiError("service_failed");
    return sound;
  } finally {
    time.stop();
  }
}

/** Which voices a model of the user's own service has. Empty if it does not say. */
export async function voicesOwn(service: OwnService, signal?: AbortSignal): Promise<Voices> {
  const { voicesCall, readVoices } = await core();
  const json = toJson(service);
  const request = readable(() => voicesCall(json));
  if (request === undefined) return { voices: [], mixes: false };
  const time = limitTime(LIST_TIME, signal);
  try {
    const response = await send(request, time.signal);
    const body = await readAll(response, MAX_LIST_BYTES, time.signal);
    const known = response.ok && body ? body : new Uint8Array();
    return JSON.parse(readable(() => readVoices(known))) as Voices;
  } finally {
    time.stop();
  }
}

/**
 * Whether a picture program writes descriptions into a file on its computer. It
 * depends on how it was started, so ask again each time.
 */
export async function keepsRecord(service: OwnService, signal?: AbortSignal): Promise<boolean> {
  const { recordCall, keepsRecord, workflowWrites } = await core();
  const json = toJson(service);
  if (service.kind === "comfyui") return readable(() => workflowWrites(json));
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

/** Finds the places in a workflow for ComfyUI, or gives nothing if it is none. */
export async function readWorkflow(graph: string): Promise<WorkflowParts | undefined> {
  const parts = (await core()).readWorkflow(graph);
  return parts === undefined ? undefined : (JSON.parse(parts) as WorkflowParts);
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
    const models = body && readable(() => readModels(json, body));
    if (models === undefined) throw new AiError("service_failed");
    return JSON.parse(models) as ModelInfo[];
  } finally {
    time.stop();
  }
}

/**
 * What the service says was used of the account. `null` if it is none that says.
 * It needs the key, so it also shows whether that is right.
 */
export async function askUsage(
  service: OwnService,
  signal?: AbortSignal,
): Promise<ServiceUsage | null> {
  const { usageCall, readUsage } = await core();
  const json = toJson(service);
  const request = readable(() => usageCall(json));
  if (request === undefined) return null;
  const time = limitTime(LIST_TIME, signal);
  try {
    const body = await readAll(await call(request, time.signal), MAX_DECISION_BYTES, time.signal);
    const usage = body && readable(() => readUsage(json, body));
    if (usage === undefined) throw new AiError("service_failed");
    return JSON.parse(usage) as ServiceUsage;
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
  // Whoever runs such a program can read along, so it has to be the user.
  if (service.through && !isLocal(base_url)) throw new AiError("helper_elsewhere");
  return JSON.stringify({ ...service, base_url });
}
