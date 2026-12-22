import type { Piece } from "../../protocol/Piece";
import type { Trouble } from "./player";

const ADULT = 18;

/** For a story with sexual content. Somebody without a stated age is not old enough. */
export const isOldEnough = ({ age }: Pick<Piece, "age">): boolean => age !== null && age >= ADULT;

/** What stands in the story where something cannot be shown. It blames nobody. */
export const MISSING: Record<Trouble["what"], string> = {
  gap: "Something is missing here.",
  unreadable: "A message could not be read.",
  gone: "A message is gone, and nobody has said yet that it was taken away.",
  odd: "This message does not fit what you have. Something before it may be missing.",
  alone: "Something that the host wrote for you alone is missing.",
};
