import { asGroup, stampOf, stampsHeld } from "../../engine";
import { emptyMessage } from "../../engine/saved";
import type { MessageStamp } from "../../protocol/MessageStamp";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Stamp } from "../../protocol/Stamp";
import { groupOf, isCovered, isPersona, peopleIn, type Step } from "./groups";

/** Whether it says where those are whom the user plays. A message can have gone
 * somewhere without them. */
export function isStampHere(saved: SavedRoleplay): (message: SavedMessage) => boolean {
  const covered = isCovered(saved);
  return (message) => message.stamp !== null && !covered(message);
}

/** The branch without where others have gone since. An AI would think that this is
 * where the story is now. */
export function stampedHere(saved: SavedRoleplay, branch: SavedMessage[]): SavedMessage[] {
  const at = branch.findLastIndex(isStampHere(saved));
  const isPast = (message: SavedMessage, index: number) => index <= at || message.stamp === null;
  return branch.every(isPast)
    ? branch
    : branch.map((message, index) => (isPast(message, index) ? message : { ...message, stamp: null }));
}

/** Where and when it starts, if whoever began it said so and nothing has been said in it.
 * It stands as a way to begin that has no words. */
export const startOf = (saved: SavedRoleplay, branch: readonly SavedMessage[]): Stamp | undefined =>
  branch.every((message) => message.out_of_character)
    ? (saved.openings.find(({ text, stamp }) => stamp && !text.trim())?.stamp ?? undefined)
    : undefined;

/** Of what a group heard. A persona who has just come in has heard nothing yet, and
 * is where those are who are with them. */
