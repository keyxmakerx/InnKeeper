import type { Accent } from "./theme";

/** The creator chooses one for each published thing. `edge` is for what most readers of `nsfw` would not want to come across. */
export type Level = "sfw" | "nsfw" | "edge";
export const levelNames: Record<Level, string> = { sfw: "SFW", nsfw: "NSFW", edge: "Edge" };
export const levelAbouts: Record<Level, string> = {
  sfw: "Nothing sexual. Everyone sees it.",
  nsfw: "Sexual content between adults.",
  edge: "What most NSFW readers would not want to come across.",
};
export const levels = (["sfw", "nsfw", "edge"] as const).map((value) => ({
  value,
  label: levelNames[value],
  about: levelAbouts[value],
}));

type Face = { name: string; src?: string; accent?: Accent };

/** One published thing, as the wall shows it. */
export type WallItem = {
  id: string;
  kind: "scene" | "person" | "lore" | "map";
  title: string;
  /** In a few words. A scene or a map shows who made it instead. */
  line: string;
  by: string;
  href: string;
  /** An address made from the picture's bytes. */
  src?: string;
  accent: Accent;
  level: Level;
  cast?: readonly Face[];
  /** The person has a copy. "old" when a newer version is out. */
  mine?: "copy" | "old";
};

/** What a person wants to come across. Private to them. */
export type Seen = { nsfw: boolean; edge: boolean; hidden: string[] };

const plain = (word: string) => word.trim().toLocaleLowerCase();

/** A hidden theme also hides what has the word as a tag. */
export function isSeen(item: { level: Level; themes?: readonly string[]; tags: readonly string[] }, seen: Seen): boolean {
  if (item.level !== "sfw" && !seen[item.level]) return false;
  const hidden = new Set(seen.hidden.map(plain));
  return ![...(item.themes ?? []), ...item.tags].some((word) => hidden.has(plain(word)));
}

/** NSFW and Edge need a stated age of 18 or over for everyone. */
export const grown = (age: number | undefined) => age !== undefined && age >= 18;
