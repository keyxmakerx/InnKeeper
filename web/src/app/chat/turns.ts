import type { RoleplayMember } from "../../protocol/RoleplayMember";
import type { TurnOrder } from "../../protocol/TurnOrder";
import type { Turns as Shown } from "../../ui/TurnOrder.svelte";
import type { Ended } from "./playing.svelte";

/** The orders as the screen calls them. */
export const orders: Record<Shown, TurnOrder> = {
  natural: "natural",
  list: "list",
  random: "pooled",
  choose: "manual",
};
export const turnsOf = (order: TurnOrder): Shown =>
  (Object.keys(orders) as Shown[]).find((shown) => orders[shown] === order) ?? "natural";

/** The cast with those named in `ids` in that order. Nobody else moves. */
export function inOrder(cast: readonly RoleplayMember[], ids: readonly string[]): RoleplayMember[] {
  const named = ids.flatMap((id) => cast.find(({ piece }) => piece === id) ?? []);
  const places = new Set(named);
  return cast.map((member) => (places.has(member) ? named.shift()! : member));
}

/** Why they stopped, in plain words. */
export function whyEnded(
  { why, talk, ids }: Ended,
  order: TurnOrder,
  nameOf: (id: string) => string,
): string {
  const count = ids.length;
  if (typeof why === "object") return `They are waiting for ${nameOf(why.stands_by)}.`;
  switch (why) {
    case "stopped":
      return "You stopped them.";
    case "number":
      return talk
        ? `They stopped at your limit of ${count} replies.`
        : `They stopped after ${count} replies.`;
    case "user":
      return "They are waiting for you.";
    case "rest":
      return "The scene has come to rest.";
    case "repeats":
      return "They stopped because they began to repeat themselves.";
    case "everyone":
      return order === "list" ? "Everyone has spoken. Your turn." : "Nobody has more to say. Your turn.";
    case "no_speaker":
      return order === "manual" ? "Tap who speaks next." : "Nobody here can speak. Bring someone in.";
  }
}
