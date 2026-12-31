import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Draft, Drafts } from "./drafts.svelte";
import type { Things } from "./things";

/** How old somebody is, in one of the places where it says so. */
export interface Age {
  id: string;
  age: number | null;
  /** One of their own whom they may play somewhere: nothing says that it is this one here. */
  isAnyOfTheirs?: true;
}

const storyOf = (things: Things, draft: Draft): SavedRoleplay | undefined => {
  const home = things.get(draft.only?.id ?? (draft.goes?.what === "story" ? draft.goes.id : ""));
  return home?.collection === "chat" ? home.content : undefined;
};

/** Whom the person plays: in the story, or with the scene that was drafted, and else each of their
 * own whom they may play. Nothing waits here, or a card that is still being written would jump. */
export function playedWith(things: Things, drafts: Pick<Drafts, "all" | "scenesOf">, draft: Draft): { ids: string[]; isAny: boolean } {
  const story = storyOf(things, draft);
  const picked = drafts.scenesOf(draft).flatMap(({ plays }) => plays ?? []);
  const here = story ? [...(story.playing ? [story.playing] : []), ...story.personas.map(({ id }) => id)] : picked;
  if (story || here.length) return { ids: [...new Set(here)], isAny: false };
  const drafted = drafts.all.flatMap((one) => (one.collection === "persona" && one.isNew ? [one.id] : []));
  return { ids: [...new Set([...things.of("persona").map(({ id }) => id), ...drafted])], isAny: true };
}

/** The ages of whoever a connection leads to. Without `to` it is whom the person plays. A story
 * can hold another age than the original, and then both are here. */
export async function agesOf(things: Things, drafts: Pick<Drafts, "all" | "scenesOf">, draft: Draft, to?: string): Promise<Age[]> {
  await things.ready();
  const story = storyOf(things, draft);
  const here = story && (await things.inStory(story));
  const { ids, isAny } = to === undefined ? playedWith(things, drafts, draft) : { ids: [to], isAny: false };
  return ids.flatMap((id): Age[] => {
    const thing = things.get(id);
    const drafted = drafts.all.filter((one) => one.id === id).map(ageOn);
    const original = thing && "age" in thing.content ? [thing.content.age] : [];
    return [...drafted, ...original, here?.piece(id)?.age ?? null].map((age) => ({ id, age, ...(isAny ? { isAnyOfTheirs: true as const } : {}) }));
  });
}

/** The age on the card, if there is one. */
export const ageOn = ({ fields }: Pick<Draft, "fields">): number | null => {
  const text = fields.find(({ what, state }) => what === "age" && state !== "gone")?.text.trim();
  return text && /^\d+$/.test(text) ? Number(text) : null;
};
