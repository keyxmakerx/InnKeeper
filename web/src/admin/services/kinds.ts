import type { AvailableModels } from "../../protocol/AvailableModels";
import type { ProviderKind } from "../../protocol/ProviderKind";
import type { RelayErrorCode } from "../../protocol/RelayErrorCode";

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
  },
  {
    value: "openai",
    label: "OpenAI",
    name: "OpenAI",
    kind: "openai_compatible",
    base_url: "https://api.openai.com/v1",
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

export const KINDS: Record<ProviderKind, string> = {
  openai_compatible: "OpenAI format",
  anthropic: "Anthropic format",
  gemini: "Gemini format",
};

/** Why a service did not say which models it has. */
export const TROUBLE: Record<RelayErrorCode, string> = {
  unreachable:
    "Nothing answered at this address. Check it, and that the program accepts connections from other computers.",
  timed_out: "It took too long to answer.",
  silent: "It stopped in the middle of its answer.",
  bad_credentials: "It did not accept the key.",
  rate_limited: "It is too busy, or your account there is out of credit.",
  context_too_long: "It answered with an error.",
  refused: "It answered with an error.",
  no_tools: "It answered with an error.",
  service_failed: "It answered with something else than a list of models. Check the address.",
};

export type Found = Extract<AvailableModels, { type: "found" }>["models"][number];
