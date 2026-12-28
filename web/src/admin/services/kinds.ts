import { dayAndMonth } from "../../app/ai/meter";
import type { AvailableModels } from "../../protocol/AvailableModels";
import type { ModelPurpose } from "../../protocol/ModelPurpose";
import type { ProviderKind } from "../../protocol/ProviderKind";
import type { RelayErrorCode } from "../../protocol/RelayErrorCode";
import type { ServiceTrouble } from "../../protocol/ServiceTrouble";

/** From the terms of the Gemini API of 23 March 2026. */
export const GOOGLE_READS =
  "With a free key, Google may use what people write to improve its products, and people there may read it. Google says it does neither once billing is turned on for the key, and it asks for that if anyone here is in the EEA, Switzerland or the UK.";

type Preset = {
  value: string;
  label: string;
  /** Filled in as the name users see. */
  name: string;
  kind: ProviderKind;
  base_url: string;
  /** Shown under the choice. */
  about?: string;
};

export const PRESETS = [
  {
    value: "nearby",
    label: "A program on my own network",
    name: "Home server",
    kind: "openai_compatible",
    base_url: "",
    about:
      "Such as Ollama, llama.cpp, KoboldCpp or LM Studio. What people write then stays in your network.",
  },
  {
    value: "openrouter",
    label: "OpenRouter",
    name: "OpenRouter",
    kind: "openai_compatible",
    base_url: "https://openrouter.ai/api/v1",
    about:
      "InnKeeper asks it to use only companies that keep nothing. Your OpenRouter privacy settings decide too: turn off “Safety Retention” there.",
  },
  {
    value: "redpill",
    label: "RedPill",
    name: "RedPill",
    kind: "openai_compatible",
    base_url: "https://api.redpill.ai/v1",
    about:
      "RedPill says it stores no text and that its models run in protected hardware. InnKeeper asks for that, and for companies that keep nothing, with every message. It does not check RedPill's proof. RedPill's terms also let it use content to improve its service. The monthly plans are for personal accounts.",
  },
  {
    value: "nanogpt",
    label: "NanoGPT",
    name: "NanoGPT",
    kind: "openai_compatible",
    base_url: "https://api.nano-gpt.com/api/v1",
    about:
      "NanoGPT says it stores no text unless you turn that on there, except that an error message may quote some of it for a short time. It passes the text on to other companies. InnKeeper asks it to use only those that say they keep nothing, which NanoGPT cannot check. Its monthly plan is for personal use.",
  },
  {
    value: "arliai",
    label: "Arli AI",
    name: "Arli AI",
    kind: "openai_compatible",
    base_url: "https://api.arliai.com/v1",
    about:
      "Arli AI says it does not log or store what people write. Its smaller plans answer one person at a time.",
  },
  {
    value: "lebrel",
    label: "Lebrel",
    name: "Lebrel",
    kind: "openai_compatible",
    base_url: "https://attested.lebrel.ai/v1",
    about:
      "Lebrel says it runs its own models in protected hardware and does not store what people write. InnKeeper does not check its proof. Only those models, with names that begin with “lebrel/”, can be offered: the others belong to companies that may store the text.",
  },
  {
    value: "maple",
    label: "Maple, with its helper",
    name: "Maple",
    kind: "openai_compatible",
    base_url: "http://maple-proxy:8080/v1",
    about:
      "Maple says it runs its models in protected hardware, where nobody can read along, and that its helper checks this. InnKeeper checks none of it. Maple keeps how much its API is used and when. What people write is readable inside the helper for a moment. Maple's terms allow serving others only through its paid API, under conditions (section 5.4). For adult stories, offer its DeepSeek and not its Inkling, whose maker forbids explicit content.",
  },
  {
    value: "voices",
    label: "Voices on this server",
    name: "Voices",
    kind: "openai_compatible",
    base_url: "http://voice-helper:8080/v1",
    about:
      "Reads replies aloud with 54 voices, without a graphics card. It runs beside InnKeeper and keeps nothing that it reads. It uses up nobody's daily limit.",
  },
  {
    value: "anthropic",
    label: "Anthropic (Claude)",
    name: "Anthropic",
    kind: "anthropic",
    base_url: "https://api.anthropic.com",
  },
  {
    value: "gemini",
    label: "Google Gemini",
    name: "Google",
    kind: "gemini",
    base_url: "https://generativelanguage.googleapis.com/v1beta",
    about: GOOGLE_READS,
  },
  {
    value: "openai",
    label: "OpenAI",
    name: "OpenAI",
    kind: "openai_compatible",
    base_url: "https://api.openai.com/v1",
  },
  {
    value: "xai",
    label: "xAI (Grok)",
    name: "xAI",
    kind: "openai_compatible",
    base_url: "https://api.x.ai/v1",
  },
  {
    value: "automatic1111",
    label: "AUTOMATIC1111, for pictures",
    name: "Picture program",
    kind: "automatic1111",
    base_url: "",
    about:
      "Or another program with its format. Start it with --api --no-prompt-history. Without the second, it writes down what people ask for, and InnKeeper sends it nothing.",
  },
  {
    value: "comfyui",
    label: "ComfyUI, for pictures",
    name: "Picture program",
    kind: "comfyui",
    base_url: "",
    about:
      "Anyone who can reach ComfyUI can read its list of jobs, so let only this server reach it. InnKeeper deletes each job when it is done. An entry stays until ComfyUI restarts if this server stops in the middle of a picture, or cannot reach ComfyUI for an hour after it.",
  },
  {
    value: "other",
    label: "Something else",
    name: "",
    kind: "openai_compatible",
    base_url: "",
    about:
      "Any service that speaks the OpenAI format. If its address picks the company, add one service for each, so people can tell them apart.",
  },
] as const satisfies readonly Preset[];

