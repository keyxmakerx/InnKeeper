import { newPiece } from "../../../engine";
import type { Piece } from "../../../protocol/Piece";
import type { Reader } from "../../../protocol/Reader";
import type { Trait } from "../../../protocol/Trait";

/** Somebody who is being made, before anything is saved. An AI may have written it. */
export interface Draft {
  name: string;
  /** What everybody may be told, in one line. */
  line: string;
  /** In years, if it is stated. */
  age: number | null;
  sections: { title: string; text: string; reader: Reader }[];
  traits: Trait[];
  /** Lines that show how they talk. */
  examples: string;
  /** What they say first. */
  opening: string;
}

/** For whoever writes it all: what is seen, and what they keep to themselves. */
export const emptyDraft = (): Draft => ({
  name: "",
  line: "",
  age: null,
  sections: [
    { title: "Appearance", text: "", reader: "everyone" },
    { title: "Secrets", text: "", reader: "character" },
  ],
  traits: [],
  examples: "",
  opening: "",
});

/** There is one of each in a draft, whatever the AI left out. */
export function filledUp(draft: Draft): Draft {
  const missing = emptyDraft().sections.filter(
    ({ reader }) => !draft.sections.some((one) => one.reader === reader),
  );
  return { ...draft, sections: [...draft.sections, ...missing] };
}

/** The character that is saved. */
export function pieceOf(draft: Draft): Piece {
  const piece: Piece = { ...newPiece({ built_in: "person" }, []), made: Date.now() };
  const { name, line, age, traits, examples, opening } = draft;
  const sections = draft.sections
    .filter(({ text }) => text.trim())
    .map(({ title, text, reader }) => ({
      id: crypto.randomUUID(),
      title: title.trim(),
      text: text.trim(),
      reader,
      locked: false,
      place: null,
      shows: null,
    }));
  if (traits.length) {
    // What somebody is like, everybody notices. Whoever plays them reads it too.
    const like = sections.find((one) => /personality/i.test(one.title));
    if (like) Object.assign(like, { traits });
    else {
      const id = crypto.randomUUID();
      const own = { id, title: "Personality", text: "", reader: "character" as const, locked: false, place: null, shows: null };
      sections.push(Object.assign(own, { traits }));
    }
  }
  return {
    ...piece,
    name: name.trim() || "New person",
    summary: line.trim(),
    age,
    sections: sections.length ? sections : piece.sections,
    voice: {
      ...piece.voice!,
      examples: examples.trim(),
      openings: opening.trim()
        ? [{ id: crypto.randomUUID(), title: "", text: opening.trim(), group: false, stamp: null }]
        : [],
    },
  };
}

/** Somebody with nothing but the first sentence. Their line is told to everyone, so one
 * that may hold a secret goes where only they and the narrator read it. */
export function startedWith(piece: Piece, sentence: string, mayBeSecret: boolean): Piece {
  if (!mayBeSecret || !sentence) return { ...piece, summary: sentence };
  const at = piece.sections.findLastIndex(({ reader }) => reader === "character");
  return { ...piece, sections: piece.sections.map((one, index) => (index === at ? { ...one, text: sentence } : one)) };
}
