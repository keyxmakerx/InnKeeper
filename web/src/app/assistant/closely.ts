import { askKeeperTo, chosen, type Question, questions } from "../close/choices";
import { CLOSE_LIMITS, closeOf, NO_CHOICES, readClose, saveClose, withClose } from "../close/close.svelte";
import type { CloseChoices } from "../../protocol/CloseChoices";
import type { CloseField } from "../../protocol/CloseField";
import type { CloseMenu } from "../../protocol/CloseMenu";
import type { CloseMenus } from "../../protocol/CloseMenus";
import type { CloseWhen } from "../../protocol/CloseWhen";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { ThemeUse } from "../../protocol/ThemeUse";
import type { Data } from "../data";
import { isWrittenYoung } from "./ages";

// The menus NSFW and Edge, and what differs in one story, as Keeper reads and drafts them. The
// level, who makes the first move and the word that ends it are for the person alone. Nothing
// here can write one of those.

export type CloseLevel = "nsfw" | "edge";
export const CLOSE_LEVELS: readonly CloseLevel[] = ["nsfw", "edge"];
export const CLOSE_NAMES: Readonly<Record<CloseLevel, string>> = { nsfw: "NSFW", edge: "Edge" };

/** One menu as a thing, so that the rules for the person's own things count for it. */
export interface CloseThing {
  id: string;
  name: string;
  closeTo: CloseLevel;
  menu: CloseMenu;
  summary: "";
  picture: null;
  drafted_from_private: boolean;
  drafted_from_outside: boolean;
}

/** What Keeper may draft of the choices, in the words of the pages. Never who makes the first move. */
export type Choice = Exclude<Question, "first_move">;
export const CHOICE_NAMES = (Object.keys(questions) as Question[]).filter((one): one is Choice => one !== "first_move");
/** The rest stands only in the menu Edge. */
const IN_BOTH: readonly Choice[] = ["pace", "detail", "afterwards"];
export const choicesOf = (level: CloseLevel): readonly Choice[] => (level === "edge" ? CHOICE_NAMES : IN_BOTH);

export const WHENS: Readonly<Record<CloseWhen, string>> = { first_move: "At the first move", while_close: "While close", afterwards: "Afterwards", any: "Any of these" };
export const USES: Readonly<Record<ThemeUse, string>> = { often: "Often", sometimes: "Sometimes", ask_first: "Ask me first" };

/** What a part of a draft is there, beside its text. */
export type CloseAs =
  | { part: "choice" }
  | { part: "field"; name: string; when: CloseWhen; who: string | null; every_time: boolean }
  | { part: "theme"; how: ThemeUse }
  | { part: "person" };

type Records = Pick<Data, "get" | "list" | "save" | "remove" | "idFor">;
const NO_MENU: CloseMenu = { choices: NO_CHOICES, fields: [], themes: [] };

const thingFor = async (data: Pick<Data, "idFor">, level: CloseLevel, menu = NO_MENU): Promise<CloseThing> => ({
  id: await data.idFor(`close ${level}`),
  name: `Your menu for ${CLOSE_NAMES[level]}`,
  closeTo: level,
  menu,
  summary: "",
  picture: null,
  drafted_from_private: false,
  drafted_from_outside: false,
});
/** Without what is in them, which is read only when the person asks. */
export const menusAs = (data: Pick<Data, "idFor">): Promise<CloseThing[]> => Promise.all(CLOSE_LEVELS.map((level) => thingFor(data, level)));

/** Undefined if the record does not open. */
export async function openMenu(data: Records, level: CloseLevel): Promise<CloseThing | undefined> {
  const menus = await readClose(data);
  return menus ? thingFor(data, level, menus[level]) : undefined;
}
export async function openMenuById(data: Records, id: string): Promise<CloseThing | undefined> {
  for (const one of await menusAs(data)) if (one.id === id) return openMenu(data, one.closeTo);
  return undefined;
}

/** Made on what is stored at that moment, so nothing that the page saved meanwhile is lost.
 * Made twice it comes out the same. */
export async function changeMenu(data: Records, id: string, change: (now: CloseThing) => CloseThing): Promise<void> {
  const one = (await menusAs(data)).find((it) => it.id === id)!;
  await saveClose(data, (menus) => ({ ...menus, [one.closeTo]: change({ ...one, menu: menus[one.closeTo] }).menu }));
}

const entriesOf = (menus: CloseMenus) => CLOSE_LEVELS.flatMap((level) => [...menus[level].fields, ...menus[level].themes]);
/** Whether the person took one of these fields or themes out. Nobody can tell while the record
 * does not open, or is still on its way to a new device. */
