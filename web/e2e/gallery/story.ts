import type { PieceLine } from "../../src/ui/PieceList.svelte";
import type { PlanValue } from "../../src/ui/plan";
import type { Reader, SectionValue } from "../../src/ui/readers";
import { accents } from "../../src/ui/theme";
import type { UsageValue } from "../../src/ui/UsageField.svelte";
import type { Way } from "../../src/ui/WaysIn.svelte";
import inn from "./art/inn.webp";
import ivo from "./art/ivo.webp";
import wren from "./art/wren.webp";

/** Made-up things to fill the page of one story. */
export type Thing = PieceLine & {
  part: "people" | "world" | "events" | "rules";
  /** Where it is folded away. Whoever has none is in the scene. */
  group?: string;
  sections: SectionValue[];
  usage: UsageValue;
  links: string[];
  stories: number;
  plan?: PlanValue;
};
export type Story = {
  title: string;
  line: string;
  ways: (Way & { text: string })[];
  things: Thing[];
  narrator: string;
  steps: string;
  settings: Record<string, number | string | string[]>;
};

export const kinds = {
  place: { label: "Place", icon: "place" },
  thing: { label: "Thing", icon: "box" },
  group: { label: "Group", icon: "banner" },
  event: { label: "Event", icon: "bell" },
  rule: { label: "Rule", icon: "rule" },
} as const;

export const models = [
  { id: "lantern", name: "Lantern 12B", about: "On this computer. Quick, and good at small talk." },
  { id: "quill", name: "Quill 70B", about: "Your own key. Strong at long scenes and keeping track." },
  { id: "harbour", name: "Harbour Large", about: "Offered by this server." },
];

const section = (id: string, title: string, text: string, reader: Reader = "everyone"): SectionValue => ({
  id,
  title,
  text,
  reader,
  locked: false,
});
const usage = (part: Partial<UsageValue> = {}): UsageValue => ({
  always: false,
  fits: false,
  linked: false,
  words: [],
  ...part,
});

const wrens: Thing = {
  id: "wren",
  part: "people",
  name: "Wren Aldous",
  line: "Runs the Lantern Inn. Copper hair, dry humour, hard to lie to.",
  person: true,
  accent: "orange",
  src: wren,
  model: "lantern",
  importance: "critical",
  stories: 3,
  sections: [
    section("look", "Appearance", "Copper hair that has never once stayed pinned. Rolled sleeves, leather apron, a charm at the throat that glows when someone lies."),
    { ...section("manner", "How they talk", "Dry and gentle. Asks questions she knows the answers to.", "character"), locked: true },
    section("secret", "What she hides", "She was the guest the key chose, forty winters ago.", "narrator"),
  ],
  usage: usage({ always: true, words: ["wren", "innkeeper"] }),
  links: ["inn", "key"],
};

const lore: Thing[] = [
  ["inn", "place", "The Lantern Inn", "Seven rooms, one stair, and a lamp that is never out.", "green"],
  ["key", "thing", "The Brass Key", "Opens a room that is not on the plan.", "gold"],
  ["guild", "group", "The Lamplighters", "They keep the road open in winter.", "teal"],
].map(([id, kind, name, line, accent]) => ({
  id: id!,
  part: "world",
  name: name!,
  line: line!,
  accent: accent as PieceLine["accent"],
  kind: kinds[kind as keyof typeof kinds],
  importance: "important",
  on: true,
  stories: 2,
  sections: [section(`${id}-1`, "What it is", line!)],
  usage: usage({ words: [name!.split(" ").at(-1)!.toLowerCase()] }),
  links: ["wren"],
}));

const events: Thing[] = [
  {
    id: "step",
    part: "events",
    name: "The Fourth Step Creaks",
    line: "Someone goes up the stairs alone.",
    accent: "pink",
    kind: kinds.event,
    importance: "standard",
    on: true,
    stories: 1,
    sections: [
      section("what", "What happens", "The fourth step creaks, though nobody is on it. Every candle on the landing leans the same way.", "narrator"),
    ],
    usage: usage(),
    links: ["inn"],
    plan: {
      starts: [
        { type: "reached", point: "Someone goes upstairs alone", watched: true },
        { type: "messages", messages: 40 },
      ],
      outcomes: [
        { id: "found", point: "They find the door open", watched: true, fact: "", unnoticed: false },
      ],
      lasts: 12,
    },
  },
  {
    id: "storm",
    part: "events",
    name: "The Storm Breaks",
    line: "The road is open again, and nobody has to stay.",
    accent: "pink",
    kind: kinds.event,
    importance: "minor",
    on: false,
    stories: 1,
    sections: [],
    usage: usage(),
    links: [],
    plan: { starts: [{ type: "chance", percent: 5 }], outcomes: [], again: 60 },
  },
];

const rules: Thing[] = [
  {
    id: "honest",
    part: "rules",
    name: "The house does not lie",
    line: "Doors, clocks and keys always tell the truth. People do not have to.",
    accent: "gold",
    kind: kinds.rule,
    importance: "important",
    on: true,
    stories: 1,
    sections: [section("rule", "The rule", "Doors, clocks and keys always tell the truth.")],
    usage: usage({ always: true }),
    links: [],
  },
];

const groups = ["Guests", "Kitchen and stables", "Travellers", "Townsfolk", "Only spoken of"];
const guests: Thing[] = Array.from({ length: 146 }, (_, index) => ({
  ...wrens,
  id: `guest-${index + 1}`,
  name: `Guest ${index + 1}`,
  line: `Took room ${(index % 7) + 1} and has not said why.`,
  accent: accents[index % accents.length]!,
  src: undefined,
  model: models[index % models.length]!.id,
  importance: index % 3 ? "standard" : "minor",
  stories: 1,
  group: groups[index % groups.length]!,
  usage: usage(),
  links: [],
}));
const papers: Thing[] = Array.from({ length: 297 }, (_, index) => ({
  ...lore[index % 3]!,
  id: `paper-${index + 1}`,
  name: `Old paper ${index + 1}`,
  line: "Found under the floor. The ink is still wet.",
  importance: "minor",
  stories: 1,
  group: ["Places", "Things", "Groups"][index % 3]!,
  links: [],
}));

export const start: Story = {
  title: "The Last Room at the Lantern",
  line: "A crooked inn, a storm, one room left and a brass key that has already chosen.",
  ways: [
    { id: "door", name: "At the door", line: "Snow, a lit window, no other house for miles.", src: inn, text: "“You’re letting the snow in, and it hasn’t paid.” She slides a cup across the bar without looking up." },
    { id: "stairs", name: "Already upstairs", line: "You wake in a room you did not take.", text: "The key is on the pillow." },
  ],
  things: [
    wrens,
    { ...wrens, id: "ivo", name: "Ivo Marsh", line: "Guest of the upper floor. Never seen eating.", accent: "purple", src: ivo, model: "quill", importance: "important", stories: 1, links: [] },
    { ...wrens, id: "ottoline", name: "Ottoline Feverfew-Brackwater", line: "Collects debts, and buttons, and occasionally the people who owe them.", accent: "teal", src: undefined, model: "harbour", importance: "standard", stories: 1, links: [] },
    { ...wrens, id: "tam", name: "Tam", line: "Carries bags. Hears everything.", accent: "blue", src: undefined, importance: "supporting", stories: 1, links: [] },
    ...guests,
    ...lore,
    ...papers,
    ...events,
    ...rules,
  ],
  narrator: "beside",
  steps: "needed",
  settings: {},
};
