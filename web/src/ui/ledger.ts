import type { Speaker } from "./cast";

/** Something someone wears. The state is one of `wornStates` or the person's own words. */
export type Garment = { id: string; name: string; state: string; secret?: boolean; fresh?: Fresh };
/** Clothes under a name. They belong to the character, not to one story,
    and hold nothing secret. */
export type Outfit = { id: string; name: string; pieces: Garment[] };
export type Fresh = "new" | "changed";

/** One line of a page: words, pieces of clothing, or a number with a most. */
export type LedgerLine = {
  id: string;
  name: string;
  /** Only this character and the narrator know it. The person decides, also for
      one piece of clothing, but not where it is "always", such as a feeling. */
  secret?: boolean | "always";
  locked?: boolean;
  /** Always there, such as what they are doing. */
  fixed?: boolean;
  /** Since the person last looked. */
  fresh?: Fresh;
  /** What it said before that. */
  was?: string;
} & ({ text: string } | { pieces: Garment[] } | { now: number; most: number });

/** What is true of someone right now. */
export type LedgerPage = {
  who: Speaker;
  /** Where they are, or were when last seen. Worked out, so nobody corrects it here. */
  place: string;
  /** Such as "14 messages ago", for someone who is not here. */
  seen?: string;
  lines: LedgerLine[];
  /** Names of lines the person removed, which do not come back by themselves. */
  removed?: string[];
  outfits?: Outfit[];
};

export const wornStates = ["worn", "open", "torn", "off"] as const;
export const mostLines = 12;
export const longestName = 30;
export const longestValue = 120;
export const highestNumber = 9999;

export const cleanWords = (typed: string, most: number) => typed.replace(/\s+/g, " ").trim().slice(0, most);

export const isFresh = (page: LedgerPage) =>
  page.lines.some((line) => line.fresh || ("pieces" in line && line.pieces.some(({ fresh }) => fresh)));

/** The names of the lines that a list of people reads. */
export const lineNames = { doing: "Doing", heading: "Heading to", feeling: "Feeling" } as const;

const textOf = (page: LedgerPage, name: string): string => {
  const line = page.lines.find((one) => one.name === name);
  return line && "text" in line ? line.text : "";
};
/** What a page says in one line of a list: what they are doing, or else where they are.
    No other line may stand there, because it would read as the place. */
export const gist = (page: LedgerPage): string => textOf(page, lineNames.doing) || page.place;
/** "Heading to the mill", for the line below that, or nothing. */
export const headingOf = (page: LedgerPage): string => {
  const to = textOf(page, lineNames.heading);
  return to && `${lineNames.heading} ${to}`;
};

/** "4 pieces, 1 off", for the line above them. */
export function count(pieces: readonly Garment[]): string {
  if (!pieces.length) return "Not known yet";
  const off = pieces.filter(({ state }) => state === "off").length;
  return `${pieces.length} ${pieces.length === 1 ? "piece" : "pieces"}${off ? `, ${off} off` : ""}`;
}

/** "Green dress, linen apron, boots (off)", for an outfit in a list. */
export function wears(pieces: readonly Garment[]): string {
  const words = pieces.filter(({ name }) => name).map(({ name, state }) => (state === "worn" ? name : `${name} (${state})`));
  return words.map((word, at) => (at ? word.replace(/^\p{Lu}(?=\p{Ll})/u, (first) => first.toLowerCase()) : word)).join(", ");
}
