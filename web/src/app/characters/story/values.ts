/** Between the stored types and the plain values that the shared parts take. */
import { builtInKind, namedInADescription } from "../../../engine";
import type { Accent } from "../../../protocol/Accent";
import type { BuiltInKind } from "../../../protocol/BuiltInKind";
import type { Icon } from "../../../protocol/Icon";
import type { Importance } from "../../../protocol/Importance";
import type { Kind } from "../../../protocol/Kind";
import type { Outcome } from "../../../protocol/Outcome";
import type { Piece } from "../../../protocol/Piece";
import type { Plan } from "../../../protocol/Plan";
import type { RoleplayMember } from "../../../protocol/RoleplayMember";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { Section } from "../../../protocol/Section";
import type { Start } from "../../../protocol/Start";
import type { TimeOfDay } from "../../../protocol/TimeOfDay";
import type { Triggers } from "../../../protocol/Triggers";
import type { Usage } from "../../../protocol/Usage";
import type { Linkable } from "../../../ui/LinkPicker.svelte";
import { isDayPart, type PlanValue, type StartValue } from "../../../ui/plan";
import type { PieceLine } from "../../../ui/PieceList.svelte";
import type { SectionValue } from "../../../ui/readers";
import type { UsageValue } from "../../../ui/UsageField.svelte";

// Kinds

export const kindNames: Record<BuiltInKind, string> = {
  person: "Person",
  place: "Place",
  faction: "Group",
  thing: "Thing",
  event: "Event",
  rule: "Rule",
  plot: "Plot",
  other: "Other",
};

export type Look = { label: string; icon: Icon; accent: Accent };

const looks = new Map<BuiltInKind, Look>();
export function builtInLook(kind: BuiltInKind): Look {
  let look = looks.get(kind);
  if (!look) {
    const { accent, icon } = builtInKind(kind);
    look = { label: kindNames[kind], icon, accent };
    looks.set(kind, look);
  }
  return look;
}

/** How a piece's kind looks. One that is gone shows as "Other". */
export function lookOf({ kind }: Piece, kinds: readonly Kind[]): Look {
  if ("built_in" in kind) return builtInLook(kind.built_in);
  const own = kinds.find(({ id }) => id === kind.own);
  return own ? { label: own.name, icon: own.icon, accent: own.accent } : builtInLook("other");
}

export const isPerson = ({ kind }: Piece, kinds: readonly Kind[]) =>
  "built_in" in kind
    ? kind.built_in === "person"
    : (kinds.find(({ id }) => id === kind.own)?.people ?? false);

/** Characters, personas and the people in the lore. */
export const peopleIn = (pieces: readonly Piece[], kinds: readonly Kind[]) =>
  pieces.filter((piece) => piece.voice !== null || isPerson(piece, kinds));

const names = new Intl.ListFormat("en");
/**
 * Says whom the words for a picture name, because the picture service would see it.
 * Undefined if nobody. Whoever is a spoiler is not named here either.
 */
export function namingOf(words: string, people: readonly Piece[]): string | undefined {
  if (!words.trim()) return undefined;
  // Only names count, and this runs while the user types.
  const ids = new Set(namedInADescription(words, people.map((one) => ({ ...one, sections: [] }))));
  const named = people.filter(({ id }) => ids.has(id));
  if (!named.length) return undefined;
  if (named.some(({ spoiler }) => spoiler)) return "This holds somebody’s name";
  return `This names ${names.format(new Set(named.map(({ name }) => name)))}`;
}

/** A closed row, with what the piece says of itself. */
export function rowOf(piece: Piece, kinds: readonly Kind[], src: string | undefined): PieceLine {
  const look = lookOf(piece, kinds);
  const person = isPerson(piece, kinds) || piece.voice !== null;
  return {
    id: piece.id,
    name: piece.name,
    line: piece.summary,
    // As on the stage: without a colour of their own, people are grey.
    accent: piece.accent ?? (person ? "gray" : look.accent),
    person,
    src,
    kind: person ? undefined : look,
    importance: piece.importance,
  };
}

/** What a piece can be linked to. */
export function linkableOf(piece: Piece, kinds: readonly Kind[]): Linkable {
  const look = lookOf(piece, kinds);
  return { id: piece.id, name: piece.name, kind: { ...look, accent: piece.accent ?? look.accent } };
}

/** The part of the page where a piece of lore stands. */
export function partOf(piece: Piece): "world" | "events" | "rules" {
  if (piece.plan) return "events";
  if (!("built_in" in piece.kind)) return "world";
  const kind = piece.kind.built_in;
  return kind === "event" ? "events" : kind === "rule" ? "rules" : "world";
}

// Sections

/** What the part does not know about stays as it was. */
export const toSections = (values: readonly SectionValue[], before: readonly Section[]): Section[] =>
  values.map(({ id, title, text, reader, locked }) => {
    const known = before.find((section) => section.id === id);
    // Whatever comes from the page, a locked text stays until it is unlocked.
    const fixed = known?.locked && locked ? known : { title, text };
    return {
      id,
      title: fixed.title,
      text: fixed.text,
      reader,
      locked,
      place: known?.place ?? null,
      shows: known?.shows ?? null,
      ...(known?.traits && { traits: known.traits }),
    };
  });

// When it is used. The story can differ from the piece.

const adjustedIn = (roleplay: SavedRoleplay, piece: string) =>
  roleplay.adjusted.find((one) => one.piece === piece);

export const usageIn = (roleplay: SavedRoleplay, piece: Piece): Usage =>
  adjustedIn(roleplay, piece.id)?.usage ?? piece.usage;

