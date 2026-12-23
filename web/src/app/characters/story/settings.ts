/** How a story writes, as rows of the shared settings form. */
import type { ReplyLength } from "../../../protocol/ReplyLength";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { Stamps } from "../../../protocol/Stamps";
import type { TurnOrder } from "../../../protocol/TurnOrder";
import { turnNames } from "../../../ui/TurnOrder.svelte";
import type { Turns } from "../../../protocol/Turns";
import type { Inherited, SettingRow, SettingValue } from "../../../ui/settings";

type Values = Record<string, SettingValue>;

const options = <Value extends string>(names: Record<Value, string>) =>
  (Object.entries(names) as [Value, string][]).map(([value, label]) => ({ value, label }));

const lengths: Record<ReplyLength, string> = {
  fits_the_moment: "Fits the moment",
  short: "Short",
  medium: "Medium",
  long: "Long",
};
/** Here and below, the names that they have while the story is played. */
const orders: Record<TurnOrder, string> = {
  natural: turnNames.natural,
  list: turnNames.list,
  pooled: turnNames.random,
  manual: turnNames.choose,
};
const stamps: Record<Stamps, string> = {
  shown: "Shown",
  background: "Hidden, but the AI is told",
  off: "Off",
};

export const rows: readonly SettingRow[] = [
  {
    id: "length",
    label: "Length of a reply",
    help: "How much a character says at a time.",
    type: "choice",
    options: options(lengths),
  },
  {
    id: "order",
    label: "Who speaks next",
    help: "Natural means whoever was spoken to, then the more talkative ones.",
    type: "choice",
    options: options(orders),
  },
  {
    id: "most",
    label: "Replies after your message",
    help: "Each reply is a request to the AI.",
    type: "number",
    min: 1,
    max: 10,
    step: 1,
  },
  {
    id: "talk",
    label: "Limit for “Let them talk”",
    help: "They usually come to an end by themselves before that.",
    type: "number",
    min: 5,
    max: 100,
    step: 5,
  },
  {
    id: "pause",
    label: "Pause before each reply",
    help: "Time for you to step in.",
    type: "number",
    min: 0,
    max: 15,
    step: 1,
    format: (seconds) => `${seconds} s`,
  },
  {
    id: "stamps",
    label: "Time and place",
    help: "Keeps track of when and where the story is.",
    type: "choice",
    options: options(stamps),
  },
];

const usual: Values = {
  length: "fits_the_moment",
  order: "natural",
  most: 3,
  talk: 30,
  pause: 3,
  stamps: "shown",
};

export const inherited: Record<string, Inherited> = Object.fromEntries(
  Object.entries(usual).map(([id, value]) => [id, { value, from: "InnKeeper" }]),
);

/** Only what differs from the usual. */
export function settingsOf({ voice, turns, talk, stamps }: SavedRoleplay): Values {
  const all: Values = {
    length: voice.length ?? "fits_the_moment",
    order: turns.order,
    most: turns.most,
    talk: talk.limit,
    pause: talk.pause,
    stamps,
  };
  return Object.fromEntries(Object.entries(all).filter(([id, value]) => value !== usual[id]));
}

export function toSettings(
  values: Values,
  { voice, turns }: SavedRoleplay,
): Pick<SavedRoleplay, "voice" | "turns" | "talk" | "stamps"> {
  const all = { ...usual, ...values };
  return {
    voice: { ...voice, length: "length" in values ? (all.length as ReplyLength) : null },
    turns: { ...turns, order: all.order as TurnOrder, most: all.most as number },
    talk: { limit: all.talk as number, pause: all.pause as number },
    stamps: all.stamps as Stamps,
  };
}

/** Those that a scene has too. Its stories begin with them. */
export const turnRows = rows.filter(({ id }) => id === "order" || id === "most");

export const turnsShown = ({ order, most }: Turns): Values =>
  Object.fromEntries(Object.entries({ order, most }).filter(([id, value]) => value !== usual[id]));

export function toTurns(values: Values, turns: Turns): Turns {
  const { order, most } = { ...usual, ...values };
  return { ...turns, order: order as TurnOrder, most: most as number };
}
