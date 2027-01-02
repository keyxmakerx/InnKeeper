/**
 * Mends what small models often get wrong in a draft. Nothing here decides what
 * may be read or saved: that is up to `Desk` and the person.
 */
import { builtInKind } from "../../engine";
import type { Reader } from "../../protocol/Reader";
import { traitLines, wholeText } from "../characters/whole";
import { isNamed } from "../../ui/suggest";
import { type Field, openingsOf, pieceOf } from "./apply";
import { isBeside } from "./beside";
import { type Draft, NEW_KINDS, type NewKind, type Wanted } from "./drafts.svelte";
import { isSecret } from "./words";

type Titled = Wanted["sections"][number];

/** What the app starts each kind with. */
export function usualSections(kind: NewKind): { title: string; reader: Reader }[] {
  if (kind === "scene") return [{ title: "Situation", reader: "everyone" }];
  if (kind === "persona") return [{ title: "About", reader: "everyone" }];
  return builtInKind(kind === "character" ? "person" : kind).starts_with.sections;
}

const plain = (title: string) => title.trim().toLocaleLowerCase();
/** “Secret” is meant for “Secrets”. */
export const isSameTitle = (one: string, two: string) =>
  plain(one).replace(/s$/, "") === plain(two).replace(/s$/, "");

const READERS: readonly string[] = ["everyone", "character", "narrator"];

/** “place: Description” means “Description”. */
const withoutKind = (title: string) => {
  const [, kind = "", rest = ""] = /^\s*(\w+)\s*:\s*(\S.*)$/.exec(title) ?? [];
  return NEW_KINDS.some((one) => one === kind.toLowerCase()) ? rest : title;
};

