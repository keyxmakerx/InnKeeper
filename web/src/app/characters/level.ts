import type { LibraryLevel } from "../../protocol/LibraryLevel";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";

/** Somebody among them is said to be under 18. */
export const hasMinors = (people: readonly Pick<Piece, "age">[]): boolean =>
  people.some(({ age }) => typeof age === "number" && age < 18);

/** What a young age means, said where the age is given. */
export const UNDER_18 = "Everybody in the scene is told, and the story counts as SFW.";

/** Who has no stated age. While there is anybody, no level lets a character make the
 * first move. */
export const withoutAge = <T extends Pick<Piece, "age">>(people: Iterable<T>): T[] =>
  [...new Set(people)].filter(({ age }) => typeof age !== "number");

/** Whether the choice of this level says that an age is missing, with a box for it. */
export const saysAges = (level: LibraryLevel | null, people: readonly Piece[]): boolean =>
  (level === "nsfw" || level === "edge") && !hasMinors(people) && withoutAge(people).length > 0;

/** Others play in it too. Nobody who joined was told of a level, so it does not count there. */
export const isPlayedWithOthers = ({ personas }: Pick<SavedRoleplay, "personas">): boolean =>
  personas.some(({ kind }) => kind === "player");

/** What a badge may say. Where somebody is under 18, the levels for adults do not count. */
export const countingLevel = (level: LibraryLevel | null | undefined, minors: boolean): LibraryLevel | null =>
  !level || (minors && level !== "sfw") ? null : level;
