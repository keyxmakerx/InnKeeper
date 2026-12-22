import type { TextLength } from "../../engine/types/TextLength";
import type { WhichText } from "../../engine/types/WhichText";

const number = new Intl.NumberFormat("en");

const keyOf = (text: WhichText) =>
  typeof text === "string" ? text : "section" in text ? text.section : text.opening;

/** The advice for one text: a section's or an opening's id, or the name of the others. */
export const lengthOf = (all: readonly TextLength[], text: string): TextLength | undefined =>
  all.find((one) => keyOf(one.text) === text);

export const isTooLong = ({ words, loses_from }: TextLength) => words >= loses_from;

/** One line of advice. Nothing is cut or refused. */
export function adviceOn({ words, good_from, good_to }: TextLength): string {
  const now = `About ${number.format(words)} ${words === 1 ? "word" : "words"}.`;
  const good = `${number.format(good_from)} to ${number.format(good_to)} work well`;
  return `${now} ${good}${words > good_to ? ", the AI may miss parts of more" : ""}.`;
}
