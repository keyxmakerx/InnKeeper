import type { WrittenThen } from "../../../src/ui/written";

const minute = 60_000;
const day = 24 * 60 * minute;
const now = Date.now();

/** Made-up changes, the newest first. */
export const scribed: WrittenThen[] = [
  { id: "bridge", at: now, about: "lore", icon: "place", title: "Lore: The mill bridge", text: "Since then: it burned down on day 3. The only way over the river is the ferry.", line: "Added below your text, only in this story." },
  { id: "hand", at: now - minute, about: "memory", icon: "memory", title: "Two memories are one now", text: "Tam’s left hand is cut. He says it was the cellar window.", line: "Both said the same. The older one is kept behind it." },
  { id: "inn", at: now - minute * 2, about: "lore", icon: "scroll", title: "Short form: The Lantern Inn", text: "Old inn of dark timber on the pass, five guest rooms. Its lamp has burned for ninety years.", line: "Only the AI reads this, to save room. Your text stays whole." },
  { id: "trust", at: now - day, about: "memory", icon: "thread", title: "Memory: Ottoline and Wren", before: "Ottoline does not trust Wren.", text: "Ottoline trusts Wren again, a little." },
  { id: "key", at: now - day - minute, about: "memory", icon: "thing", title: "Memory: The brass key", text: "The brass key opens the room that is not on the plan.", undone: true },
  { id: "ferry", at: now - day * 40, about: "lore", icon: "place", title: "Lore: The ferry", text: "Since then: the ferryman wants two coins, not one.", settled: "You have changed it since." },
  ...Array.from({ length: 60 }, (_, at): WrittenThen => ({ id: `old-${at}`, at: now - day * (41 + Math.floor(at / 4)) - at * minute, about: at % 3 ? "memory" : "lore", icon: at % 3 ? "hourglass" : "scroll", title: at % 3 ? `Memory: Evening ${60 - at}` : `Short form: Room ${60 - at}`, text: at % 3 ? "They talked by the fire until the lamp was low." : "A small room under the roof, with a view of the pass." })),
];
