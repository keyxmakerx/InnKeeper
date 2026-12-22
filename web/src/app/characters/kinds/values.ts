import { builtInKind } from "../../../engine";
import type { Kind } from "../../../protocol/Kind";
import type { KindStart } from "../../../protocol/KindStart";

/** What the pieces of a kind do in a story. */
export type Sort = "lore" | "speaks" | "happens";

export const sortOf = ({ voice, plan }: KindStart): Sort =>
  voice ? "speaks" : plan ? "happens" : "lore";

/** Only lore can be told always: the others are used in other ways. */
export const withSort = (start: KindStart, sort: Sort): KindStart => ({
  ...start,
  voice: sort === "speaks",
  plan: sort === "happens",
  usage: sort === "lore" ? start.usage : { ...start.usage, always: false },
});

export const blankKind = (): Kind => ({
  id: crypto.randomUUID(),
  name: "",
  accent: "teal",
  icon: "star",
  // The form asks. Until then, the side that asks for an age.
  people: true,
  starts_with: builtInKind("other").starts_with,
});
