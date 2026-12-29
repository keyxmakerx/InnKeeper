/** Which stories still say, word for word, what the app wrote where they play. */
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";

/**
 * Of the name and the whole text of each example. Their files are never fetched to
 * compare: whoever sees the requests could tell from it which story somebody plays.
 * The test beside the examples says what stands here after a text was changed.
 */
export const OURS: readonly string[] = [
  "953c3186659eb105e80a88f89d3652a592f14ee8bc62fe6e778071588e093756",
  "91dc8721d6222b5c86023ba69c55740c52809fd6a872673cdce31bf741a5efcc",
  "fa70a5d4889ef4d7ee198e222aba561d1716b18a6680feb5089a40f34cd1177d",
  "afda5fc28145e08f0dfea93811d93b7a416d526d36ef233f7bc592f2da5c56f6",
  "f434e8b911deac46d750482598aab29cb5874eeaf692339505832eb3b22566f1",
  "bb2c9da794279d56afbacb46eef8c614810acb0339fdf6ec497c01eee505658a",
  "5cf4fd69055b2ee909a47681acc4ebabbc548dec20f9cc2e1dc24d25a223dbd5",
  "64de662c1ebdf80a4632276f8a8f2acd91e3e1f468a6db573bf9cbd06e14b0bb",
  "9a2be90b316cddaeb7e8357437d73fdf2ce518f0ad4337e997bb37efa8084309",
  "aa2c608af55a897ac5604a218e27a2c79adb912510cc2787acc1d9a054ef3c35",
  "51f73ad3859ce75797612687fa226ee5015c140ba9d77c76ede05e09339120de",
  "70bedfd3c72d6e439b92e9c0ae34f260e369da752ea6092c7fe78f9ed693a9b5",
];

type Told = Pick<SavedRoleplay, "name" | "sections">;

/** What everybody in the story reads of where it plays. */
export const toldOfPlace = ({ sections }: Pick<Told, "sections">): string =>
  sections
    .filter(({ reader, text }) => reader === "everyone" && text.trim())
    .map(({ title, text }) => `${title}: ${text.trim()}`)
    .join("\n");

export async function printOf(story: Told): Promise<string> {
  const text = new TextEncoder().encode(JSON.stringify([story.name, toldOfPlace(story)]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", text));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Who made it, its scene and its ids prove nothing: only the words themselves count. */
export const isOurs = async (story: Told): Promise<boolean> => OURS.includes(await printOf(story));
