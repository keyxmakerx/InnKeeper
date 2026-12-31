import type { Piece } from "../../protocol/Piece";
import type { Tie } from "../../protocol/Tie";

/** Whom a tie leads to and what they are, such as "Tobias, brother". */
export const tieText = ({ name, what }: Pick<Tie, "name" | "what">): string => [name, what].filter(Boolean).join(", ");

/** What to call somebody whom a tie names as well. If the two differ, nobody may miss it. */
export const nameHere = (name: string, inTie: string): string =>
  !name || !inTie || name === inTie ? name || inTie : `${name} (${inTie})`;

/** Which ties these are, each with whose it is. */
export function tiesOf(pieces: readonly Piece[], ids: readonly string[]): string[] {
  const all = pieces.flatMap(({ name, ties = [] }) => ties.map((tie) => ({ tie, of: name })));
  return ids.flatMap((id) => {
    const found = all.find(({ tie }) => tie.id === id);
    return found ? [`${found.of}: ${tieText(found.tie)}`] : [];
  });
}
