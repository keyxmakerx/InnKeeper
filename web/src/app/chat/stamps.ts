import { asGroup, stampOf, stampsHeld } from "../../engine";
import type { MessageStamp } from "../../protocol/MessageStamp";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Stamp } from "../../protocol/Stamp";
import { isCovered, peopleIn, type Step } from "./groups";

/** Whether it says where those are whom the user plays. A message can have gone
 * somewhere without them. */
export function isStampHere(saved: SavedRoleplay): (message: SavedMessage) => boolean {
  const covered = isCovered(saved);
  return (message) => message.stamp !== null && !covered(message);
}

/** Of what a group heard. A persona who has just come in has heard nothing yet, and
 * is where those are who are with them. */
export function stampAmong(
  saved: SavedRoleplay,
  heard: readonly SavedMessage[],
  whole: readonly SavedMessage[],
  group: string | null,
): Stamp | undefined {
  const here = peopleIn(saved, group);
  const byOthers = () =>
    whole.filter(({ present }) => present !== "unknown" && present.known.some((one) => here.includes(one)));
  return stampOf([...heard]) ?? stampOf(byOthers()) ?? undefined;
}

/** The time and place that hold in a group after the last of these messages. */
export function stampIn(
  saved: SavedRoleplay,
  branch: readonly SavedMessage[],
  group: string | null,
): Stamp | undefined {
  if (saved.elsewhere.length === 0) return branch.findLast(isStampHere(saved))?.stamp?.stamp;
  const heard = asGroup(saved, branch, group)?.branch;
  return heard && stampAmong(saved, heard, branch, group);
}

/**
 * The whole time and place for the next message of a group, while there are
 * others. Without it the group would go by what holds somewhere else.
 */
export function stampFor(
  saved: SavedRoleplay,
  branch: readonly SavedMessage[],
  group: string | null,
): MessageStamp | null {
  if (saved.elsewhere.length === 0) {
    // Others can have gone somewhere without whom the user plays.
    const newest = branch.findLast(({ stamp }) => stamp);
    const stamp = newest && isCovered(saved)(newest) ? stampIn(saved, branch, null) : undefined;
    return stamp ? { stamp, by_hand: false } : null;
  }
  const heard = asGroup(saved, branch, group)?.branch;
  if (!heard) return null;
  const last = heard.findLast(({ hidden }) => !hidden);
  const here = peopleIn(saved, group);
  const known = !last || last.present === "unknown" ? [] : last.present.known;
  if (known.length === here.length && here.every((one) => known.includes(one))) return null;
  const stamp = stampAmong(saved, heard, branch, group);
  return stamp ? { stamp, by_hand: false } : null;
}

/**
 * Where the story goes on in another place or at another time than it was read last,
 * by the step that says so. Empty for a story that never split. What is covered says
 * neither where nor when. What is said about the story is said at no place in it.
 */
export function headings(
  saved: SavedRoleplay,
  branch: readonly SavedMessage[],
  steps: readonly Step[],
): Map<string, string> {
  const all = new Map<string, string>();
  if (saved.stamps !== "shown") return all;
  const held = new Map(stampsHeld(saved, branch));
  let written = "";
  for (const { id, covered, lines } of steps) {
    const isTold = !covered && !lines[0].out_of_character;
    const stamp = isTold ? held.get(id) : undefined;
    const line = stamp ? [stamp.time, stamp.place].map((one) => one.trim()).filter(Boolean).join(", ") : "";
    if (!line || line === written) continue;
    all.set(id, line);
    written = line;
  }
  return all;
}
