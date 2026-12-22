import type { ModelPurpose } from "../../protocol/ModelPurpose";
import type { PictureSetup } from "../../protocol/PictureSetup";
import type { ProviderKind } from "../../protocol/ProviderKind";

/**
 * A user's own AI service. Holds a key, so it is stored only inside an
 * encrypted `provider` record, and never goes to our server.
 */
export interface OwnService {
  /**
   * A random id made here. Roleplays allow a service to read them by this id, so
   * a changed address must come with a new one.
   */
  id: string;
  kind: ProviderKind;
  /** The part before `/chat/completions`, `/v1/messages` or `/models`. */
  base_url: string;
  key: string | null;
  model: string;
  /**
   * OpenRouter only: use nothing that keeps the text. On by default. It hides
   * some models.
   */
  no_retention: boolean;
  /** How a program at home makes its pictures. */
  picture_setup?: PictureSetup;
}

/** From the terms of the Gemini API of 23 March 2026. */
export const GOOGLE_READS =
  "With a free key, Google may use what is sent to improve its products, and people there may " +
  "read it. Google says it does neither once billing is turned on for the key.";

/** What the models of each kind of service can be for. The first is usual. */
export const PURPOSES: Record<ProviderKind, readonly ModelPurpose[]> = {
  openai_compatible: ["chat", "pictures", "decisions"],
  anthropic: ["chat"],
  gemini: ["chat", "pictures"],
  automatic1111: ["pictures"],
  comfyui: ["pictures"],
};

/** Whether the service at this address decides itself how to make a picture. */
export function decidesPictures(kind: ProviderKind, address: string): boolean {
  if (kind === "gemini") return true;
  const host = URL.parse(address)?.hostname ?? "";
  return host === "api.openai.com" || host === "openrouter.ai";
}

export interface Preset {
  name: string;
  kind: ProviderKind;
  base_url: string;
  /** Runs on the user's own computer, and needs no key. */
  local: boolean;
}

/** Services whose address nobody should have to look up. */
export const PRESETS: readonly Preset[] = [
  ["OpenRouter", "openai_compatible", "https://openrouter.ai/api/v1", false],
  ["Anthropic", "anthropic", "https://api.anthropic.com", false],
  ["OpenAI", "openai_compatible", "https://api.openai.com/v1", false],
  ["Google Gemini", "gemini", "https://generativelanguage.googleapis.com/v1beta", false],
  ["xAI", "openai_compatible", "https://api.x.ai/v1", false],
  ["Ollama", "openai_compatible", "http://localhost:11434/v1", true],
  ["LM Studio", "openai_compatible", "http://localhost:1234/v1", true],
  ["llama.cpp", "openai_compatible", "http://localhost:8080/v1", true],
  ["KoboldCpp", "openai_compatible", "http://localhost:5001/v1", true],
  ["AUTOMATIC1111", "automatic1111", "http://localhost:7860", true],
  ["ComfyUI", "comfyui", "http://localhost:8188", true],
].map(([name, kind, base_url, local]) => ({ name, kind, base_url, local }) as Preset);

/**
 * Scheme, host and port of an address, or `null` if this is not a web address.
 */
export function originOf(address: string): string | null {
  const url = URL.parse(address);
  return url && /^https?:$/.test(url.protocol) ? url.origin : null;
}

/**
 * An address as the browser itself reads it, or `null`. Only this form may go
 * further. `https:/openrouter.ai` leads to OpenRouter too, and the code that asks
 * it to keep nothing has to notice.
 */
export function tidyAddress(address: string): string | null {
  return originOf(address) && URL.parse(address)!.href;
}

/** Whether an address is that of this site, by any name of this computer. */
export function isOurs(address: string): boolean {
  const page = globalThis.location?.href ?? "";
  const [there, here] = [URL.parse(address), URL.parse(page)];
  if (!there || !here || portOf(there) !== portOf(here)) return false;
  return there.hostname === here.hostname || (isLocal(address) && isLocal(page));
}

const portOf = ({ port, protocol }: URL) => port || (protocol === "https:" ? "443" : "80");

/** Whether an address points at the user's own computer. */
export function isLocal(address: string): boolean {
  const host = URL.parse(address)?.hostname ?? "";
  return host === "localhost" || host === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(host);
}
