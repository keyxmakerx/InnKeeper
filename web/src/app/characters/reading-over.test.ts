import { flushSync, mount, unmount } from "svelte";
import { expect, test, vi } from "vitest";
import type { Book } from "../../protocol/Book";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { Triggers } from "../../protocol/Triggers";
import type { Data } from "../data";
import type { Marked } from "./drafted";

vi.mock("../../engine", () => ({ showsEverything: () => true }));
vi.mock("../../engine/saved", () => ({}));
const { default: Drafted } = await import("./Drafted.svelte");

let words: string[];
/** Another word for every text, so that each one can be looked for. */
const next = () => words[words.push(`word${words.length}.`) - 1]!;

const stamp = () => ({ time: next(), place: next() });
/** The one without a text still has a title. */
const sections = () =>
  [next(), ""].map((text, at) => ({
    id: `section ${at}`, title: next(), text, reader: "nobody" as const, locked: false, place: null,
    shows: null, traits: [{ name: next(), text: next() }],
  }));
const triggers = (): Triggers => ({
  any: [next()], also: [next()], also_rule: "any", exact_case: false, whole_words: true, patterns: false,
  look_back: null,
});

const piece = (): Piece => ({
  id: "piece", kind: { built_in: "person" }, name: next(), summary: next(), picture: null, accent: null,
  tags: [next()], creator: next(), age: null, sections: sections(), importance: "standard",
  usage: {
    enabled: true, always: false, words: triggers(), when_it_fits: false, when_linked: true, chance: 100, order: 0,
  },
  place: "auto", links: [], spoiler: false,
  voice: {
    called: next(),
    openings: [next(), ""].map((text, at) => ({ id: `opening ${at}`, title: next(), text, group: false, stamp: stamp() })),
    examples: next(), talkativeness: 50, wordiness: "usual", playable: false, books: [],
    ledger: {
      lines: [
        { line: "doing", now: next(), secret: false },
        { line: { piece: next() }, now: next(), secret: true },
        { line: { other: next() }, now: { now: 7, most: 9 }, secret: false },
      ],
      outfits: [{ id: "outfit", name: next(), pieces: [{ name: next(), state: next() }] }],
    },
  },
  limits: [], wishes: [], drafted_from_private: true, drafted_from_outside: true, for_story: true,
  plan: {
    starts: [{ words: triggers() }, { reached: { point: next(), watched: true } }],
    lasts: null,
    outcomes: [{ id: "outcome", point: next(), watched: true, fact: next(), unnoticed: false }],
    again: "never",
  },
  kept: {},
});

const book = (): Book => ({
  id: "book", name: next(), summary: next(), picture: null, tags: [next()], creator: next(), look_back: null,
  drafted_from_private: true, drafted_from_outside: true, for_story: true, kept: {},
});

const voice = { model: null, length: null, settings: {} };
const story = (): Partial<SavedRoleplay> => ({
  id: "story", name: next(), summary: next(), sections: sections(),
  openings: [next(), ""].map((text, at) => ({
    id: `way ${at}`, title: next(), text, speaker: null, stage: [], stamp: stamp(),
  })),
  groups: [{ id: "group", name: next(), voice }],
  narrator: { style: "none", instructions: next() },
  nudges: [next()],
  instructions: next(),
  closing: next(),
  note: { text: next(), below: 4 },
  drafted_from_private: true, drafted_from_outside: true,
});

const scene = (): Partial<Scene> => ({
  id: "scene", name: next(), summary: next(), tags: [next()], creator: next(), sections: sections(),
  openings: [next(), ""].map((text, at) => ({
    id: `way ${at}`, title: next(), text, speaker: null, stage: [], stamp: stamp(),
  })),
  groups: [{ id: "group", name: next() }],
  narrator: { style: "none", instructions: next() },
  page: {
    accent: "gray",
    blocks: [
      { heading: { text: next(), accent: null } },
      "divider",
      { text: { text: next(), accent: null } },
      { picture: { picture: "picture", description: next() } },
    ],
  },
  note: { text: next(), below: 4 },
  drafted_from_private: true, drafted_from_outside: true,
});

test.each([
  ["character", piece],
  ["lorebook", book],
  ["chat", story],
  ["scene", scene],
] as const)("every text of a %s shows before its mark can go", (collection, make) => {
  words = [];
  const one = { collection, parent: null, content: make() } as Marked;
  const screen = mount(Drafted, { target: document.body, props: { data: {} as Data, unread: [one] } });
  flushSync();
  const shown = document.body.textContent;
  expect(words.filter((word) => !shown.includes(word))).toEqual([]);
  void unmount(screen);
});
