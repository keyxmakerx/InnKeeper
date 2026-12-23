import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
import type { PublicPiece } from "../../protocol/PublicPiece";
import type { PublicStory } from "../../protocol/PublicStory";

/** Made-up entries and items for the tests. */
export const entry = (id: string, more: Partial<CatalogueEntry> = {}): CatalogueEntry => ({
  id,
  kind: "character",
  name: `Name ${id}`,
  summary: "",
  tags: [],
  level: "sfw",
  themes: [],
  creator: { id: "creator", name: "Ada Fen" },
  revision: 1,
  picture: null,
  ...more,
});

const words = {
  any: ["tide"],
  also: ["moon"],
  also_rule: "any" as const,
  exact_case: false,
  whole_words: true,
  patterns: false,
  look_back: 4,
};

export const piece = (number: number, name: string): PublicPiece => ({
  number,
  kind: { built_in: "person" },
  name,
  summary: `${name} in a line`,
  picture: null,
  accent: "teal",
  tags: ["cosy"],
  age: 40,
  sections: [
    { title: "Looks", text: `${name} wears a green coat`, reader: "everyone", place: null, shows: "hint" },
    { title: "Secret", text: `${name} hid the lamp`, reader: "narrator", place: "end", shows: null },
  ],
  importance: "standard",
  usage: {
    enabled: true,
    always: false,
    words,
    when_it_fits: false,
    when_linked: true,
    chance: 100,
    order: 7,
  },
  place: "auto",
  links: [],
  spoiler: false,
  voice: null,
  plan: null,
});

/** Has something in every field. */
export const full = (): PublicStory => ({
  body: {
    scene: {
      name: "The Lamp House",
      summary: "A house on a cliff",
      picture: 0,
      tags: ["sea"],
      sections: [{ title: "Tonight", text: "The lamp is out", reader: "character", place: null, shows: null }],
      cast: [
        {
          piece: {
            ...piece(1, "Wren"),
            picture: 1,
            links: [4],
            voice: {
              called: "Little Wren",
              openings: [
                {
                  title: "At the door",
                  text: "Come in!",
                  group: false,
                  stamp: { time: "Dusk", place: "The porch" },
                },
              ],
              examples: "Mind the step.",
              talkativeness: 60,
              wordiness: "usual",
              playable: true,
            },
          },
          importance: "critical",
          group: 9,
        },
      ],
      groups: [{ number: 9, name: "Keepers" }],
      narrator: { style: { beside_cast: { speaks: "when_needed" } }, instructions: "Keep it calm" },
      turns: { order: "natural", most: 3, repeat: false },
      openings: [
        {
          title: "Storm",
          text: "Rain on the glass",
          speaker: 1,
          stage: [1],
          stamp: { time: "Midnight", place: "The stairs" },
        },
      ],
      page: {
        accent: "blue",
        blocks: [
          { heading: { text: "Welcome", accent: "gold" } },
          { text: { text: "Stay a while", accent: null } },
          { picture: { picture: 2, description: "The cliff" } },
          "divider",
        ],
      },
    },
  },
  kinds: [{ number: 8, name: "Ghost", accent: "gray", icon: "moon", people: false }],
  books: [
    {
      name: "Harbour lore",
      summary: "What the harbour knows",
      picture: 3,
      tags: ["ships"],
      look_back: 5,
      owner: 1,
      pieces: [
        {
          ...piece(4, "The flood"),
          kind: { own: 8 },
          spoiler: true,
          plan: {
            starts: [
              { after_messages: { messages: 12 } },
              { words },
              { chance: { percent: 30 } },
              { after_event: { event: 4, outcome: 5 } },
              { reached: { point: "The door is open", watched: true } },
            ],
            lasts: 6,
            outcomes: [
              { id: 5, point: "The house stands", watched: false, fact: "It held", unnoticed: false },
            ],
            again: { after_pause: { messages: 9 } },
          },
        },
      ],
    },
  ],
});
