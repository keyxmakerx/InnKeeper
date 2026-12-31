import type { Draft, Drafts } from "./drafts.svelte";
import type { Things } from "./things";

/** How old somebody is, in one of the places where it says so. */
export interface Age {
  id: string;
  age: number | null;
  /** One of their own whom they may play somewhere: nothing says that it is this one here. */
  isAnyOfTheirs?: true;
}

/**
 * The ages of whoever a connection leads to. Without `to` it is whom the person plays: in the
 * story, or with the scene that was drafted, and else each of their own whom it could mean. A
 * story can hold another age than the original, and then both are here.
 */
export async function agesOf(things: Things, drafts: Pick<Drafts, "all" | "scenesOf">, draft: Draft, to?: string): Promise<Age[]> {
  await things.ready();
  const home = things.get(draft.only?.id ?? (draft.goes?.what === "story" ? draft.goes.id : "") );
  const story = home?.collection === "chat" ? home.content : undefined;
  const here = story && (await things.inStory(story));
  const own = [...things.of("persona").map(({ id }) => id), ...drafts.all.flatMap((one) => (one.collection === "persona" && one.isNew ? [one.id] : []))];
  const picked = drafts.scenesOf(draft).flatMap(({ plays }) => plays ?? []);
  const played = story ? [...(story.playing ? [story.playing] : []), ...story.personas.map(({ id }) => id)] : picked.length ? picked : own;
  const isAny = to === undefined && played === own;
  return [...new Set(to === undefined ? played : [to])].flatMap((id): Age[] => {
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