export const importanceIn = (roleplay: SavedRoleplay, piece: Piece): Importance =>
  adjustedIn(roleplay, piece.id)?.importance ?? piece.importance;

/** What the story holds about a piece once these differ, or no longer do. */
export function adjust(
  roleplay: SavedRoleplay,
  piece: string,
  part: { importance?: Importance; usage?: Usage },
): Pick<SavedRoleplay, "adjusted"> {
  const before = adjustedIn(roleplay, piece);
  const after = { piece, importance: null, usage: null, ...before, ...part };
  return {
    adjusted: before
      ? roleplay.adjusted.map((one) => (one === before ? after : one))
      : [...roleplay.adjusted, after],
  };
}

export const usageValue = ({ always, when_linked, words }: Usage): UsageValue => ({
  always,
  linked: when_linked,
  words: words.any,
});

/** `words` belong to the piece, and the rest to the story. */
export const toUsage = (value: UsageValue, before: Usage): Usage => ({
  ...before,
  always: value.always,
  when_linked: value.linked,
  words: { ...before.words, any: value.words },
});

// Events

const noTriggers: Triggers = {
  any: [],
  also: [],
  also_rule: "any",
  exact_case: false,
  whole_words: true,
  patterns: false,
  look_back: null,
};

/** The stored form of what is on screen, with the fields that it does not show. */
const stored = new WeakMap<StartValue, Start<string>>();

const twoDigits = (number: number) => String(number).padStart(2, "0");
function timeValue(time: TimeOfDay | null): string {
  if (time === null) return "";
  return "part" in time ? time.part : `${twoDigits(time.clock.hour)}:${twoDigits(time.clock.minute)}`;
}

function toTime(time: string): TimeOfDay | null {
  if (isDayPart(time)) return { part: time };
  const [hour, minute] = time.split(":").map(Number);
  return hour === undefined || minute === undefined ? null : { clock: { hour, minute } };
}

function startValue(start: Start<string>): StartValue {
  const value = ((): StartValue => {
    if ("after_messages" in start) {
      return { type: "messages", messages: start.after_messages.messages };
    }
    if ("words" in start) return { type: "words", words: start.words.any };
    if ("chance" in start) return { type: "chance", percent: start.chance.percent };
    if ("at_time" in start) {
      const { day, time } = start.at_time;
      return { type: "time", ...(day !== null && { day }), time: timeValue(time) };
    }
    if ("sometime" in start) return { type: "sometime", ...start.sometime };
    if ("after_event" in start) return { type: "event", event: start.after_event.event };
    return { type: "reached", ...start.reached };
  })();
  stored.set(value, start);
  return value;
}

function toStart(value: StartValue, before: Start<string> | undefined): Start<string> {
  const unchanged = stored.get(value);
  if (unchanged) return unchanged;
  switch (value.type) {
    case "messages":
      return { after_messages: { messages: value.messages } };
    case "chance":
      return { chance: { percent: value.percent } };
    case "time":
      return { at_time: { day: value.day ?? null, time: toTime(value.time) } };
    case "sometime":
      return { sometime: { since: value.since, from: value.from, until: value.until } };
    case "reached":
      return { reached: { point: value.point, watched: value.watched } };
    case "words": {
      const words = before && "words" in before ? before.words : noTriggers;
      return { words: { ...words, any: value.words } };
    }
    case "event":
      // Another event has other ways to end.
      return { after_event: { event: value.event, outcome: null } };
  }
}

export function planValue({ starts, lasts, outcomes, again }: Plan<string>): PlanValue {
  return {
    starts: starts.map(startValue),
    lasts: lasts ?? undefined,
    outcomes: outcomes.map((outcome) => ({ ...outcome })),
    again: again === "never" ? undefined : again.after_pause.messages,
  };
}

export function toPlan(value: PlanValue, before: Plan<string>): Plan<string> {
  // Only a change to one of them leaves each at its place.
  const kept = value.starts.length === before.starts.length ? before.starts : [];
  return {
    starts: value.starts.map((start, at) => toStart(start, kept[at])),
    lasts: value.lasts ?? null,
    outcomes: value.outcomes.map(
      ({ id, point, watched, fact, unnoticed }): Outcome<string> => ({
        id,
        point,
        watched,
        fact,
        unnoticed,
      }),
    ),
    again: value.again === undefined ? "never" : { after_pause: { messages: value.again } },
    // Not on this form.
    ...(before.reveals && { reveals: before.reveals }),
  };
}

// People

/** Folded away under their group, or else under where they are. */
export function placeOf(member: RoleplayMember, roleplay: SavedRoleplay): string | undefined {
  if (member.place === "stage") return undefined;
  const group = roleplay.groups.find(({ id }) => id === member.group);
  return group?.name || (member.place === "nearby" ? "Nearby" : "Elsewhere");
}

/** Puts a member in the group with this name, made if there is none, and drops
    groups that nobody is in. */
export function putInGroup(
  roleplay: SavedRoleplay,
  piece: string,
  name: string,
): Pick<SavedRoleplay, "cast" | "groups"> {
  const wanted = name.trim();
  let groups = roleplay.groups;
  let group = wanted ? groups.find((one) => one.name === wanted) : undefined;
  if (wanted && !group) {
    group = { id: crypto.randomUUID(), name: wanted, voice: { model: null, length: null, settings: {} } };
    groups = [...groups, group];
  }
  const cast = roleplay.cast.map((member) =>
    member.piece === piece ? { ...member, group: group?.id ?? null } : member,
  );
  const used = new Set(cast.map((member) => member.group));
  return { cast, groups: groups.filter(({ id }) => used.has(id)) };
}
