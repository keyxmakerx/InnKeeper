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

/** What does the work that is nobody's voice. */
export function backgroundModel(
  roleplay: SavedRoleplay,
  models: readonly Choice[],
  fallback: ModelRef | null,
): Choice | undefined {
  const wanted = [roleplay.background_model, roleplay.voice.model, fallback];
  for (const ref of wanted) {
    const model = ref && models.find((one) => sameModel(one.ref, ref));
    if (model) return model;
  }
  return undefined;
}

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
