import type { RelayErrorCode } from "../../protocol/RelayErrorCode";

export type Problem =
  | RelayErrorCode
  /** This service is not on the roleplay's list. Nothing was sent. */
  | "not_agreed"
  /** The admin moved the model to another service. Load the models again and ask. */
  | "model_moved"
  | "signed_out"
  /** The server has to see once more that the stories are open here. */
  | "not_shown"
  /** The admin took the model away. */
  | "model_gone"
  /** Too many requests to our own server. */
  | "slow_down"
  | "allowance_spent"
  /** The admin's service gave no answer. Only the admin can look at its address. */
  | "shared_unreachable"
  /** The admin's account at the service has no credit, or its plan has ended. */
  | "shared_out_of_credit"
  /** The service does not accept the admin's key, or not for this model. */
  | "shared_no_access"
  /** The page may not contact this address. Only the admin can allow it. */
  | "address_not_allowed"
  /** The browser was told not to let this page reach the user's computer. */
  | "local_blocked"
  /** Nothing answered on the user's computer, or it refuses web pages. */
  | "local_silent"
  /** The chat or a setting holds something that cannot be sent, such as half an emoji. */
  | "bad_input"
  /** The address is InnKeeper's own. A key never goes there. */
  | "own_server"
  /** What came is no picture, or one too large to show. */
  | "bad_picture"
  /** ComfyUI needs one before it can make anything. Nothing was sent. */
  | "needs_workflow"
  /** This service could not be asked to keep nothing, so nothing was sent. */
  | "keeps_text"
  /** The same, whatever its model. Its address works only in the OpenAI format. */
  | "wrong_language"
  /** Maple's program is not on the user's own computer. Nothing was sent. */
  | "helper_elsewhere"
  /** The address is not one. */
  | "bad_address";

/** Everything that goes wrong with an AI service ends up as one of these. */
export class AiError extends Error {
  readonly problem: Problem;
  /** The service's own words. They can quote the chat: show them, never log them. */
  readonly detail: string | null;
  /** The name of the model that was asked, where one was. */
  readonly model: string | undefined;

  constructor(problem: Problem, detail: string | null = null, model?: string) {
    // The message can end up in a console, so the detail stays out of it.
    super(problem);
    this.name = "AiError";
    this.problem = problem;
    this.detail = detail;
    this.model = model;
  }
}

/** `MODEL` stands for the name of the model. */
const WORDS: Record<Problem, string> = {
  unreachable: "The AI service did not answer. Check its address and your connection.",
  timed_out: "The AI service took too long. Try again.",
  silent: "The AI service stopped sending. Try again.",
  bad_credentials: "The AI service did not accept the key.",
  out_of_credit:
    "The AI service wants to be paid before MODEL can answer. Your account there may be out of credit, or its plan may have ended or not include this model. Look there, or pick another model.",
  not_allowed:
    "The AI service does not let your key use MODEL. Your plan there may not include it. Look there, or pick another model.",
  rate_limited:
    "The AI service is getting too many requests, or the plan there is used up for now. Wait a moment and try again, or pick another model.",
  context_too_long: 
    "This is too long for MODEL. On the page “AI services”, open “How it writes” beside it and set a smaller number for “How much of the chat to send”. Or pick a model that reads more.",
  refused: "The AI service declined under its own content rules. Another model may answer.",
  no_tools: "This model cannot run the assistant. Pick another one for it.",
  keeps_record:
    "This program writes down what you ask it for, in a file on its computer. Whoever runs it can switch that off.",
  too_old:
    "This ComfyUI is too old to delete what you ask it for. Whoever runs it needs to update it to 0.3.57 or newer.",
  service_failed: "The AI service could not answer.",
  not_agreed: "This AI service has not been allowed to read this roleplay.",
  model_moved: "This model now runs on another service. Choose it again to allow that one.",
  interrupted: "The connection broke off before the reply was complete.",
  signed_out: "You are signed out. Sign in and try again.",
  not_shown: "Lock your stories and open them again.",
  model_gone: "This model is no longer offered. Pick another one.",
  slow_down: "That was a lot at once. Wait a minute and try again.",
  allowance_spent: "You have used up today's allowance for shared models. It starts again at midnight UTC.",
  shared_unreachable:
    "The AI service did not answer. You did nothing wrong. Try again in a moment, or pick another model. If it goes on, whoever runs this InnKeeper needs to look at it.",
  shared_out_of_credit:
    "The AI service wants to be paid before MODEL can answer. You did nothing wrong. Whoever runs this InnKeeper needs to look at it. Until then, pick another model.",
  shared_no_access:
    "The AI service does not let this InnKeeper use MODEL. You did nothing wrong. Whoever runs this InnKeeper needs to look at it. Until then, pick another model.",
  address_not_allowed:
    "This site may not contact that address. Whoever runs it can allow it, or offer the model to everyone.",
  local_blocked:
    "Your browser keeps this site away from your computer. Allow access to your local network in the site settings, next to the address bar.",
  local_silent:
    "Nothing answered on your computer. Check that the program is running and that it accepts requests from this site.",
  bad_input: "Something in this message or its settings cannot be sent. Change it and try again.",
  own_server:
    "This is the address of InnKeeper itself. If your AI program uses the same one, give the program another port.",
  bad_picture: "The AI service sent no picture that can be shown. Try again.",
  needs_workflow: "ComfyUI needs a workflow first. Paste one where you set up this service.",
  keeps_text:
    "This service may keep or pass on what this model is sent, so InnKeeper sent nothing. Pick another model.",
  wrong_language:
    "InnKeeper uses this service only in the language of OpenAI. Pick that one.",
  helper_elsewhere:
    "Maple's program has to run on this computer. Whoever runs it elsewhere could read along. The address starts with http://127.0.0.1: or http://localhost:.",
  bad_address: "This is not a complete address. It should start with https:// or http://localhost.",
};

/** Plain words for the screen. An `AiError` often knows which model it was. */
export function explain(what: Problem | AiError): string {
  const { problem, model } = typeof what === "string" ? { problem: what, model: undefined } : what;
  // A function, because `$&` in a name would mean something else.
  return WORDS[problem].replace("MODEL", () => (model ? `“${model}”` : "this model"));
}

/** The same for Maple's program. */
export const MAPLE_HELP =
  "In Maple Research, turn on “Local Proxy”, and “Enable CORS for browser clients” under its advanced settings. Maple Work refuses web pages. With Maple's Docker image nothing has to be changed.";

/**
 * What to change so that a program on this computer accepts requests from
 * `origin`, the address of this site.
 */
export const LOCAL_HELP: Record<string, (origin: string) => string> = {
  Ollama: (origin) => `Set OLLAMA_ORIGINS to ${origin} and restart Ollama. Never set it to *.`,
  AUTOMATIC1111: (origin) =>
    `Start it with --api --no-prompt-history --cors-allow-origins=${origin}. The second one stops it from writing down what you ask for. Never allow every address.`,
  ComfyUI: (origin) =>
    `Start it with --enable-cors-header ${origin}. Always name this address: without it, every website you visit could read your pictures there.`,
  "LM Studio": () => "Turn on “Enable CORS” in the server settings of LM Studio.",
};
