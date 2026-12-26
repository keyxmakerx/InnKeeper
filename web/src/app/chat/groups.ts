import type { Present } from "../../protocol/Present";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";

/** Whom the person here plays, now or before. Whoever another person plays, or
 * played, is somebody else. */
export const ownOf = ({ personas, playing }: SavedRoleplay): Set<string> => {
  const own = personas.filter(({ kind }) => kind !== "player" && kind !== "left");
  return new Set([playing, ...own.map(({ id }) => id)]);
};

export const isPersona = ({ personas }: SavedRoleplay, id: string): boolean =>
  personas.some((one) => one.id === id);

/** The group that somebody is in: its id, or null for the one on stage. */
export const groupOf = ({ elsewhere }: SavedRoleplay, who: string): string | null =>
  elsewhere.find(({ people }) => people.includes(who))?.id ?? null;

/** Everybody in a group. Of those on stage, whom the user plays comes first. */
export function peopleIn({ cast, playing, elsewhere }: SavedRoleplay, group: string | null): string[] {
  if (group !== null) return elsewhere.find(({ id }) => id === group)?.people ?? [];
  const apart = new Set(elsewhere.flatMap(({ people }) => people));
  const stage = cast.filter(({ piece, place }) => place === "stage" && !apart.has(piece));
  return [...new Set([playing, ...stage.map(({ piece }) => piece)])];
}

/** The group in which this was heard, as people stand now. */
export function groupThatHeard(
  now: SavedRoleplay,
  { present, from }: Pick<SavedMessage, "present" | "from">,
): string | null {
  if (now.elsewhere.length === 0) return null;
  const speaker = typeof from === "object" && "persona" in from ? [from.persona] : [];
  const heard = [...speaker, ...(present === "unknown" ? [] : present.known)];
  const groups = heard.filter((one) => isPersona(now, one)).map((one) => groupOf(now, one));
  return groups.length === 0 || groups.includes(null) ? null : groups[0]!;
}

/** Whether anybody whom a person plays in this group, as people stand now, was there. */
export function isHeardIn(
  now: SavedRoleplay,
  group: string | null,
): (message: Pick<SavedMessage, "present" | "from">) => boolean {
  const there = new Set(peopleIn(now, group).filter((one) => isPersona(now, one)));
  return ({ present, from }) =>
    present === "unknown" ||
    present.known.some((one) => there.has(one)) ||
    (typeof from === "object" && "persona" in from && there.has(from.persona));
}

/** Whether another person plays them. */
export const isPlayers = ({ personas }: SavedRoleplay, id: string): boolean =>
  personas.some((one) => one.id === id && one.kind === "player");

/** Whether somebody else plays in it, or did while it was open to others. */
export const hadOthers = ({ personas }: SavedRoleplay): boolean =>
  personas.some(({ kind }) => kind === "player" || kind === "left");

/** The roleplay with these gone from wherever they are. */
export function goneFrom(now: SavedRoleplay, who: readonly string[]): SavedRoleplay {
  const left = now.elsewhere
    .map((one) => ({ ...one, people: one.people.filter((id) => !who.includes(id)) }))
    // Characters alone are no group. Nobody plays there.
    .filter(({ people }) => people.some((id) => isPersona(now, id)));
  return { ...now, elsewhere: left, cast: placed(now, who, "away") };
}

/** Who came and who went with one message. */
export interface Moves {
  enters: string | null;
  leaves: readonly string[];
}

/** The roleplay after them. Whoever left is close by, and may come back. */
export function moved(now: SavedRoleplay, group: string | null, { enters, leaves }: Moves): SavedRoleplay {
  const left = leaves.length ? goneFrom(now, leaves) : now;
  const rest = leaves.length ? { ...left, cast: placed(left, leaves, "nearby") } : now;
  return enters ? withIn(rest, group, [enters]) : rest;
}

/** Whoever comes in with a message has heard it. */
export const withArrival = (present: Present, who: string | null): Present =>
  who === null || present === "unknown" || present.known.includes(who) ? present : { known: [...present.known, who] };

export const without = (present: Present, who: readonly string[]): Present =>
  present === "unknown" ? present : { known: present.known.filter((one) => !who.includes(one)) };

/** The roleplay as if they had not come or gone. */
export const unmoved = (now: SavedRoleplay, group: string | null, { enters, leaves }: Moves): SavedRoleplay => {
  const without = enters ? goneFrom(now, [enters]) : now;
  const rest = enters ? { ...without, cast: placed(without, [enters], "nearby") } : now;
  return leaves.length ? withIn(rest, group, leaves) : rest;
};

/** The roleplay with these again where they were before they came to a group. */
export function backWhere(now: SavedRoleplay, group: string | null, came: SavedRoleplay["cast"]): SavedRoleplay {
  const isHere = ({ piece }: { piece: string }) =>
    group === null
      ? now.cast.some((one) => one.piece === piece && one.place === "stage")
      : now.elsewhere.some(({ id, people }) => id === group && people.includes(piece));
  // Somebody else may have moved them since.
  return came.filter(isHere).reduce((then, one) => {
    const without = goneFrom(then, [one.piece]);
    return { ...without, cast: placed(without, [one.piece], one.place) };
  }, now);
}

/** The roleplay with these in a group. */
export function withIn(now: SavedRoleplay, group: string | null, who: readonly string[]): SavedRoleplay {
  if (group === null) return { ...now, cast: placed(now, who, "stage") };
  const elsewhere = now.elsewhere.map((one) =>
    one.id === group ? { ...one, people: [...new Set([...one.people, ...who])] } : one,
  );
  return { ...now, elsewhere };
}

const placed = ({ cast, playing }: SavedRoleplay, who: readonly string[], place: "stage" | "nearby" | "away") =>
  cast.map((one) => (who.includes(one.piece) && one.piece !== playing ? { ...one, place } : one));

/**
 * Whether nobody whom the person here plays was there for a message. It is covered
 * for the suspense, and not hidden from them. If nobody knows who was there, it is
 * shown.
 */
export function isCovered(saved: SavedRoleplay): (message: SavedMessage) => boolean {
  const own = ownOf(saved);
  return ({ present, from }) => {
    if (typeof from === "object" && "persona" in from && own.has(from.persona)) return false;
    return typeof present === "object" && !present.known.some((one) => own.has(one));
  };
}

/** Messages as the screen shows them: those covered in a row are one step. It has
 * the id of the first of them. */
export interface Step {
  id: string;
  lines: readonly [SavedMessage, ...SavedMessage[]];
  covered: boolean;
}

export function inSteps(
  messages: readonly SavedMessage[],
  covered: (message: SavedMessage) => boolean,
): Step[] {
  const steps: Step[] = [];
  for (const message of messages) {
    const last = steps.at(-1);
    const isHidden = covered(message);
    if (isHidden && last?.covered) {
      steps[steps.length - 1] = { ...last, lines: [...last.lines, message] };
    } else steps.push({ id: message.id, lines: [message], covered: isHidden });
  }
  return steps;
}