export async function isTakenOut(data: Records, ids: readonly string[]): Promise<boolean> {
  if (!ids.length || !(await data.get(await data.idFor("close")))) return false;
  const menus = await readClose(data);
  if (!menus) return false;
  const there = new Set(entriesOf(menus).map(({ id }) => id));
  return ids.some((id) => !there.has(id));
}

// Parts of a draft

type Where = { target?: string | undefined; close?: CloseAs | undefined };
type Holder = CloseThing | SavedRoleplay;
export const isMenu = (content: object): content is CloseThing => "closeTo" in content;

const labelOf = (choices: CloseChoices, one: Choice): string => {
  const now = choices[one];
  return now === null || now === undefined ? "" : (questions[one].options[String(now)] ?? "");
};
const withLabel = (choices: CloseChoices, one: Choice, label: string): CloseChoices => ({
  ...choices,
  ...chosen(one, Object.entries(questions[one].options).find(([, other]) => other === label)?.[0] ?? null),
});
const isChoice = (target: string): target is Choice => CHOICE_NAMES.some((one) => one === target);

/** What stands there now. Undefined if it has no such place. */
export function closeStanding(content: Holder, { target = "", close }: Where): string | undefined {
  if (close?.part === "choice") return isChoice(target) ? labelOf(isMenu(content) ? content.menu.choices : closeOf(content).choices, target) : undefined;
  if (isMenu(content)) {
    if (close?.part === "field") return content.menu.fields.find(({ id }) => id === target)?.text ?? "";
    return close?.part === "theme" ? (content.menu.themes.find(({ id }) => id === target)?.text ?? "") : undefined;
  }
  return close?.part === "person" ? (closeOf(content).people.find(({ piece }) => piece === target)?.text ?? "") : undefined;
}

export type NotFitting = "too_long" | "too_many";
/** Puts one part in its place and touches nothing else. An empty text takes it out. */
export function withClosePart(content: Holder, { target = "", close }: Where, text: string): Holder | NotFitting {
  const withChoice = (choices: CloseChoices): CloseChoices => withLabel(choices, target as Choice, text);
  const put = <T extends object>(all: readonly T[], isIt: (one: T) => boolean, next: T, isKept = !!text): T[] => {
    const rest = all.some(isIt) ? all.map((one) => (isIt(one) ? next : one)) : [...all, next];
    return isKept ? rest : all.filter((one) => !isIt(one));
  };
  const letters = [...text].length;
  if (!isMenu(content)) {
    const now = closeOf(content);
    if (close?.part === "choice") return withClose(content, { ...now, choices: withChoice(now.choices) });
    if (letters > CLOSE_LIMITS.person) return "too_long";
    const old = now.people.find(({ piece }) => piece === target);
    // Whoever the person lets begin keeps that, also without a text.
    const isKept = !!text || (old?.may_begin ?? null) !== null;
    const people = put(now.people, ({ piece }) => piece === target, { piece: target, may_begin: old?.may_begin ?? null, text }, isKept);
    return withClose(content, { ...now, people });
  }
  const { menu } = content;
  if (close?.part === "field") {
    const { name, when, who, every_time } = close;
    const field: CloseField = { id: target, name, text, when, who, every_time };
    const fields = put(menu.fields, ({ id }) => id === target, field);
    if (letters > CLOSE_LIMITS.field || [...name].length > CLOSE_LIMITS.field_name) return "too_long";
    return fields.length > CLOSE_LIMITS.fields ? "too_many" : { ...content, menu: { ...menu, fields } };
  }
  if (close?.part === "theme") {
    const themes = put(menu.themes, ({ id }) => id === target, { id: target, text, how: close.how });
    if (letters > CLOSE_LIMITS.theme) return "too_long";
    return themes.length > CLOSE_LIMITS.themes ? "too_many" : { ...content, menu: { ...menu, themes } };
  }
  return { ...content, menu: { ...menu, choices: withChoice(menu.choices) } };
}
/** Everything about a field or theme but its text, as it stands now. */
export function closeAs(content: Holder, target: string): CloseAs | undefined {
  if (!isMenu(content)) return undefined;
  const field = content.menu.fields.find(({ id }) => id === target);
  if (field) return { part: "field", name: field.name, when: field.when, who: field.who ?? null, every_time: field.every_time };
  const theme = content.menu.themes.find(({ id }) => id === target);
  return theme && { part: "theme", how: theme.how };
}