/** A title often comes with signs around it, or with who reads the section. */
export function titleIn(written: string): { title: string; reader?: string } {
  const bare = withoutKind(written.replace(/[*_#]/g, "")).trim().replace(/\s*:$/, "");
  const [, name = "", more = ""] = /^(.*?)\s*(?:\(([^()]*)\))?$/.exec(bare) ?? [];
  const reader = plain(more);
  if (READERS.includes(reader)) return { title: name || more, reader };
  // As in “Secrets (Odile)”. Any other title keeps what it has.
  const isUsual = NEW_KINDS.some((kind) => usualSections(kind).some((one) => isSameTitle(one.title, name)));
  return { title: isUsual || !more ? name : `${name} (${more})`.trim() };
}

/** Nothing but words that stand for a text. In doubt it is a text: “Awaiting
 * trial.” and “What she hides is a letter.” would vanish without a word. */
const PLACEHOLDERS = [
  /^\[[^\]]*\]\.?$/,
  /^\W*(to be (filled|added|decided|determined|written)[^.]*|tbd|tba|n\/a|not (yet )?known( yet)?)\W*$/i,
  /^\W*awaiting (\S+ ){0,3}(details|information|info|input)\W*$/i,
  /^\W*details (about|of|on) (\S+ ){0,3}(appearance|looks|personality|profile|background|voice|speech|secrets?)(, (focusing on|including|such as) [^.]*)?\W*$/i,
  /^\W*the text of (this|the) (section|rule|part|entry|description)\W*$/i,
  /^\W*(what|anything) \S+( \S+)? (hides|keeps (hidden|secret)|looks like)( from (others|everyone))?\W*$/i,
];
const isPlaceholder = (text: string) => PLACEHOLDERS.some((one) => one.test(text));

/** A name for now, as in “New Character”. */
const isStandIn = (name: string) => /^\W*(new|unnamed) (character|persona|person|place|scene)\W*$/i.test(name);
/** “Age: 52” under Age, or “Background (character): Born at sea.” The label is not part of the text. */
const withoutLabel = (label: string, written: string) => {
  // Or as a heading over it, the way in which an AI reads a page.
  const [head = "", ...below] = written.split("\n");
  const text = below.length && /^\s*#/.test(head) && isSameTitle(titleIn(head).title, label) ? below.join("\n").trim() : written;
  const [first = "", ...more] = text.split(":");
  return more.length && isSameTitle(first.replace(/[*_#]|\s*\((everyone|character|narrator)\)\s*$/g, ""), label) ? more.join(":").replace(/^[*_]+/, "").trim() : text;
};
/** Lines that show how somebody talks have a place of their own. */
const EXAMPLES = /^(example|sample)s?( (lines?|dialogues?|dialogs?|exchanges?))?$/;
const PART = /^\W*(?:profile|about|appearance|personality|background|way of talking|secrets?|situation|description|what happens|members|rules?|plot)\W*$/i;
const NAMED = /^\W*name\W*:[\s*_]*(.+?)[*_]*\s*(?:\n|$)/i;

/** From the widest to the narrowest. Without one it is for the narrator, or in
 * a character for the character too. */
const WIDTHS = ["everyone", "character", undefined, "narrator"];
const widthOf = (reader: string | undefined) => WIDTHS.indexOf(WIDTHS.includes(reader) ? reader : undefined);
/** The narrower reader, if a text for `wanted` went where `given` may read it. */
export const meantFor = (wanted: string | undefined, given: Reader | undefined): Reader | undefined =>
  given && given !== "nobody" && READERS.includes(wanted ?? "") && widthOf(wanted) > widthOf(given)
    ? (wanted as Reader)
    : undefined;
export const narrower = (one: string | undefined, two: string | undefined) =>
  WIDTHS[Math.max(widthOf(one), widthOf(two))];

/** For a joined text of which a part was not for everyone. Without any reader it would get
 * the usual one of its title, which can be everyone. No reader is called this. */
const unsureOf = (...parts: readonly (string | undefined)[]): string | undefined =>
  parts.some((one) => one !== undefined && one !== "everyone") ? "unsure" : undefined;

/** An age and nothing else. “Under 18” is no age. */
const AGE = /^[\s*_"]*(\d{1,6})(\s*|-)(years?([\s-]old| of age)?|y\/?o|jahre?( alt)?|años|ans|anni|anos)?[\s*_".]*$/i;

/** Whether every AI in the story may know what a section holds. A name, line,
 * age or opening is told to all, so it is never taken from any other. */
export const isForAll = ({ title, reader }: { title: string; reader?: string | undefined }): boolean =>
  (reader === undefined || reader === "everyone") && !isSecret(title);

/** Only a number can be kept. Anything else stays for the person to see. */
const ageIn = (written: string): string => {
  const age = withoutLabel("age", written);
  return AGE.exec(age)?.[1] ?? age;
};

/**
 * The same draft in better order: one section for each title, no placeholders,
 * a secret never for everyone, and what belongs in a field of its own there.
 */
export function tidy(wanted: Wanted): Wanted {
  const { sections, ...given } = wanted;
  // Some give the title of the part that they write as the name.
  const rest = given.name && PART.test(given.name) && sections.some(({ title }) => isSameTitle(titleIn(title).title, given.name!)) ? { ...given, name: undefined } : given;
  const text = (one: string | undefined) => (one && !isPlaceholder(one.trim()) ? one : undefined);
  const fields = { name: text(rest.name), line: text(rest.line), age: text(rest.age) };
  let examples = text(rest.examples);
  let { opening } = rest;
  const kept: Titled[] = [];
  for (const one of sections) {
    const { title, reader = one.reader } = titleIn(one.title);
    const field = plain(title) === "in one line" ? "line" : plain(title);
    let words = withoutLabel(title, one.text);
    const isOpen = isForAll({ title, reader });
    const called = isOpen && NAMED.exec(words);
    if (called && fields.name && (isStandIn(fields.name) || isSameTitle(fields.name, called[1]!))) {
      fields.name = called[1]!;
      words = words.slice(called[0].length).trim();
    }
    const [first = "", ...others] = words.split("\n");
    const age = withoutLabel("age", first);
    if (isOpen && field !== "age" && age !== first && AGE.test(age) && (fields.age === undefined || ageIn(fields.age) === ageIn(age))) {
      fields.age = age;
      words = others.join("\n").trim();
    }
    // Small models put the title there again.
    if (!words.trim() || isPlaceholder(words.trim()) || isSameTitle(words.replace(/[\p{P}\p{S}]+/gu, " "), title)) continue;
    if (field === "kind" && !/\s/.test(words.trim())) continue;
    if (EXAMPLES.test(field)) {
      examples ??= words;
      continue;
    }
    // Written there as well, or in place of its own field. As a section it would be read all along.
    if (isOpen && field === "opening" && (!opening?.text.trim() || opening.text.trim() === words.trim())) {
      opening = { title: opening?.title ?? "", text: words };
      continue;
    }
    if (isOpen && (field === "name" || field === "line" || field === "age")) {
      const now = (fields[field] ??= words);
      if (now === words || (field === "age" && ageIn(now) === ageIn(words))) continue;
    }
    const at = kept.findIndex((other) => isSameTitle(other.title, title));
    const before = kept[at];
    // Without a reader it gets the narrowest that fits.
    const own = reader === "everyone" && isSecret(title) ? undefined : reader;
    const joined = before ? narrower(before.reader, own) ?? unsureOf(before.reader, own) : own;
    const now = {
      title: before?.title ?? title,
      text: before ? `${before.text.trim()}\n\n${words.trim()}` : words,
      ...(joined === undefined ? {} : { reader: joined }),
    };
    if (before) kept[at] = now;
    else kept.push(now);
  }
  // Small models take an age for a trait.
  const isAge = ({ name, text, off }: NonNullable<Wanted["traits"]>[number]) => !off && !text && AGE.test(name);
  const traits = rest.traits?.filter((one) => !isAge(one));
  fields.age ??= rest.traits?.find(isAge)?.name;
  if (fields.line) fields.line = withoutLabel("line", fields.line);
  // Copied from the form that it fills in.
  const { name } = fields;
  if (name) examples = examples?.replace(/^Their name(?=:)/gm, () => name);
  if (fields.age) fields.age = ageIn(fields.age);
  return { ...rest, ...fields, ...(traits ? { traits } : {}), ...(examples === undefined ? {} : { examples }), ...(opening ? { opening } : {}), sections: kept };
}

/** Beginnings of the longer words, so that “letters” is the same as “letter”. */
const wordsOf = (text: string) =>
  new Set((text.toLocaleLowerCase().match(/[\p{L}\p{M}]{4,}/gu) ?? []).map((word) => word.slice(0, 5)));

/**
 * The secret section whose words also stand in the line, which every AI in the
 * story reads. Only a hint, because it compares words and not what they mean.
 * An answer `toAi` leaves out what the person wrote, or lines could be tried
 * until they show its words.
 */
export function givenAway(draft: Draft, toAi = false): string | undefined {
  const { start } = draft;
  const fields = toAi ? draft.fields.map((one) => (one.own ? { ...one, text: one.before } : one)) : draft.fields;
  const title = fields.find(({ what, state }) => what === "name" && state !== "gone")?.text || start.name;
  const line = fields.find(({ what, state }) => what === "line" && state !== "gone");
  if (!line) return undefined;
  const drafted = fields.filter(({ what, state }) => what === "section" && state !== "gone");
  const others = "sections" in start ? start.sections.map((one) => ({ ...one, text: wholeText(one) })) : [];
  const sections = [
    ...drafted,
    ...others.filter(({ id }) => !drafted.some(({ target }) => target === id)),
  ];
  return givenAwayBy(line.text, title, sections);
}

/** The same for a line that is no draft of Keeper's. */
export function givenAwayBy(line: string, name: string, sections: readonly { title: string; text: string; reader?: Reader | undefined }[]): string | undefined {
  const open = sections.flatMap(({ reader, text }) => (reader === "everyone" ? [text] : []));
  const known = wordsOf([name, ...open].join("\n"));
  const told = [...wordsOf(line)].filter((word) => !known.has(word));
  return sections.find(({ title, text, reader }) => {
    if (reader === "everyone" || reader === "nobody" || !isSecret(title)) return false;
    const hidden = wordsOf(text);
    return told.filter((word) => hidden.has(word)).length >= 2;
  })?.title;
}

/** Sections that say “you” of whoever plays. An AI that reads its own page takes that for itself.
 * What somebody says aloud may have it. */
export const sayYou = ({ fields, kind }: Pick<Draft, "fields" | "kind">): Field[] =>
  kind === "character"
    ? fields.filter(
        ({ what, state, text }) =>
          what === "section" && state !== "gone" && /(?<![\p{L}{])(?:you|your|yours|yourself)(?![\p{L}}])/iu.test(text.replace(/“[^”]*”|"[^"]*"/g, "").replace(/(?<!\p{L})(?:you|one) (?:can|could|will|would|always) (?:always )?(?:tell|know|see|notice|spot|hear)(?!\p{L})/giu, "")),
      )
    : [];

/** What somebody does in secret, in the languages of `isSecret`. */
const SECRETLY =
  /(?<!\p{L})(secretly|in secret|heimlich|insgeheim|en secreto|secretamente|en secret|secrètement|in segreto|segretamente|em segredo|potajemnie)(?!\p{L})/iu;

export const tellsSecretly = (text: string): boolean => SECRETLY.test(text);

/** The parts for every AI in the story that say what somebody does in secret. */
export const tellSecrets = ({ fields }: Draft): Field[] =>
  fields.filter(
    ({ what, reader, state, text }) =>
      state !== "gone" && (what === "line" || ((what === "section" || what === "trait") && reader === "everyone")) && tellsSecretly(text),
  );

/** Whether a new text leaves out most of what stood there. */
export function losesMost(before: string, text: string): boolean {
  const old = [...wordsOf(before)];
  const now = wordsOf(text);
  return old.length > 2 && old.filter((word) => now.has(word)).length < old.length / 2;
}

/** A long text that loses most of what stands there, or a memory that no longer counts. */
export function shrinks({ what, before, text, kept }: Pick<Field, "what" | "before" | "text" | "kept">): boolean {
  return kept?.does === "forget" || (["section", "opening", "examples", "memory"].includes(what) && losesMost(before, text));
}

const LITTLE = new Set(
  "the and for with was her his him she they them their you your but not are who has had from into that this than then when what which while where will would about after again also always been before being both each even every have here just like more most much never only other over some such there these those through too very were".split(" "),
);
const stemOf = (word: string) => word.slice(0, 5).replace(/s$/, "");
/** Its words as they are written, by what they begin with. */
const spelled = (text: string): Map<string, string> =>
  new Map((text.toLocaleLowerCase().match(/[\p{L}\p{M}]{3,}/gu) ?? []).flatMap((word) => (LITTLE.has(word) ? [] : [[stemOf(word), word]])));

const [THE_NAME, THE_LINE] = ["the name", "the line"];
export interface Left {
  word: string;
  /** Titles of the parts that still have it. */
  parts: string[];
  /** Whether each of them is locked. */
  locked: boolean;
  /** The parts that lost it. */
  from: Field[];
}

/**
 * Words that a change takes out of one part while they stand in another, such as the
 * old species of somebody. Only a hint, because it compares words and not what they mean.
 */
export function leftOver(draft: Draft, toAi = false): Left[] {
  const { start } = draft;
  const fields = draft.fields.filter(({ state, kept, voicing }) => state !== "gone" && !kept && !voicing);
  // The person's own words for a part are not told to an AI.
  const textOf = (one: Field) => (one.off ? "" : toAi && one.own ? one.before : one.text);
  const isLocked = (id?: string) => "sections" in start && start.sections.some((one) => one.id === id && one.locked);
  const drafted = (what: Field["what"], target?: string) =>
    fields.some((one) => one.what === what && one.target === target);
  const as = (field: Field | undefined, title: string, text: string, locked = false) => ({
    field,
    title,
    locked,
    words: spelled(text),
  });
  const parts = [
    ...(drafted("name") ? [] : [as(undefined, THE_NAME, start.name)]),
    ...(drafted("line") || draft.collection === "chat" ? [] : [as(undefined, THE_LINE, start.summary)]),
    ...("sections" in start ? start.sections : []).flatMap(({ id, title, text, traits: all, reader, locked }) => {
      const traits = all?.filter((one) => !fields.some(({ what, title }) => what === "trait" && isNamed(one, title)));
      return reader === "nobody"
        ? []
        : drafted("section", id)
          // A draft changes only the text of a section.
          ? traits?.length ? [as(undefined, `the traits in “${title}”`, traitLines(traits), locked)] : []
          : [as(undefined, `“${title}”`, wholeText({ text, traits }), locked)];
    }),
    ...(drafted("examples") ? [] : [as(undefined, "the example lines", pieceOf(start)?.voice?.examples ?? "")]),
    // An AI is not shown these, so it could not write them again.
    ...(toAi ? [] : openingsOf(start)).flatMap(({ id, title, text }) =>
      drafted("opening", id) ? [] : [as(undefined, title ? `the opening “${title}”` : "an opening", text)],
    ),
    ...fields.map((one) => {
      const title = one.what === "name" ? THE_NAME : one.what === "line" ? THE_LINE : one.what === "examples" ? "the example lines" : one.what === "trait" ? `the trait “${one.title}”` : `“${one.title}”`;
      return as(one, title, textOf(one), isLocked(one.target));
    }),
  ];
  const all = new Map<string, Left>();
  for (const field of fields) {
    // What somebody puts on or does is no fact that their page would have to follow, and an AI
    // that hears of it writes the page anew.
    if (toAi && isBeside(field.what)) continue;
    const now = spelled(textOf(field));
    for (const [stem, word] of spelled(field.before)) {
      if (now.has(stem)) continue;
      const known = all.get(stem);
      if (known) {
        known.from.push(field);
        continue;
      }
      const those = parts.filter(
        (one) =>
          one.field !== field &&
          one.words.has(stem) &&
          // Not what was moved there just now.
          (!one.field || one.field.state === "kept" || spelled(one.field.before).has(stem)),
      );
      if (those.length) all.set(stem, { word, parts: those.map(({ title }) => title), locked: those.every(({ locked }) => locked), from: [field] });
    }
  }
  return [...all.values()];
}

/** Of those the ones that the person should hear of: what they spoke of themselves, and
 * what sums somebody up. Every rewritten text loses some words that say nothing. */
export function worthSaying(draft: Draft, asked: string): Left[] {
  const said = spelled(asked);
  return leftOver(draft).filter(
    ({ word, parts, from }) =>
      said.has(stemOf(word)) ||
      parts.some((one) => one === THE_NAME || one === THE_LINE) ||
      from.some(({ what, before, text }) => what === "line" && !losesMost(before, text)),
  );
}
