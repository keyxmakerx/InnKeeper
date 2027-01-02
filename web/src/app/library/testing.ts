import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
import type { PublicMap } from "../../protocol/PublicMap";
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

/** Made anew each time, because tests change what they get. */
const words = () => ({
  any: ["tide"],
  also: ["moon"],
  also_rule: "any" as const,
  exact_case: false,
  whole_words: true,
  patterns: false,
  look_back: 4,
});

export const piece = (number: number, name: string): PublicPiece => ({
  number,
  kind: { built_in: "person" },
  name,
  summary: `${name} in a line`,
  picture: null,
  accent: "teal",
  tags: ["cosy"],
  age: 40,
  nicknames: [`${name} the Second`],
  sections: [
    { title: "Looks", text: `${name} wears a green coat`, reader: "everyone", place: null, shows: "hint" },
    { title: "Secret", text: `${name} hid the lamp`, reader: "narrator", place: "end", shows: null, traits: [{ name: "Guilty", text: "Looks away from lamps" }] },
  ],
  importance: "standard",
  usage: {
    enabled: true,
    always: false,
    words: words(),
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

/** Two maps with something in every field. The second lies in a place of the first. */
export const fullMap = (): PublicStory => {
  const map = (inside: number | null, name: string, place: number): PublicMap => ({
    name,
    inside,
    distance: "far",
    look: "drawn",
    theme: {
      from: "desert",
      name: "Bone white",
      colours: [{ part: "ground", word: "#ddccbb" }],
      forms: [{ part: "dwelling", word: "dome" }],
    },
    floors: [{ name: "Street" }],
    stairs: [{ kind: "ladder", at: [3, 4], floors: [0], belongs: place }],
    spots: [{ place, at: [5, 6], floor: 0 }],
    within: [{ place, inside: place }],
    ways: [{ from: place, to: place, bends: [[7, 8]] }],
    shapes: [
      {
        ground: "water",
        points: [[1, 2]],
        mask: { grid: 8, left: 0, top: 0, wide: 1, high: 1, cells: "A" },
        line: true,
        width: 9,
        height: 1,
        name: "Salt river",
        form: "wavy",
        colour: "murky",
        theme: "space",
        floor: 0,
        belongs: place,
      },
    ],
    things: [
      { thing: { own: 0 }, form: "bent", colour: "rust", at: [1, 1], size: 50, tall: 60, turn: 70, floor: 0, belongs: place },
    ],
    sown: [
      { mix: [{ thing: { app: "rock" }, form: "flinty", colour: "pale", many: true }], laid: [[1, 2, 0, 90, 10]], floor: 0, belongs: place },
    ],
  });
  return {
    body: {
      map: {
        name: "Saltmarsh",
        summary: "Where the river ends",
        picture: 0,
        tags: ["coast"],
        places: [{ named: "Old mill" }, { piece: 4 }],
        maps: [map(null, "The marsh", 0), map(1, "The cellar", 1)],
        own: [
          { name: "Leaning lamp", made: { drawn: { outline: { points: [[1, 2]], colour: "sooty", upright: true, thick: 5 } } } },
          { name: "Old boat", made: { picture: 1 } },
        ],
      },
    },
    kinds: [],
    books: [
      {
        name: "Saltmarsh",
        summary: "",
        picture: null,
        tags: [],
        look_back: null,
        owner: null,
        pieces: [{ ...piece(4, "Hidden cellar"), age: null, spoiler: true }],
      },
    ],
  };
};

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
            ties: [
              { to: null, name: "Tobias", what: "brother", line: "Rows out for her", reader: "everyone" },
              { to: 4, name: "The flood", what: "saw it come", line: "Never told anybody", reader: "everyone" },
            ],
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
              { words: words() },
              { chance: { percent: 30 } },
              { at_time: { day: 3, time: { part: "evening" } } },
              { at_time: { day: null, time: { clock: { hour: 21, minute: 5 } } } },
              { sometime: { since: 0, from: 25, until: 80 } },
              { after_event: { event: 4, outcome: 5 } },
              { reached: { point: "The door is open", watched: true } },
            ],
            lasts: 6,
            outcomes: [
              { id: 5, point: "The house stands", watched: false, fact: "It held", unnoticed: false },
            ],
            again: { after_pause: { messages: 9 } },
            reveals: { piece: 1, section: 0 },
          },
        },
      ],
    },
  ],
});