const sameAs = (one: CloseAs | undefined, two: CloseAs | undefined): boolean => {
  if (!one || !two || one.part !== two.part) return one === two;
  if (one.part === "field" && two.part === "field") return one.name === two.name && one.when === two.when && one.who === two.who && one.every_time === two.every_time;
  return one.part !== "theme" || two.part !== "theme" || one.how === two.how;
};
/** Whether all but its text stands there as the card says. */
export const standsAs = (content: Holder, { target = "" }: Where, was: CloseAs | undefined): boolean => sameAs(closeAs(content, target), was);

/** What a card says beside the text. `nameOf` is for the person alone. */
export function hintOf(close: CloseAs, nameOf: (id: string) => string | undefined): string {
  if (close.part === "theme") return USES[close.how];
  if (close.part !== "field") return "";
  const whom = close.who === null ? "everybody" : (nameOf(close.who) ?? "somebody who is gone");
  return `${WHENS[close.when]}, for ${whom}, ${close.every_time ? "every time" : "takes turns with the others"}`;
}

/** These words leave no doubt that somebody is no adult. “Baby” is what lovers say. */
export const tellsOfYoung = (text: string): boolean => isWrittenYoung({ name: "", summary: text.replace(/\bbab(?:y|ies)\b/giu, "") });

// What the person's own words ask about

export interface AsksClose {
  levels: readonly CloseLevel[];
  story: boolean;
  any: boolean;
}
export const ASKS_NO_CLOSE: AsksClose = { levels: [], story: false, any: false };

const CLOSENESS = /\bwhen (?:it|things?|we|they|people|you two|(?:a|the) scene) (?:gets?|comes?) (?:\p{L}+ )?(?:close|closer|intimate)\b|\b(?:close|intimate) (?:scenes?|moments?)\b/iu;
const MENU = /\b(?:nsfw|edge) (?:menus?|pages?|settings?|fields?|themes?)\b|\bmenus? (?:for|of) (?:nsfw|edge)\b/iu;
const PARTS = /\b(?:menus?|fields?|themes?|pace|slow(?:er|ly)?|fast(?:er)?|who leads|after(?:wards|care)|first moves?|detail(?:ed|s)?|hinted|check(?:s|ing)? (?:in )?on me|nervous|pet names?)\b/iu;
const NAMED: Readonly<Record<CloseLevel, RegExp>> = { nsfw: /\b(?:nsfw|not sfw)\b/iu, edge: /\bEdge\b|\bedge(?= (?:menu|page|settings?|fields?|themes?|stor|level|scenes?))/u };
const BOTH = /\b(?:my|both|all|the) (?:\p{L}+ )?menus\b/iu;
const HERE = /\b(?:this|the|my|our) (?:\p{L}+ )?(?:story|chat|roleplay)\b|\bhere\b|\bjust (?:for )?(?:him|her|them)\b/iu;

/** “My menus” are both. */
function levelsIn(words: string): CloseLevel[] {
  const named = CLOSE_LEVELS.filter((one) => NAMED[one].test(words));
  return !named.length && BOTH.test(words) ? [...CLOSE_LEVELS] : named;
}
const BUTTONS: ReadonlySet<string> = new Set(Object.values(askKeeperTo).map((one) => one.trim()));
/** What the person wrote, and what they pressed on the pages of the menus. No other line that a
 * page gave along counts as a wish of theirs. */
