/**
 * Mends what small models often get wrong in a draft. Nothing here decides what
 * may be read or saved: that is up to `Desk` and the person.
 */
import { builtInKind } from "../../engine";
import type { Reader } from "../../protocol/Reader";
import type { Field } from "./apply";
import { type Draft, NEW_KINDS, type NewKind, type Wanted } from "./drafts.svelte";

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

/** In the languages that people here are likely to write in. Whatever is missed
 * still says on the card who reads it. */
export const isSecret = (title: string) =>
  /\b(secrets?|secretos?|segret[io]|segredos?|sekret\w*|geheim\w*|verborgen\w*|hidden|hid(e|es|ing))\b/i.test(title);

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

/** “[Describe his looks here.]” and “Awaiting details.” are no text. */
const isPlaceholder = (text: string) =>
  /^\[[^\]]*\]\.?$/.test(text) ||
  /^\W*(awaiting|details (about|of|on))\b[^.,;:]*\W*$/i.test(text) ||
  /^\W*the text of (this|the) \w+\W*$/i.test(text) ||
  // “What Jonna hides from others.”, but not “What she hides is a letter.”
  /^\W*what (?!.*\b(is|are|was|were)\b)\S+( \S+)? (hides|keeps|looks like)\b[^.,;:]*\W*$/i.test(text) ||
  /^\W*(to be (filled|added|decided|determined|written)[^.]*|tbd|tba|n\/a|not (yet )?known( yet)?)\W*$/i.test(text);

/** A name for now, as in “New Character”. */
const isStandIn = (name: string) => /^\W*(new|unnamed) (character|persona|person|place|scene)\W*$/i.test(name);
/** “Age: 52” under Age. The label is not part of the text. */
const withoutLabel = (label: string, text: string) => {
  const [first = "", ...more] = text.split(":");
  return more.length && isSameTitle(first.replace(/[*_#]/g, ""), label) ? more.join(":").replace(/^[*_]+/, "").trim() : text;
};
const NAMED = /^\W*name\W*:[\s*_]*(.+?)[*_]*\s*(?:\n|$)/i;

/**
 * The same draft in better order: one section for each title, no placeholders,
 * a secret never for everyone, and what belongs in a field of its own there.
 */
export function tidy(wanted: Wanted): Wanted {
  const { sections, ...rest } = wanted;
  const text = (one: string | undefined) => (one && !isPlaceholder(one.trim()) ? one : undefined);
  const fields = { name: text(rest.name), line: text(rest.line), age: text(rest.age) };
  const kept: Titled[] = [];
  for (const one of sections) {
    const { title, reader = one.reader } = titleIn(one.title);
    const field = plain(title);
    let words = withoutLabel(title, one.text);
    const called = NAMED.exec(words);
    if (called && fields.name && (isStandIn(fields.name) || isSameTitle(fields.name, called[1]!))) {
      fields.name = called[1]!;
      words = words.slice(called[0].length).trim();
    }
    if (!words.trim() || isPlaceholder(words.trim())) continue;
    if (field === "name" || field === "line" || field === "age") {
      fields[field] ??= words;
      continue;
    }
    const at = kept.findIndex((other) => isSameTitle(other.title, title));
    const before = kept[at];
    if (before) kept[at] = { ...before, text: `${before.text.trim()}\n\n${words.trim()}` };
    else {
      // Without a reader it gets the narrowest that fits.
      const isOpen = reader === undefined || (reader === "everyone" && isSecret(title));
      kept.push({ title, text: words, ...(isOpen ? {} : { reader }) });
    }
  }
  if (fields.line) fields.line = withoutLabel("line", fields.line);
  // Only a number can be kept: “Age: 52” or “52 years old”.
  const numbers = fields.age?.match(/\d+/g);
  if (numbers?.length === 1) fields.age = numbers[0];
  return { ...rest, ...fields, sections: kept };
}

/** Beginnings of the longer words, so that “letters” is the same as “letter”. */
const wordsOf = (text: string) =>
  new Set((text.toLocaleLowerCase().match(/[\p{L}\p{M}]{4,}/gu) ?? []).map((word) => word.slice(0, 5)));

/**
 * The secret section whose words also stand in the line, which every AI in the
 * story reads. Only a hint, because it compares words and not what they mean.
 */
export function givenAway({ fields, start, title }: Draft): string | undefined {
  const line = fields.find(({ what, state }) => what === "line" && state !== "gone");
  if (!line) return undefined;
  const drafted = fields.filter(({ what, state }) => what === "section" && state !== "gone");
  const others = "sections" in start ? start.sections : [];
  const sections = [
    ...drafted,
    ...others.filter(({ id }) => !drafted.some(({ target }) => target === id)),
  ];
  const open = sections.flatMap(({ reader, text }) => (reader === "everyone" ? [text] : []));
  const known = wordsOf([title, ...open].join("\n"));
  const told = [...wordsOf(line.text)].filter((word) => !known.has(word));
  return sections.find(({ title, text, reader }) => {
    if (reader === "everyone" || reader === "nobody" || !isSecret(title)) return false;
    const hidden = wordsOf(text);
    return told.filter((word) => hidden.has(word)).length >= 2;
  })?.title;
}

/** What somebody does in secret, in the languages of `isSecret`. */
const SECRETLY =
  /(?<!\p{L})(secretly|in secret|heimlich|insgeheim|en secreto|secretamente|en secret|secrètement|in segreto|segretamente|em segredo|potajemnie)(?!\p{L})/iu;

/** The parts for every AI in the story that say what somebody does in secret. */
export const tellSecrets = ({ fields }: Draft): Field[] =>
  fields.filter(
    ({ what, reader, state, text }) =>
      state !== "gone" && (what === "line" || (what === "section" && reader === "everyone")) && SECRETLY.test(text),
  );

/** Whether a new text leaves out most of what stood there. */
export function losesMost(before: string, text: string): boolean {
  const old = [...wordsOf(before)];
  const now = wordsOf(text);
  return old.length > 2 && old.filter((word) => now.has(word)).length < old.length / 2;
}
