import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { Data, Item } from "../data";

/** What a story or a scene says about who is in it. An older one may leave out either. */
type Holding = Partial<Pick<Scene | SavedRoleplay, "name" | "cast">>;

function grouped<T>(all: readonly T[], by: (one: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const one of all) groups.set(by(one), [...(groups.get(by(one)) ?? []), one]);
  return groups;
}

const sameName = ({ name }: Piece) => name.trim().toLocaleLowerCase();

/**
 * Where each of these came from, for those who share their name with another one.
 * Everything here is known already: nothing is stored for it. `holding` are the
 * scenes and then the stories of the user.
 */
export function whereFrom(
  characters: readonly Piece[],
  holding: readonly Holding[],
): ReadonlyMap<string, string> {
  const lines = new Map<string, string>();
  for (const twins of grouped(characters, sameName).values()) {
    if (twins.length < 2) continue;
    const alike = grouped(twins, (one) => fromOf(one, holding));
    for (const [line, those] of alike) {
      // By their ids, so that each keeps its number.
      const sorted = those.map(({ id }) => id).sort();
      for (const [at, id] of sorted.entries()) {
        lines.set(id, sorted.length > 1 ? `${at + 1} of ${sorted.length}: ${line}` : line);
      }
    }
  }
  return lines;
}

function fromOf(piece: Piece, holding: readonly Holding[]): string {
  const its = holding.find(({ cast = [] }) => cast.some((one) => one.piece === piece.id));
  if (its) return `In “${its.name || "No name"}”`;
  // What a file of another program or of InnKeeper leaves behind.
  if (Object.keys(piece.kept).length) return "From a file";
  return piece.creator ? `Made by ${piece.creator}` : "In no story yet";
}

/** The same, for a list on the screen. Looks at the stories only if it has to. */
export async function originsOf(data: Data, characters: readonly Piece[]): Promise<ReadonlyMap<string, string>> {
  if (new Set(characters.map(sameName)).size === characters.length) return new Map();
  const [scenes, stories] = await Promise.all([data.list<Holding>("scene"), data.list<Holding>("chat")]);
  const open = (items: Item<Holding>[]) => items.flatMap((one) => (one.state === "open" ? [one.content] : []));
  return whereFrom(characters, [...open(scenes), ...open(stories)]);
}
