import { chooseModel, modelsFor, readers } from "../../engine";
import type { ModelSource } from "../../engine/types/ModelSource";
import type { Audience } from "../../protocol/Audience";
import type { ModelRef } from "../../protocol/ModelRef";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Tuning } from "../../protocol/Tuning";
import { type Choice, sameModel } from "../ai/mine.svelte";

/** Assumed for a model that does not say. Small enough for nearly all of them. */
export const SMALL_CONTEXT = 8_192;

/** The model with as much to read as the user allows it, if they have set that. */
export function asTuned(model: Choice, own: Tuning | null): Choice {
  const set = own?.context_tokens;
  if (!set) return model;
  return { ...model, context_tokens: Math.min(set, model.context_tokens ?? set) };
}

/** What a reply reads if a story is set to keep more or less in mind than the usual 16,000, in
 * tokens. The engine never sends more than the model reads. */
export const MORE_IN_MIND = 24_000;
export const LESS_IN_MIND = 10_000;

/** One string for a menu. */
export const modelKey = ({ service, model }: ModelRef) => JSON.stringify([service, model]);

/** The model that writes as `voice`, and which earlier choices are gone. */
export function modelFor(
  roleplay: SavedRoleplay,
  voice: Audience,
  models: readonly Choice[],
  fallback: ModelRef | null,
): { model: Choice; passedOver: ModelSource[] } | undefined {
  const available = models.map(({ ref }) => ref);
  const choice = chooseModel(modelsFor(roleplay, voice, fallback), available);
  const model = choice && models.find(({ ref }) => sameModel(ref, choice.model));
  return model ? { model, passedOver: choice.passed_over } : undefined;
}

/** What the user said for the work that is nobody's voice, first for this story. `usual` is
 * their choice for all stories. Null: the story's own model does it. */
export const wantedInBackground = (roleplay: SavedRoleplay, usual: ModelRef | null | undefined) =>
  roleplay.background_model ?? usual ?? null;

/**
 * What does the work that is nobody's voice. Undefined if there is nothing, or if the
 * one that was picked is gone: its work never goes to another by itself.
 */
export function backgroundModel(
  roleplay: SavedRoleplay,
  models: readonly Choice[],
  fallback: ModelRef | null,
  usual?: ModelRef | null,
): Choice | undefined {
  const own = wantedInBackground(roleplay, usual);
  const wanted = own ? [own] : [roleplay.voice.model, fallback];
  for (const ref of wanted) {
    const model = ref && models.find((one) => sameModel(one.ref, ref));
    if (model) return model;
  }
  return undefined;
}

/** Goes up when a mend lets models answer that could not before. Then each gets another try
 * at what it has failed at. */
const MENDS = 1;

/** A short word for a model, to know it again beside what it could not read. It does not
 * say which one it is. */
export function tryOf(ref: ModelRef): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(`${MENDS} ${modelKey(ref)}`)) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

/** Why the one that was picked for that cannot work. */
export const NOT_THERE = "The AI that you picked for it is not there.";

/** A model that cannot work until somebody does something about it, and why. */
export interface Stuck {
  ref: ModelRef;
  why: string;
}

/** Why it waits, unless another model has been picked since. */
export const stillStuck = (stuck: Stuck | undefined, now: ModelRef | null | undefined) =>
  stuck && now && sameModel(stuck.ref, now) ? stuck.why : undefined;

/** Whether the user has allowed this model's service to read the roleplay. */
export const mayRead = (roleplay: SavedRoleplay, model: ModelRef) =>
  readers([model], roleplay.readers).to_ask.length === 0;

/** The roleplay with another model for one voice, or for all without their own. */
export function withModel(
  roleplay: SavedRoleplay,
  voice: Audience | "everyone",
  model: ModelRef,
): SavedRoleplay {
  if (voice === "everyone") return { ...roleplay, voice: { ...roleplay.voice, model } };
  if (voice === "outside") {
    return { ...roleplay, outside_voice: { ...roleplay.outside_voice, model } };
  }
  if (voice === "narrator") {
    return { ...roleplay, narrator_voice: { ...roleplay.narrator_voice, model } };
  }
  return {
    ...roleplay,
    cast: roleplay.cast.map((member) =>
      member.piece === voice.character
        ? { ...member, voice: { ...member.voice, model } }
        : member,
    ),
  };
}
