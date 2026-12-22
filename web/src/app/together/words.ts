import type { Piece } from "../../protocol/Piece";

const ADULT = 18;

/** For a story with sexual content. Somebody without a stated age is not old enough. */
export const isOldEnough = ({ age }: Pick<Piece, "age">): boolean => age !== null && age >= ADULT;
