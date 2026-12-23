import type { ModelSettings } from "../../protocol/ModelSettings";
import { ApiFailure, type FailureCode } from "../api";
import { words } from "../words";
import type { Found } from "./kinds";

/** Why the server takes one model and not another. */
export const REFUSED: Partial<Record<FailureCode, string>> = {
  conflict: "This service already has that model here.",
  bad_request:
    "The server cannot use this. A NanoGPT or OpenRouter model whose name contains :memory or :online keeps the text or passes it on, and so does any Lebrel model whose name does not begin with lebrel/. They cannot be offered.",
};

/** What the admin says once for all of them. */
export type ForAll = {
  explicit: boolean;
  /** Counts only for a model of which the service does not say it. */
  tools: boolean;
  enabled: boolean;
};

/** The service does not say whether this one can use tools, which only a writer needs. */
export const unsaid = ({ purpose, tools }: Found): boolean => purpose === "chat" && tools === null;

/** Longer names are cut, because the server takes 60 characters. */
export const shortName = (name: string): string => name.slice(0, 60);

/** One of several, as the service describes it. */
export function settingsFor(one: Found, all: ForAll): ModelSettings {
  return {
    model: one.model,
    name: shortName(one.name),
    purpose: one.purpose,
    context_tokens: one.context_tokens,
    explicit_allowed: all.explicit,
    tools: one.purpose === "chat" && (one.tools ?? all.tools),
    enabled: all.enabled,
    picture_setup: null,
  };
}

export type Refusal = { model: Found; why: string };

/**
 * Adds one after the other. One that is refused does not hold up the rest. Anything
 * else that goes wrong would go wrong for the rest too, so that ends it and is thrown.
 * `add` gives undefined if the person thinks better of it, which ends it as well.
 */
export async function offerAll(
  models: readonly Found[],
  all: ForAll,
  add: (settings: ModelSettings) => Promise<unknown>,
  added: (model: Found) => void,
): Promise<Refusal[]> {
  const refused: Refusal[] = [];
  for (const model of models) {
    try {
      if ((await add(settingsFor(model, all))) === undefined) break;
      added(model);
    } catch (error) {
      if (!(error instanceof ApiFailure) || !REFUSED[error.code]) throw error;
      refused.push({ model, why: words(error, REFUSED) });
    }
  }
  return refused;
}