export function stampAmong(
  saved: SavedRoleplay,
  heard: readonly SavedMessage[],
  whole: readonly SavedMessage[],
  group: string | null,
): Stamp | undefined {
  const kept = keptStamp(saved, whole, group);
  if (kept) return kept;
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
  const kept = keptStamp(saved, branch, group) ?? startOf(saved, branch);
  if (kept) return { stamp: kept, by_hand: false };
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

const inWords = (...parts: readonly string[]): string =>
  parts.map((one) => one.trim()).filter(Boolean).join(", ");
const isSame = (one: string, other: string) =>
  one.trim().toLowerCase() === other.trim().toLowerCase();

/**
 * Where a message was said, if that is not the place that the top of the page names,
 * and when, if that is another time too.
 */
export function saidElsewhere(there: Stamp | undefined, here: Stamp | undefined): string | undefined {
  if (!there?.place.trim() || isSame(there.place, here?.place ?? "")) return undefined;
  return inWords(isSame(there.time, here?.time ?? "") ? "" : there.time, there.place);
}

/** For each message where and when it was said. Empty for a story that never split, or
 * that shows no time and place. */
export function heldIn(saved: SavedRoleplay, branch: readonly SavedMessage[]): Map<string, Stamp> {
  const mayHaveSplit = saved.may_split || saved.elsewhere.length > 0;
  if (saved.stamps !== "shown" || !mayHaveSplit) return new Map();
  // Without their words, because a long story takes a while to hand over.
  return new Map(stampsHeld(saved, branch.map((one) => ({ ...one, text: "" }))));
}

/**
 * The next message of the same people, if one of these said where and when they are and
 * is about to say it no more. It says so from then on: the story stays where it has gone.
 */
export function stampedNext(
  saved: SavedRoleplay,
  branch: readonly SavedMessage[],
  gone: readonly string[],
): SavedMessage | undefined {
  const at = branch.findIndex(({ id }) => gone.includes(id));
  const last = branch[at];
  if (!last?.stamp || last.hidden) return undefined;
  const people = personasIn(saved, last);
  const next = branch
    .slice(at + 1)
    .filter((one) => !one.hidden && !one.out_of_character)
    .find((one) => {
      const there = personasIn(saved, one);
      return !people || !there || there.some((id) => people.includes(id));
    });
  if (!next || next.stamp) return undefined;
  // Whoever joined them since may have brought a newer one along.
  const stamp = new Map(stampsHeld(saved, branch)).get(next.id) ?? last.stamp.stamp;
  return { ...next, stamp: { stamp, by_hand: false } };
}

/**
 * A message of this branch as it is once it is deleted. If it was the last that said
 * where its people met or parted from others, that much of it stays, and who was there.
 * Deleting changes nothing about who is with whom, so the story stays where it has gone.
 */
export function emptiedIn(
  saved: SavedRoleplay,
  branch: readonly SavedMessage[],
  message: SavedMessage,
): SavedMessage {
  const empty = emptyMessage(message);
  const at = branch.findIndex(({ id }) => id === message.id);
  const people = personasIn(saved, message);
  if (at < 0 || !message.stamp || !people?.length) return empty;
  const rest = branch.map((one) => (one.id === message.id ? empty : one));
  const later = branch.slice(at + 1).filter(isSaid);
  // Whoever was there can be in several groups by now.
  const isNeeded = [...new Set(people.map((id) => groupOf(saved, id)))].some((group) => {
    const together = personasOf(saved, group);
    return !later.some((one) => isAmong(saved, one, together)) && isAstray(saved, rest, group);
  });
  if (!isNeeded) return empty;
  return { ...empty, stamp: { ...message.stamp, by_hand: false }, present: { known: people } };
}

/** Where a group met or parted from others, if all that said so is deleted or hidden and nobody
 * there has said anything since. */
function keptStamp(
  saved: SavedRoleplay,
  branch: readonly SavedMessage[],
  group: string | null,
): Stamp | undefined {
  // The newest one is looked at first, and it nearly always was said.
  let people: string[] | undefined;
  for (const one of branch.toReversed()) {
    if (!isSaid(one) && !one.stamp) continue;
    people ??= personasOf(saved, group);
    if (!isAmong(saved, one, people)) continue;
    if (isSaid(one)) return undefined;
    if (one.hidden && one.stamp) return isAstray(saved, branch, group) ? one.stamp.stamp : undefined;
  }
  return undefined;
}

const isSaid = ({ hidden, out_of_character }: SavedMessage) => !hidden && !out_of_character;
const personasOf = (saved: SavedRoleplay, group: string | null) =>
  peopleIn(saved, group).filter((id) => isPersona(saved, id));

function isAmong(saved: SavedRoleplay, message: SavedMessage, people: readonly string[]): boolean {
  const there = personasIn(saved, message);
  return !there || there.some((id) => people.includes(id));
}

/**
 * Whether what was said does not tell where a group is: some of them were last at another
 * place than the others, or together with somebody who is in another group now.
 */
function isAstray(saved: SavedRoleplay, branch: readonly SavedMessage[], group: string | null): boolean {
  if (!saved.may_split && saved.elsewhere.length === 0) return false;
  const last = new Set(
    personasOf(saved, group).flatMap((id) => {
      const at = branch.findLastIndex((one) => isSaid(one) && isAmong(saved, one, [id]));
      return at < 0 ? [] : [at];
    }),
  );
  const isApart = (id: string) => groupOf(saved, id) !== group;
  const places = new Set<string>();
  for (const at of last) {
    const there = personasIn(saved, branch[at]!) ?? [];
    if (there.some(isApart)) return true;
    const heard = branch.slice(0, at + 1).filter((one) => isAmong(saved, one, there));
    const stamp = last.size > 1 && stampOf(heard);
    if (stamp) places.add(inWords(stamp.time, stamp.place));
  }
  return places.size > 1;
}

/** Undefined if nobody knows who was there. */
function personasIn(saved: SavedRoleplay, { present, from }: SavedMessage): string[] | undefined {
  if (present === "unknown") return undefined;
  const speaker = typeof from === "object" && "persona" in from ? [from.persona] : [];
  return [...speaker, ...present.known.filter((id) => isPersona(saved, id))];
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
  const held = heldIn(saved, branch);
  let written = "";
  for (const { id, covered, lines } of steps) {
    const isTold = !covered && !lines[0].out_of_character;
    const stamp = isTold ? held.get(id) : undefined;
    const line = stamp ? inWords(stamp.time, stamp.place) : "";
    if (!line || line === written) continue;
    all.set(id, line);
    written = line;
  }
  return all;
}
