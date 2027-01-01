import type { Piece } from "../../protocol/Piece";

/** Whom the user plays: a person like any other, in a record of the kind `persona`. */
export function newPersona(name: string, about: string): Piece {
  const text = about.trim();
  return {
    id: crypto.randomUUID(),
    kind: { built_in: "person" },
    name: name.trim(),
    summary: "",
    picture: null,
    accent: null,
    tags: [],
    creator: "",
    age: null,
    // Everyone in the story can see who stands in front of them.
    sections: text
      ? [
          {
            id: crypto.randomUUID(),
            title: "About",
            text,
            reader: "everyone",
            locked: false,
            place: null,
            shows: null,
          },
        ]
      : [],
    importance: "standard",
    usage: {
      enabled: true,
      always: false,
      words: {
        any: [],
        also: [],
        also_rule: "any",
        exact_case: false,
        whole_words: true,
        patterns: false,
        look_back: null,
      },
      when_it_fits: false,
      when_linked: false,
      chance: 100,
      order: 100,
    },
    place: "auto",
    links: [],
    spoiler: false,
    voice: null,
    plan: null,
    kept: {},
    limits: [],
    wishes: [],
    drafted_from_private: false,
    drafted_from_outside: false,
    for_story: false,
    made: Date.now(),
  };
}

const LONGEST = 140;

/** One line about a persona, for a list. */
export function personaLine(persona: Piece): string {
  const about = persona.summary || persona.sections.find((s) => s.text.trim())?.text || "";
  return shortened(about, LONGEST) || "No description";
}

/** The beginning of a text, as one line of at most this many characters. */
export function shortened(text: string, most: number): string {
  const line = text.trim().replace(/\s+/g, " ");
  const letters = [...line];
  return letters.length > most ? `${letters.slice(0, most).join("").trimEnd()}…` : line;
}
