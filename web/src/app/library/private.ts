import type { SavedMessage } from "../../protocol/SavedMessage";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { Data } from "../data";
import type { Part } from "./lines";

/** Something in an item that looks like it belongs to the user's private life here. */
export interface Found {
  what: "email" | "persona" | "chat";
  /** The words as they stand in the item. */
  words: string;
  /** Where, such as "Wren: Personality". */
  at: string;
  /** What stands around them. */
  around: [string, string];
  /** The name there can give way to whoever plays. */
  canGive: boolean;
}

/** As many words in a row are no accident. */
const PASSAGE = 8;
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/** `prose` says whether a name in it can give way. In a name, only all of it can. */
type Text = { at: string; text: string; prose: boolean | "name" };

const textsOf = (parts: readonly Part[]): Text[] =>
  parts.flatMap(({ title, lines }) => [
    { at: title, text: title, prose: false },
    ...lines.filter(({ setting }) => !setting).flatMap(({ label, title: own, text, prose = false, tie }) => [
      ...(tie?.name ? [{ at: `the name in ${title}: ${label}`, text: tie.name, prose: tie.isHere ? false : ("name" as const) }] : []),
      ...(tie?.what ? [{ at: `who that is in ${title}: ${label}`, text: tie.what, prose: true }] : []),
      ...(own && !tie ? [{ at: `the title of ${title}: ${label}`, text: own, prose: false }] : []),
      { at: `${title}: ${label}`, text, prose },
    ]),
  ]);

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
const whole = (text: string, flags: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escaped(text)}(?![\\p{L}\\p{N}])`, flags);

/** Up to 60 characters on each side. */
function around(text: string, from: number, length: number): [string, string] {
  const [start, end] = [from - 60, from + length + 60];
  return [
    (start > 0 ? "…" : "") + text.slice(Math.max(0, start), from),
    text.slice(from + length, end) + (end < text.length ? "…" : ""),
  ];
}

function namesIn(texts: readonly Text[], what: Found["what"], names: Iterable<RegExp>): Found[] {
  const found: Found[] = [];
  for (const name of names) {
    for (const { at, text, prose } of texts) {
      // Each spelling once, because only the one that is shown is replaced.
      const spellings = new Set<string>();
      for (const { 0: words, index } of text.matchAll(name)) {
        if (spellings.has(words)) continue;
        spellings.add(words);
        const gives = prose === "name" ? words === text.trim() : prose;
        found.push({ what, words, at, around: around(text, index, words.length), canGive: gives && what === "persona" });
      }
    }
  }
  return found;
}

/** The whole name in any case, and its longer parts as they are written. */
function* namesOf(personas: Iterable<string>): Iterable<RegExp> {
  const parts = new Set<string>();
  const names = new Set([...personas].map((name) => name.trim()).filter((name) => name.length > 1));
  for (const name of names) {
    yield whole(name, "giu");
    for (const [part] of name.matchAll(WORD)) {
      if (part.length > 2 && part !== name && part.toLowerCase() !== part) parts.add(part);
    }
  }
  for (const part of parts) if (!names.has(part)) yield whole(part, "gu");
}

type Word = { word: string; start: number; end: number };
const wordsOf = (text: string): Word[] =>
  [...text.matchAll(WORD)].map((match) => ({
    word: match[0].toLowerCase(),
    start: match.index,
    end: match.index + match[0].length,
  }));

/** Finds what an item and a message both say. */
export class Passages {
  /** Each run of words, with where it first stands in the item. */
  private readonly runs = new Map<string, { text: number; from: number }>();
  private readonly words: Word[][];

  constructor(private readonly texts: readonly Text[]) {
    this.words = texts.map(({ text }) => wordsOf(text));
    this.words.forEach((words, text) => {
      for (let from = 0; from + PASSAGE <= words.length; from++) {
        const run = this.run(words, from);
        if (!this.runs.has(run)) this.runs.set(run, { text, from });
      }
    });
  }

  private run = (words: readonly Word[], from: number) =>
    words.slice(from, from + PASSAGE).map(({ word }) => word).join(" ");

  /** The passages of the item that a message holds, each once and in full. */
  in(message: string): Found[] {
    if (!this.runs.size) return [];
    const words = wordsOf(message);
    const found: Found[] = [];
    for (let at = 0; at + PASSAGE <= words.length; at++) {
      const place = this.runs.get(this.run(words, at));
      if (!place) continue;
      const own = this.words[place.text]!;
      let length = PASSAGE;
      while (words[at + length] && words[at + length]!.word === own[place.from + length]?.word) length++;
      const { text, at: where } = this.texts[place.text]!;
      const from = own[place.from]!.start;
      const quote = text.slice(from, own[place.from + length - 1]!.end);
      found.push({ what: "chat", words: quote, at: where, around: around(text, from, quote.length), canGive: false });
      at += length - 1;
    }
    return found;
  }
}

/** What to look for: who the user plays, and what was said in their chats. */
export interface Mine {
  names: ReadonlySet<string>;
  said: readonly string[];
  /** Some of it could not be opened, so it could not be read. */
  missed: boolean;
}

export async function readMine(data: Pick<Data, "list">): Promise<Mine> {
  const personas = await data.list<Piece>("persona");
  const names = new Set(personas.flatMap((one) => (one.state === "open" ? [one.content.name] : [])));
  let missed = personas.some(({ state }) => state !== "open");
  const said: string[] = [];
  for (const { id, state } of await data.list("chat")) {
    missed ||= state !== "open";
    // A persona may have another name in one story, or be only there by now.
    for (const own of await data.list<OwnPiece>("own", id)) {
      if (own.state !== "open") missed = true;
      else if (own.content.what === "persona" && "piece" in own.content.now) {
        names.add(own.content.now.piece.name);
      }
    }
    for (const item of await data.list<SavedMessage>("message", id)) {
      if (item.state !== "open") {
        missed = true;
        continue;
      }
      const { text, opening, from, name } = item.content;
      // A persona may have had another name when it was written.
      if (typeof from === "object" && "persona" in from) names.add(name);
      // The first message of a chat is the opening that is being published.
      if (!opening) said.push(text);
    }
  }
  return { names, said, missed };
}

/**
 * Looks for the user's email, the names of their personas and passages from
 * their own chats. All of it happens in the browser. `email` is the account's.
 */
export async function findPrivate(mine: Mine, email: string, parts: readonly Part[]): Promise<Found[]> {
  const texts = textsOf(parts);
  const local = email.split("@")[0]!;
  const emails = [whole(email, "giu"), ...(local.length > 4 ? [whole(local, "giu")] : [])];
  const found = [...namesIn(texts, "email", emails), ...namesIn(texts, "persona", namesOf(mine.names))];
  const passages = new Passages(texts);
  for (const [at, text] of mine.said.entries()) {
    found.push(...passages.in(text));
    // Long chats take a while, and the page has to stay alive.
    if (at % 200 === 199) await new Promise((resolve) => setTimeout(resolve));
  }
  const seen = new Set<string>();
  return found.filter((one) => {
    const key = keyOf(one);
    return !seen.has(key) && seen.add(key);
  });
}

export const keyOf = ({ what, words, at }: Found) => `${what}\n${words}\n${at}`;

/** The text with a name gone, as it is written there, and whoever plays in its place. */
export const withPlayer = (text: string, name: string) => text.replace(whole(name, "gu"), "{{user}}");
