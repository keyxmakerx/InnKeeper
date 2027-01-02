/**
 * Stories that come with the app, so that a new person has something to play.
 * They are ordinary published items, and opening one makes a private copy.
 */
import { checkStory, copyStory } from "../../../engine";
import type { Copied } from "../../../engine/types/Copied";
import type { Kind } from "../../../protocol/Kind";
import type { PublicStory } from "../../../protocol/PublicStory";
import { MADE_BY } from "./made-by";

export interface Example {
  /** Stays the same when the story is renamed. */
  id: string;
  /** What a list shows. The story itself is only fetched when it is opened. */
  name: string;
  summary: string;
  tags: string[];
  /** Everyone in the cast, in its order. `face` is one of `../faces`. */
  cast: { name: string; face?: string }[];
  /** The copy brings it along. Only whoever turned it on in the library is offered the story. */
  level?: "nsfw" | "edge";
  load: () => Promise<{ default: unknown }>;
}

export const examples: Example[] = [
  {
    id: "lantern-inn",
    name: "Snowed In at the Lantern",
    summary:
      "A mountain inn, a storm that will not stop, and three people who are each hiding something small.",
    tags: ["cosy", "fantasy", "secrets"],
    cast: [
      { name: "Marta Quill", face: "101" },
      { name: "Osric Vane", face: "17" },
      { name: "Pim Hallow", face: "pim" },
    ],
    load: () => import("./lantern-inn.json"),
  },
  {
    id: "station-nine",
    name: "Dead Air at Station Nine",
    summary:
      "Four people and a tired computer at the edge of the map. This morning the radio answered in your own voice.",
    tags: ["science fiction", "mystery", "crew"],
    cast: [
      { name: "Ines Duarte", face: "44" },
      { name: "Tolly Reeve", face: "46" },
      { name: "Dr. Yun Sorel", face: "41" },
      { name: "HOB" },
    ],
    load: () => import("./station-nine.json"),
  },
  {
    id: "marrow-street",
    name: "The Key to Marrow Street",
    summary:
      "You inherit a second-hand bookshop from someone you never met. It comes with a cat, a tenant and a locked room.",
    tags: ["modern", "mystery", "comfort"],
    cast: [
      { name: "Dev Anand", face: "dev" },
      { name: "Ruth Castellan", face: "ruth" },
      { name: "Noor Halabi", face: "74" },
    ],
    load: () => import("./marrow-street.json"),
  },
  {
    id: "low-season",
    name: "Low Season",
    summary:
      "One weekend on a small island, a house to sell and a ferry that won't start. Somebody would rather you stayed.",
    tags: ["romance", "modern", "slow burn"],
    cast: [
      { name: "Rona Teague", face: "70" },
      { name: "Jonah Pike", face: "77" },
      { name: "Bettany Crewe", face: "76" },
    ],
    load: () => import("./low-season.json"),
  },
  {
    id: "engagement",
    name: "An Engagement of Convenience",
    summary:
      "For one season you are engaged to somebody you can't stand. The first ball is tonight, and his grandmother has questions.",
    tags: ["romance", "historical", "banter"],
    cast: [
      { name: "Lucian Ashby", face: "27" },
      { name: "Amarante Bell", face: "29" },
      { name: "Honora Ashby", face: "26" },
    ],
    load: () => import("./engagement.json"),
  },
  {
    id: "circus",
    name: "The Circus on the Ice",
    summary:
      "It comes for one night a year. You stayed too long, and now the gate is gone until next winter.",
    tags: ["romance", "magic", "winter"],
    cast: [
      { name: "Caspian Loe", face: "114" },
      { name: "Vesna Orlo", face: "125" },
      { name: "Briar Holt", face: "24" },
    ],
    load: () => import("./circus.json"),
  },
  {
    id: "winter-guest",
    name: "The Winter Guest",
    summary:
      "You signed for one winter at House Verel. The pay is good, the rooms are cold, and the family doesn't eat.",
    tags: ["dark", "vampires", "gothic"],
    cast: [
      { name: "Isaura Verel", face: "16" },
      { name: "Casimir Verel", face: "20" },
      { name: "Nell Harrow", face: "25" },
    ],
    level: "nsfw",
    load: () => import("./winter-guest.json"),
  },
  {
    id: "halcyon-deck",
    name: "Nobody Leaves Halcyon Deck",
    summary:
      "A dead courier, a sealed station, and the thing everybody wants is in your coat. You didn't put it there.",
    tags: ["dark", "science fiction", "crime"],
    cast: [
      { name: "Vera Kestrel", face: "37" },
      { name: "Idrin Vale", face: "45" },
      { name: "Marek Stone", face: "40" },
    ],
    level: "nsfw",
    load: () => import("./halcyon-deck.json"),
  },
  {
    id: "qasr-amar",
    name: "One Night in Qasr Amar",
    summary:
      "Steal a map of the stars back before sunrise. The captain of the guard knows all your tricks. She invented two of them.",
    tags: ["adventure", "heist", "desert"],
    cast: [
      { name: "Leyla Haddar", face: "80" },
      { name: "Idris Kaal", face: "84" },
      { name: "Yusef Darwen", face: "81" },
      { name: "Nasrin Toor", face: "83" },
    ],
    load: () => import("./qasr-amar.json"),
  },
  {
    id: "night-train",
    name: "The Night Train Does Not Stop",
    summary:
      "Four of you sat down to dinner. The table is laid for five, and nobody remembers the fifth.",
    tags: ["mystery", "eerie", "train"],
    cast: [
      { name: "Beatrix Lowe", face: "116" },
      { name: "Percival Osei", face: "126" },
      { name: "Augustin Crane", face: "121" },
      { name: "Arlen Moss", face: "117" },
    ],
    load: () => import("./night-train.json"),
  },
  {
    id: "dragon-library",
    name: "Night Shift at the Dragon's Library",
    summary:
      "It's your first night at work. The books bite, and the head librarian is asleep on the card index.",
    tags: ["cosy", "funny", "magic"],
    cast: [
      { name: "Thessaly", face: "dragon" },
      { name: "Ormond Tupp", face: "102" },
      { name: "Fenn Asher", face: "104" },
      { name: "Isolde Fairweather", face: "105" },
    ],
    load: () => import("./dragon-library.json"),
  },
  {
    id: "under-the-bakery",
    name: "The Door Under the Bakery",
    summary:
      "The baker found a stair behind his oven. Something down there has been buying bread for a year, and it pays in old gold.",
    tags: ["adventure", "fantasy", "party"],
    cast: [
      { name: "Sigrun Ashmane", face: "12" },
      { name: "Olgo Breadhand", face: "9" },
      { name: "Faelan Reed", face: "18" },
      { name: "Barnaby Tock", face: "19" },
    ],
    load: () => import("./under-the-bakery.json"),
  },
];

export { MADE_BY };

export async function readExample(example: Example): Promise<PublicStory> {
  const story = (await example.load()).default as PublicStory;
  checkStory(story, false, 0);
  return story;
}

/** The one place that says so. Whoever makes a copy of anything else must not come by here. */
function shipped({ subject, books, ...rest }: Copied): Copied {
  const ours = <T extends object>(one: T) => ({ ...one, shipped: true });
  return {
    ...rest,
    books: books.map(({ book, pieces }) => ({ book: ours(book), pieces: pieces.map(ours) })),
    subject: typeof subject !== "string" && "scene" in subject ? { scene: [ours(subject.scene[0]), subject.scene[1].map(ours)] } : subject,
  };
}

/** Records for the caller to save. `kinds` are the user's own. */
export async function copyExample(example: Example, kinds: Kind[]): Promise<Copied> {
  const copied = shipped(copyStory(await readExample(example), MADE_BY, kinds));
  // Copies of what other people made leave this to whoever plays.
  if (example.level && typeof copied.subject !== "string" && "scene" in copied.subject) {
    copied.subject.scene[0].level = example.level;
  }
  return copied;
}
