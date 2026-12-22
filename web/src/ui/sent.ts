/** One thing that an AI would be told for the next reply. */
export type SentPart = {
  id: string;
  name: string;
  /** Where it comes from, such as "Wren, appearance". */
  from?: string;
  /** An estimate. */
  tokens: number;
  text: string;
};
/** Something that stayed out. */
export type LeftPart = { id: string; name: string; why: string };

/** Shares of the room in percent, for a bar. The smallest still shows. */
export function shares(tokens: readonly number[], room: number): number[] {
  const all = Math.max(room, tokens.reduce((sum, one) => sum + one, 0), 1);
  return tokens.map((one) => (one > 0 ? Math.max((one / all) * 100, 0.5) : 0));
}
