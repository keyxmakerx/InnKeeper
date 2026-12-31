/** Who belongs to whom, as the mind map and its list show it. No AI is asked, and nothing is stored. */
import type { Piece } from "../../../protocol/Piece";
import type { Tie } from "../../../protocol/Tie";
import { type Around, type Other, otherIn, otherOf } from "../others.svelte";
import { type Bond, bondOf, leadsTo } from "../ties";

export interface Node extends Other {
  key: string;
  /** What only the narrator knows, until the person looks: the tie that it is. */
  secret?: string;
}

/** One line between two, whatever each of them says of the other. */
export interface Line {
  a: string;
  b: string;
  bond: Bond;
  /** What `a` says of `b`, and the other way round. */
  ab?: Tie;
  ba?: Tie;
}

export interface Graph {
  nodes: ReadonlyMap<string, Node>;
  lines: readonly Line[];
}

/** The closest come first. */
export const RANK: readonly Bond[] = ["place", "family", "love", "friends", "trouble", "thing", "other"];
/** As many stand around one person. The rest is in the list. */
export const MOST_AROUND = 12;

/** `eye` is whoever stands in the middle: only around them a secret shows that there is one. */
export function graphOf(around: Around, looked: ReadonlySet<string>, eye?: string): Graph {
  const byId = new Map(around.pieces.map((piece) => [piece.id, piece]));
  const nodes = new Map<string, Node>();
  const lines = new Map<string, Line>();
  const isCovered = (id: string) => !!around.covers?.(id);
  const own = (piece: Piece) => {
    if (!nodes.has(piece.id)) nodes.set(piece.id, { ...otherOf(piece, around), key: piece.id });
    return nodes.get(piece.id)!;
  };
  const add = (from: Node, to: Node, tie: Tie | undefined) => {
    const [a, b] = [from.key, to.key].toSorted() as [string, string];
    const side = from.key === a ? "ab" : "ba";
    const line = lines.get(`${a} ${b}`) ?? { a, b, bond: "other" as const };
    if (line[side] && tie) return;
    const sort = to.sort === "people" ? from.sort : to.sort;
    const bond = tie && !to.secret ? bondOf(tie.what, sort) : sort === "people" || to.secret ? "other" : sort;
    lines.set(`${a} ${b}`, { ...line, bond: line.bond === "other" ? bond : line.bond, ...(tie && { [side]: tie }) });
  };
  for (const piece of around.pieces) {
    if (isCovered(piece.id)) continue;
    const said = new Set<string>();
    for (const tie of piece.ties ?? []) {
      const id = leadsTo(tie, around.player);
      if (id === piece.id || (id !== undefined && isCovered(id))) continue;
      if (id !== undefined) said.add(id);
      if (tie.reader === "narrator" && !looked.has(tie.id)) {
        if (eye !== piece.id) continue;
        const key = `secret ${tie.id}`;
        nodes.set(key, { key, secret: tie.id, name: "A secret", short: "A secret", line: "", sort: "people", accent: "gray", you: false, age: null });
        add(own(piece), nodes.get(key)!, tie);
        continue;
      }
      const page = id === undefined ? undefined : byId.get(id);
      const other = page ? own(page) : { ...otherIn(tie, around, () => undefined), key: "" };
      // Somebody without a page is the same one wherever the name is the same.
      if (!page) {
        other.key = `name ${other.name.trim().toLocaleLowerCase()}`;
        if (!nodes.has(other.key)) nodes.set(other.key, other);
      }
      add(own(piece), nodes.get(other.key)!, tie);
    }
    // What only goes with it has no word. Ways between places are on the story's map.
    for (const id of piece.links) {
      const other = byId.get(id);
      if (!other || said.has(id) || id === piece.id || isCovered(id)) continue;
      const [one, two] = [otherOf(piece, around), otherOf(other, around)];
      if (one.sort === "place" && two.sort === "place") continue;
      add(own(piece), own(other), undefined);
    }
  }
  return { nodes, lines: [...lines.values()] };
}

export const across = ({ a, b }: Line, key: string): string => (a === key ? b : a);
/** What `from` says of the other. */
export const saidBy = (line: Line | undefined, from: string): Tie | undefined => (line?.a === from ? line.ab : line?.ba);

/** The lines of one, the closest first. */
export const linesOf = (lines: readonly Line[], key: string): Line[] =>
  lines.filter(({ a, b }) => a === key || b === key).toSorted((one, two) => RANK.indexOf(one.bond) - RANK.indexOf(two.bond));
