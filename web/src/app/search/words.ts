/** Letters that are another one with something added, and signs that are typed in several ways. */
const SAME: Readonly<Record<string, string>> = {
  ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i", ς: "σ",
  "‘": "'", "’": "'", ʼ: "'",
  "“": '"', "”": '"', "„": '"', "‟": '"', "«": '"', "»": '"',
  "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "−": "-",
};
/** Those, marks such as `*` that a page does not show, and what nobody can see. */
const ODD = /[ßæœøłđðþıς‘’ʼ“”„‟«»‐‑‒–—−*_\u00ad\u200b-\u200d\u2060\ufeff]/g;
/** Accents and vowel points. In other scripts such marks are letters. */
const ACCENTS = /[\u0300-\u036f\u0591-\u05c7\u064b-\u0652]+/g;
const ASCII = /^[\0-\x7f]*$/;

/** A text without capitals, accents and marks, so that “jose” finds “*José*”. */
export function fold(text: string): string {
  const plain = ASCII.test(text)
    ? text.toLowerCase().replace(/[*_]+/g, "")
    : text
        .normalize("NFKD")
        .toLowerCase()
        .replace(ACCENTS, "")
        // What is left of a letter's marks belongs to it, as in ぎ.
        .normalize("NFC")
        .replace(ODD, (one) => SAME[one] ?? "");
  return plain.replace(/\s+/g, " ");
}

/**
 * The words to look for, and as one what stands in quotes. Empty while there is
 * too little to look for: one letter would find everything, but one sign of
 * Chinese can be a word.
 */
export function wordsIn(typed: string): string[] {
  const parts = fold(typed)
    .split('"')
    .flatMap((part, at) => (at % 2 ? [part] : part.split(" ")))
    .map((part) => part.replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, ""));
  const words = [...new Set(parts.filter((part) => part !== ""))];
  const all = words.join("");
  return all.length > 1 || !ASCII.test(all) ? words : [];
}

/** Scripts with a space between words. In others a word can begin anywhere. */
const SPACED = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}]/u;

/** Where a word begins in a folded text, or -1. “Art” is not in “heart”. */
function placeOf(word: string, text: string, from = 0): number {
  for (let at = text.indexOf(word, from); at >= 0; at = text.indexOf(word, at + 1)) {
    if (at === 0 || !SPACED.test(text[at - 1]!) || !SPACED.test(word[0]!)) return at;
  }
  return -1;
}

/** Whether every word is in a folded text. */
export const hasAll = (text: string, words: readonly string[]): boolean =>
  words.every((word) => placeOf(word, text) >= 0);
export const hasAny = (text: string, words: readonly string[]): boolean =>
  words.some((word) => placeOf(word, text) >= 0);

export interface Part {
  text: string;
  /** One of the words that were looked for. */
  found: boolean;
}

interface Mark {
  word: string;
  from: number;
  to: number;
}

/** Where the words stand in the text itself, in order and without overlaps. */
function marksIn(text: string, words: readonly string[]): Mark[] {
  let folded = "";
  /** For each sign of the folded text, where its own begins in the text. */
  const starts: number[] = [];
  let at = 0;
  for (const sign of text) {
    const plain = fold(sign);
    if (plain !== " " || !folded.endsWith(" ")) {
      folded += plain;
      for (let n = 0; n < plain.length; n++) starts.push(at);
    }
    at += sign.length;
  }
  const found: Mark[] = [];
  for (const word of words) {
    for (let from = placeOf(word, folded); from >= 0; from = placeOf(word, folded, from + 1)) {
      let end = from + word.length;
      // One sign can stand for two letters, and is marked as a whole.
      while (starts[end] === starts[end - 1] && end < starts.length) end++;
      found.push({ word, from: starts[from]!, to: starts[end] ?? text.length });
    }
  }
  found.sort((a, b) => a.from - b.from || b.to - a.to);
  let last = 0;
  return found.filter((mark) => mark.from >= last && (last = mark.to));
}

const BEFORE = 50;
const SHOWN = 170;
/** How far a cut moves to fall between two words. */
const NEAR = 20;

const isInside = (text: string, at: number) => /[\udc00-\udfff]/.test(text[at] ?? "");
const shownText = (text: string) => text.replace(/\*+/g, "").replace(/\s+/g, " ");

/** The words around what was found, where most of it stands close together. */
export function excerpt(text: string, words: readonly string[]): Part[] {
  const marks = marksIn(text, words);
  let best = marks[0]?.from ?? 0;
  let most = 0;
  for (const [n, { from }] of marks.entries()) {
    const near = new Set<string>();
    for (let next = n; next < marks.length && marks[next]!.to <= from + SHOWN - BEFORE; next++) {
      near.add(marks[next]!.word);
    }
    if (near.size > most) [best, most] = [from, near.size];
  }

  let begin = Math.max(0, best - BEFORE);
  if (begin > 0) {
    const gap = text.slice(begin, Math.min(begin + NEAR, best)).search(/\s/);
    if (gap >= 0) begin += gap + 1;
    else if (isInside(text, begin)) begin++;
  }
  const first = marks.find(({ from }) => from === best);
  let end = Math.max(begin + SHOWN, first?.to ?? 0);
  if (end < text.length) {
    const gap = text.slice(end - NEAR, end).search(/\s\S*$/);
    if (gap >= 0 && end - NEAR + gap >= (first?.to ?? 0)) end += gap - NEAR;
    else if (isInside(text, end)) end--;
  } else end = text.length;

  const parts: Part[] = [];
  const add = (piece: string, found: boolean) => {
    const text = shownText(piece);
    if (text) parts.push({ text, found });
  };
  if (begin > 0) parts.push({ text: "…", found: false });
  let at = begin;
  for (const { from, to } of marks) {
    if (from < begin || to > end) continue;
    add(text.slice(at, from), false);
    add(text.slice(from, to), true);
    at = to;
  }
  add(text.slice(at, end), false);
  if (end < text.length) parts.push({ text: "…", found: false });
  return parts;
}