export const withButtons = (words: string, own: string): string => [...words.split("\n").filter((line) => BUTTONS.has(line.trim())), own].join("\n");
/** Of something new, “a slow scene” says nothing about a menu. */
export function asksClose(words: string, isNew: boolean): AsksClose {
  const levels = levelsIn(words);
  const isMenuMeant = MENU.test(words) || /\bwhen it gets close\b/iu.test(words);
  const any = isMenuMeant || (!isNew && (CLOSENESS.test(words) || (levels.length > 0 && PARTS.test(words))));
  return any ? { levels, story: CLOSENESS.test(words) || HERE.test(words), any } : ASKS_NO_CLOSE;
}
// “Add two things to it, they always call me captain” goes on with the menu of a moment ago.
const GOES_ON = /^\W*(?:(?:ok(?:ay)?|yes|yeah|and|also|now|then|please|can you|could you|let['’]?s)\W+)*(?:add|put|make|change|take|remove|set)\b.*\b(?:it|that|this|there|them|things?|ones?|more)\b|\b(?:they|every(?:one|body))\b.*\b(?:me|my)\b/iu;
const ELSEWHERE = /\b(?:characters?|personas?|person|scenes?|stor(?:y|ies) with|lore(?:book)?s?|maps?|outfits?|ledger|places?|delete)\b/iu;
/** Whether longer words, too, still speak of the menu that was spoken of just before. */
export const isStillClose = (before: AsksClose, words: string, isNew: boolean): boolean =>
  before.any && !isNew && !ELSEWHERE.test(words) && (PARTS.test(words) || GOES_ON.test(words.slice(0, 1000)));
/** An answer goes on with what was asked before. */
export function goesOnClose(before: AsksClose, words: string): AsksClose {
  if (!before.any) return before;
  const levels = levelsIn(words);
  return { ...before, levels: levels.length ? levels : before.levels, story: before.story || HERE.test(words) };
}

/** A press on an answer counts only for which one they mean, whoever wrote it on the button. */
export function picksClose(before: AsksClose, answer: string): AsksClose {
  const level = CLOSE_LEVELS.find((one) => new RegExp(`^(?:all |the )?${one}(?: stories| menu)?$`, "iu").test(answer.trim()));
  if (!before.any) return before;
  if (level) return { ...before, levels: [level] };
  return /^(?:only |just )?(?:in |for )?this (?:one |story)?$/iu.test(answer.trim()) ? { ...before, story: true } : before;
}

/** Only the person sets this, and models take “who leads” for it. */
export const saysFirstMove = (words: string): boolean => /\bfirst moves?\b|\b(?:who (?:may |can |should )?|let (?:me|them|him|her|either of us) )(?:begins?|starts?)\b/iu.test(words);
export const saysWhoLeads = (words: string): boolean => /\b(?:leads?|leading|in charge|control|take over|takes over)\b/iu.test(words);

/** “A masked ball, but ask me first”: what they want to be asked about never goes without it. */
export function wantsAsking(theme: string, said: readonly string[]): boolean {
  const last = said.at(-1) ?? "";
  // “They should check on me now and then” is about something else.
  const isMeant = speaksOf(theme, [last]) || last.trim().split(/\s+/u).length <= 6;
  if (isMeant && !ASKED_FIRST.test(last) && /\b(?:often|sometimes|now and then|without asking|(?:do not|don['’]?t|no need to|stop) ask(?:ing)?)\b/iu.test(last)) return false;
  const named = said.findLast((one) => speaksOf(theme, [one]));
  return !!named && ASKED_FIRST.test(named);
}
const ASKED_FIRST = /\bask(?:s|ed|ing)? (?:me )?(?:first|before|every time|each time)\b/iu;

const stem = (word: string) => word.toLocaleLowerCase().slice(0, 4);
const stemsOf = (text: string) => [...text.matchAll(/[\p{L}\p{M}]{4,}/gu)].map(([one]) => stem(one));
const holdsWords = (said: readonly string[], text: string) => said.some((one) => one.toLocaleLowerCase().includes(text.trim().toLocaleLowerCase()));
/** Whether words speak of a theme: most of what it says stands in them. */
function speaksOf(theme: string, said: readonly string[]): boolean {
  const own = new Set(said.flatMap(stemsOf));
  const all = stemsOf(theme);
  return all.length ? all.filter((one) => own.has(one)).length * 2 > all.length : holdsWords(said, theme);
}

const wordsOf = (text: string) => text.toLocaleLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
/** “Dancing” and “dance”, but not “strangling” and “stranger”, or “handcuffs” and “hands”. */
const isSameWord = (one: string, two: string): boolean => {
  const [short, long] = [one, two].map((word) => word.replace(/(?<=.{3})(?:ing|ed|es|s|e|y)$/u, "")).sort((a, b) => a.length - b.length) as [string, string];
  return short === long || (short.length >= 4 && long.startsWith(short) && long.length <= short.length + 2);
};
/** They name nothing. */
const FILLS = new Set("with from into onto that this these those their them they then when where while about like some more being have having only over under each other after before between very and the for who".split(" "));
// Words stand there without a space between them, or change at their end in other ways.
const IN_A_ROW = /[\u0e00-\u0fff\u1000-\u109f\u1100-\u11ff\u1780-\u17ff\u2e80-\uffff]/u;
/** Whether a theme is in the person's own words: all that it names, they named. Nothing may
 * be added, or it would suggest something. */
export function isTheirTheme(theme: string, said: readonly string[]): boolean {
  if (IN_A_ROW.test(theme)) return holdsWords(said, theme);
  const own = [...new Set(said.flatMap(wordsOf))];
  const all = wordsOf(theme);
  const named = all.filter((one) => one.length > 2 && !FILLS.has(one));
  return all.length > 0 && (named.length ? named : all).every((one) => own.some((other) => isSameWord(one, other)));
}
