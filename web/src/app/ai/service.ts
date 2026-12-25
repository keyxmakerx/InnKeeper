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
   * For the services in `KEEPS_NOTHING`: use nothing that keeps the text. On by
   * default. It hides some models.
   */
  no_retention: boolean;
  /** The program at `base_url` only hands the text on to this company. */
  through?: "maple";
  /** How a program at home makes its pictures. */
  picture_setup?: PictureSetup;
}

/** From the terms of the Gemini API of 23 March 2026. */
export const GOOGLE_READS =
  "With a free key, Google may use what is sent to improve its products, and people there may " +
  "read it. Google says it does neither once billing is turned on for the key.";

/**
 * What a service says about itself, by its origin. We checked none of it, so each
 * line names who says it. The pages are listed in docs/ai-services.md.
 */
export const SAYS: Record<string, string> = {
  "https://api.redpill.ai":
    "RedPill says it stores no text and that its models run in protected hardware. InnKeeper " +
    "asks for that hardware every time, but does not check RedPill's proof of it. Its terms also " +
    "let it use content to improve its service.",
  "https://api.nano-gpt.com":
    "NanoGPT says it stores no text unless you turn that on there, except that an error message " +
    "may quote some of it for a short time. It passes the text on to other companies, and some of " +
    "those keep it or train on it. You will see the models its monthly plan covers.",
  "https://api.featherless.ai":
    "Featherless says it does not collect or store what you write. Its Chat plan is for one person.",
  "https://api.arliai.com": "Arli AI says it does not log or store what you write.",
  "https://api.totalgpt.ai":
    "Infermatic says it does not store what you write. Its personal plans are for one person.",
  "https://attested.lebrel.ai":
    "Lebrel says it runs the models whose names begin with “lebrel/” itself, in protected " +
    "hardware, and does not store what you write. InnKeeper does not check its proof. All its " +
    "other models belong to companies such as Alibaba, which may store the text.",
  "https://wise.hemmingway.io":
    "Use a key made for Hemmingway Unlocked. Every model in the list is then the same one. " +
    "Hemmingway says it does not keep what you write. An automatic check there reads each " +
    "message first and refuses some scenes, such as those without consent, also in fiction. It " +
    "does not say whether a refused message is kept. It runs on rented computers of companies " +
    "that it does not name. A personal plan is for one person.",
};

/** The same for Maple, which is reached only through its program on this computer. */
export const MAPLE_SAYS =
  "Maple's program on this computer sends what you write on to Maple. Maple says it runs its " +
  "models in protected hardware, where nobody can read along, and that its program checks this. " +
  "InnKeeper checks none of it. Maple keeps how much you use it and when.";

/** Services that can be asked, with every message, to use nobody who keeps the text. */
export const KEEPS_NOTHING: Record<string, string> = {
  "https://openrouter.ai":
    "Hides some models, and refuses names with “:online”, which search the web. OpenRouter's " +
    "own account settings count as well.",
  "https://api.redpill.ai":
    "Can hide some models. RedPill goes by what each company promises, not by proof.",
  "https://api.nano-gpt.com":
    "Some models may not answer. NanoGPT goes by what each company says and cannot check it.",
  "https://attested.lebrel.ai":
    "Shows only the models that Lebrel runs itself. Without this, a story can go to companies " +
    "that may store it.",
};

/** What the models of each kind of service can be for. The first is usual. */
export const PURPOSES: Record<ProviderKind, readonly ModelPurpose[]> = {
  openai_compatible: ["chat", "pictures", "decisions", "speech"],
  anthropic: ["chat"],
  gemini: ["chat", "pictures"],
  automatic1111: ["pictures"],
  comfyui: ["pictures"],
};

/**
 * Whether this language may be used at this address. Some services can be told to
 * use nobody who keeps the text in one language only. `Service::listens` in Rust decides. This is for the screen.
 */
export function listens(kind: ProviderKind, address: string): boolean {
  const oneFormat = ["openrouter.ai", "redpill.ai", "nano-gpt.com", "hemmingway.io"];
  return kind === "openai_compatible" || !isAt(address, oneFormat);
}

/** Those that promise to keep nothing of text only, not of pictures or speech. Neither is sent. */
const ONLY_TEXT = ["redpill.ai", "nano-gpt.com", "lebrel.ai", "hemmingway.io"];

/** Whether the address is one of these hosts or a name below it. */
function isAt(address: string, hosts: string[]): boolean {
  const host = `.${URL.parse(address)?.hostname ?? ""}`.replace(/\.$/, "");
  return hosts.some((name) => host.endsWith(`.${name}`));
}

/** Whether whoever uses this service gets the same voices, so that no name of one is private. */
export const hasPublicVoices = (address: string): boolean => isAt(address, ["openrouter.ai"]);

/** What the models of the service at this address can be for. The first is usual. */
export function purposesAt(kind: ProviderKind, address: string): readonly ModelPurpose[] {
  const text = isAt(address, ONLY_TEXT);
  return PURPOSES[kind].filter((use) => !text || (use !== "pictures" && use !== "speech"));
}

/** Whether the service says how much was used. `usage_call` in Rust knows how to ask. */
export function saysUsage(kind: ProviderKind, address: string): boolean {
  const known = ["redpill.ai", "nano-gpt.com", "openrouter.ai"];
  return kind === "openai_compatible" && isAt(address, known);
}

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
  /** At an address on the user's own computer. */
  local: boolean;
  /** See `OwnService`. */
  through?: "maple";
}

/** Services whose address nobody should have to look up. */
export const PRESETS: readonly Preset[] = [
  ["OpenRouter", "openai_compatible", "https://openrouter.ai/api/v1", false],
  ["RedPill", "openai_compatible", "https://api.redpill.ai/v1", false],
  ["NanoGPT", "openai_compatible", "https://api.nano-gpt.com/api/v1", false],
  ["Featherless", "openai_compatible", "https://api.featherless.ai/v1", false],
  ["Arli AI", "openai_compatible", "https://api.arliai.com/v1", false],
  ["Infermatic", "openai_compatible", "https://api.totalgpt.ai/v1", false],
  ["Lebrel", "openai_compatible", "https://attested.lebrel.ai/v1", false],
  ["Hemmingway Unlocked", "openai_compatible", "https://wise.hemmingway.io/v1", false],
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
  ["Maple", "openai_compatible", "http://127.0.0.1:8080/v1", true, "maple"],
].map(([name, kind, base_url, local, through]) => ({ name, kind, base_url, local, through }) as Preset);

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

/** Whether what is sent to this service stays on the user's own computer. */
export function staysHere({ base_url, through }: Pick<OwnService, "base_url" | "through">): boolean {
  return isLocal(base_url) && !through;
}

/** Whether an address points at the user's own computer. */
export function isLocal(address: string): boolean {
  const host = URL.parse(address)?.hostname ?? "";
  return host === "localhost" || host === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(host);
}
