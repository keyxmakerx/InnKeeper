import type { SavedRoleplay } from "../../protocol/SavedRoleplay";

/** What somebody whom the user plays does while the user plays another. */
export type Meanwhile =
  /** On stage, sees and hears everything, and says nothing. The usual. */
  | "stands_by"
  /** An AI writes for them, until the user takes over again. */
  | "ai"
  /** Does not see what happens. */
  | "leaves";

export function meanwhileOf({ cast }: SavedRoleplay, id: string): Meanwhile {
  const member = cast.find(({ piece }) => piece === id);
  if (member?.place !== "stage") return "leaves";
  return member.muted ? "stands_by" : "ai";
}

/** The roleplay with this for somebody whom the user can play. */
export function withMeanwhile(now: SavedRoleplay, id: string, what: Meanwhile): SavedRoleplay {
  const known = now.cast.find(({ piece }) => piece === id);
  const member: SavedRoleplay["cast"][number] = {
    ...(known ?? { piece: id, group: null, voice: { model: null, length: null, settings: {} } }),
    place: what === "leaves" ? "away" : "stage",
    // Nobody who comes back later speaks through an AI without being asked to.
    muted: what !== "ai",
  };
  const cast = known ? now.cast.map((one) => (one === known ? member : one)) : [...now.cast, member];
  return { ...now, cast };
}

/** With this one among the user's own. Whom somebody else played until they left is a
 * character like the others by now, and what they were there for lies open. */
const withOwn = (personas: SavedRoleplay["personas"], id: string): SavedRoleplay["personas"] =>
  personas.some((one) => one.id === id)
    ? personas.map((one) => (one.id === id && one.kind === "left" ? { id, kind: "character" } : one))
    : [...personas, { id, kind: "persona" }];

/**
 * The roleplay with another persona played from now on. The one before stands
 * by, unless they are in the cast already and something else was chosen.
 */
export function playAs(now: SavedRoleplay, id: string): SavedRoleplay {
  if (id === now.playing) return now;
  const before = now.playing;
  const next = { ...now, personas: withOwn(now.personas, id), playing: id };
  const chosen = now.cast.some(({ piece }) => piece === before);
  return chosen ? next : withMeanwhile(next, before, "stands_by");
}
