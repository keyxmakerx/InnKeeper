import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";

/** Whom the person here plays, now or before. Whoever another person plays, or
 * played, is somebody else. */
export const ownOf = ({ personas, playing }: SavedRoleplay): Set<string> => {
  const own = personas.filter(({ kind }) => kind !== "player" && kind !== "left");
  return new Set([playing, ...own.map(({ id }) => id)]);
};

/**
 * Whether nobody whom the person here plays was there for a message. It is covered
 * for the suspense, and not hidden from them. If nobody knows who was there, it is
 * shown.
 */
export function isCovered(saved: SavedRoleplay): (message: SavedMessage) => boolean {
  const own = ownOf(saved);
  return ({ present, from }) => {
    if (typeof from === "object" && "persona" in from && own.has(from.persona)) return false;
    return typeof present === "object" && !present.known.some((one) => own.has(one));
  };
}