/** What the models of each kind can be offered for. */
export const PURPOSES: Record<ProviderKind, readonly { value: ModelPurpose; label: string }[]> = {
  openai_compatible: [
    { value: "chat", label: "Writes the stories" },
    { value: "pictures", label: "Makes pictures" },
    { value: "decisions", label: "Only directs scenes" },
    { value: "speech", label: "Reads aloud" },
  ],
  anthropic: [{ value: "chat", label: "Writes the stories" }],
  gemini: [
    { value: "chat", label: "Writes the stories" },
    { value: "pictures", label: "Makes pictures" },
  ],
  automatic1111: [{ value: "pictures", label: "Makes pictures" }],
  comfyui: [{ value: "pictures", label: "Makes pictures" }],
};

export const KINDS: Record<ProviderKind, string> = {
  openai_compatible: "OpenAI format",
  anthropic: "Anthropic format",
  gemini: "Gemini format",
  automatic1111: "AUTOMATIC1111 format",
  comfyui: "ComfyUI",
};

/** Why a service did not say which models it has. */
export const TROUBLE: Record<RelayErrorCode, string> = {
  unreachable:
    "Nothing answered at this address. Check it, and that the program accepts connections from other computers.",
  timed_out: "It took too long to answer.",
  silent: "It stopped in the middle of its answer.",
  interrupted: "The connection to it broke off.",
  bad_credentials: "It did not accept the key.",
  out_of_credit: "Your account there is out of credit, or its plan has ended.",
  not_allowed: "It does not let this key do that. Look at your account there.",
  rate_limited: "It is too busy, or your plan there is used up for now.",
  context_too_long: "It answered with an error.",
  refused: "It answered with an error.",
  no_tools: "It answered with an error.",
  keeps_record:
    "It writes down what it is asked for. Start it with --no-prompt-history, then ask again.",
  too_old: "It is too old to delete its jobs again. Update ComfyUI to 0.3.57 or newer, then ask again.",
  service_failed: "It answered with something else than a list of models. Check the address.",
};

/** What people cannot get past until the admin does something about it. */
export function troubleOf({ code, day }: ServiceTrouble): string {
  const since = dayAndMonth(new Date(day * 24 * 60 * 60 * 1000), "UTC");
  if (code === "out_of_credit") {
    return `Since ${since} it wants to be paid first. Your account there may be out of credit, or its plan may have ended or not include every model below.`;
  }
  return code === "bad_credentials"
    ? `It has not accepted the key since ${since}. Look at your account there, or enter a new key.`
    : `Since ${since} it does not let your key use every model below. Your plan there may not include them all.`;
}

/** Where the helper of `compose.yaml` answers. Only there does the server name Maple as the reader. */
export const isMapleHelper = (address: string) => URL.parse(address)?.hostname === "maple-proxy";

/** How to switch it on. */
export const MAPLE_GUIDE = "https://github.com/keyxmakerx/InnKeeper/blob/main/docs/install.md#maple";

export type Found = Extract<AvailableModels, { type: "found" }>["models"][number];

/** Where the voices of `compose.yaml` answer. */
export const isVoiceHelper = (address: string) => URL.parse(address)?.hostname === "voice-helper";
export const VOICES_GUIDE = "https://github.com/keyxmakerx/InnKeeper/blob/main/docs/install.md#voices";

/** Where the scene director of `compose.yaml` answers. */
export const CONTAINER = "http://scene-director:8080/v1";
export const DIRECTOR_GUIDE =
  "https://github.com/keyxmakerx/InnKeeper/blob/main/docs/install.md#the-scene-director";

/** How long characters who talk among themselves wait, unless someone changes it. */
const PAUSE = 3;

/** What a measured time means for the chat. */
export function onTime(milliseconds: number): { said: string; slow: boolean } {
  const seconds = Math.max(0.1, Math.round(milliseconds / 100) / 10);
  const took = `One choice took ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
  const slow = milliseconds > PAUSE * 1000;
  return {
    slow,
    said: slow
      ? `${took} The usual pause between two messages is ${PAUSE} seconds, so it often comes too late. The chat does not wait for it: the model that writes the story then decides who is next. On this server, the graphics chip or more processor cores (INNKEEPER_DIRECTOR_CPUS) make it faster.`
      : `${took} The usual pause between two messages is ${PAUSE} seconds, so it is ready in time.`,
  };
}
