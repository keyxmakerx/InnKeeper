import type { Accent } from "../../../src/ui/theme";
import wrenFace from "../art/wren.webp";
import ivoFace from "../art/ivo.webp";
import inn from "../art/inn.webp";
import { art } from "../faces";
import circus from "./art/circus.webp";
import desert from "./art/desert.webp";
import forest from "./art/forest.webp";
import kaelen from "./art/kaelen.webp";
import keeper from "./art/keeper.webp";
import books from "./art/library.webp";
import manor from "./art/manor.webp";
import marrow from "./art/marrow-street.webp";
import mirelle from "./art/mirelle.webp";
import osric from "./art/osric.webp";
import reef from "./art/reef.webp";
import rooftop from "./art/rooftop.webp";
import soren from "./art/soren.webp";
import station from "./art/station-nine.webp";
import tamsin from "./art/tamsin.webp";
import teodor from "./art/teodor.webp";
import train from "./art/train.webp";

/** Made-up things in a made-up library. */
export type Face = { name: string; line?: string; src?: string; accent: Accent; age?: number };
export type Level = "sfw" | "nsfw" | "edge";
export const levelNames: Record<Level, string> = { sfw: "SFW", nsfw: "NSFW", edge: "Edge" };

export type Item = {
  id: string;
  kind: "scene" | "person" | "lore";
  title: string;
  line: string;
  by: string;
  src?: string;
  accent: Accent;
  tags: string[];
  level: Level;
  themes?: string[];
  cast?: Face[];
  /** The person has a copy. "old" when a newer revision is out. */
  mine?: "copy" | "old";
  when: string;
};

export const faces = {
  wren: { name: "Wren Aldous", line: "Runs the inn. Hard to lie to.", src: wrenFace, accent: "orange", age: 41 },
  ivo: { name: "Ivo Marsh", line: "Guest of the upper floor. Never seen eating.", src: ivoFace, accent: "purple", age: 34 },
  ottoline: { name: "Ottoline", line: "Collects debts, and buttons.", src: art.ottoline, accent: "teal", age: 52 },
  tam: { name: "Tam", line: "Carries bags. Hears everything.", src: art.tam, accent: "blue", age: 23 },
  kaelen: { name: "Kaelen Voss", line: "A knight who outlived his war.", src: kaelen, accent: "red", age: 46 },
  soren: { name: "Soren", line: "Reads fortunes and regrets it.", src: soren, accent: "purple", age: 200 },
  tamsin: { name: "Dario Fenn", line: "Knows every rooftop, owes every baker.", src: tamsin, accent: "green", age: 28 },
  mirelle: { name: "Mirelle", line: "Herbalist with a locked cellar.", src: mirelle, accent: "orange", age: 36 },
  osric: { name: "Captain Osric", line: "Forty years at sea, none of them quiet.", src: osric, accent: "teal", age: 63 },
  teodor: { name: "Teodor Lint", line: "Draws maps of places that come later.", src: teodor, accent: "gold", age: 39 },
  keeper: { name: "Imani Vale", line: "Keeps the light at Carrow Point.", src: keeper, accent: "red", age: 44 },
  maren: { name: "Maren", line: "Sings the news before it happens.", src: art.maren, accent: "pink", age: 27 },
  halden: { name: "Halden", line: "Old soldier, older pipe.", src: art.halden, accent: "blue", age: 58 },
} satisfies Record<string, Face>;

export const items: Item[] = [
  { id: "circus", kind: "scene", title: "The Winter Circus", line: "One night on the ice, and the tent was not there yesterday.", by: "Oddments", src: circus, accent: "red", tags: ["mystery", "found family"], level: "sfw", cast: [faces.maren, faces.soren, faces.kaelen], mine: "old", when: "2 days ago" },
  { id: "keeper", kind: "person", title: "Imani Vale", line: faces.keeper.line!, by: "Saltglass", src: keeper, accent: "red", tags: ["sea", "slow burn"], level: "sfw", when: "3 days ago" },
  { id: "teodor", kind: "person", title: "Teodor Lint", line: faces.teodor.line!, by: "Oddments", src: teodor, accent: "gold", tags: ["magic"], level: "sfw", when: "4 days ago" },
  { id: "train", kind: "scene", title: "Last Train to Vell", line: "Eleven passengers. The timetable says ten.", by: "M. Quillon", src: train, accent: "gold", tags: ["mystery", "1920s"], level: "sfw", cast: [faces.ottoline, faces.halden, faces.ivo, faces.tam], when: "5 days ago" },
  { id: "kaelen", kind: "person", title: "Kaelen Voss", line: faces.kaelen.line!, by: "Bramble & Co", src: kaelen, accent: "red", tags: ["fantasy", "romance"], level: "nsfw", themes: ["romance"], when: "6 days ago" },
  { id: "market", kind: "scene", title: "Nightmarket of Two Moons", line: "Everything is for sale until the second moon sets.", by: "Bramble & Co", src: desert, accent: "orange", tags: ["fantasy", "city"], level: "sfw", cast: [faces.tamsin, faces.mirelle], when: "1 week ago" },
  { id: "carrow", kind: "lore", title: "The Tides of Carrow", line: "42 entries: harbours, saints, storms and what lives below.", by: "Saltglass", accent: "teal", tags: ["sea", "worldbuilding"], level: "sfw", when: "1 week ago" },
  { id: "osric", kind: "person", title: "Captain Osric", line: faces.osric.line!, by: "Saltglass", src: osric, accent: "teal", tags: ["sea"], level: "sfw", mine: "copy", when: "1 week ago" },
  { id: "reef", kind: "scene", title: "The City Under Carrow", line: "Breathe slowly. They can hear it.", by: "Saltglass", src: reef, accent: "blue", tags: ["sea", "adventure"], level: "sfw", cast: [faces.keeper, faces.osric], when: "2 weeks ago" },
  { id: "manor", kind: "scene", title: "Hollis Manor", line: "The hedge maze has one more turn than the map.", by: "M. Quillon", src: manor, accent: "green", tags: ["horror", "mystery"], level: "edge", themes: ["body horror", "captivity"], cast: [faces.ivo], when: "2 weeks ago" },
  { id: "dario", kind: "person", title: "Dario Fenn", line: faces.tamsin.line!, by: "Bramble & Co", src: tamsin, accent: "green", tags: ["city", "romance"], level: "sfw", when: "2 weeks ago" },
  { id: "mirelle", kind: "person", title: "Mirelle", line: faces.mirelle.line!, by: "Oddments", src: mirelle, accent: "orange", tags: ["magic", "cosy"], level: "sfw", when: "3 weeks ago" },
  { id: "index", kind: "scene", title: "The Sleeping Index", line: "A library, a dragon, one overdue book.", by: "Oddments", src: books, accent: "gold", tags: ["cosy", "magic"], level: "sfw", cast: [faces.teodor, faces.soren], when: "3 weeks ago" },
  { id: "rooftops", kind: "scene", title: "Rooftops of Asterby", line: "Thieves’ hours, from the last bell to the first.", by: "Bramble & Co", src: rooftop, accent: "pink", tags: ["city", "romance"], level: "nsfw", themes: ["romance"], cast: [faces.tamsin, faces.maren], when: "3 weeks ago" },
  { id: "forest", kind: "scene", title: "What the Lanterns Mark", line: "Stay on the path. It is trying to help.", by: "M. Quillon", src: forest, accent: "teal", tags: ["fantasy", "horror"], level: "sfw", cast: [faces.mirelle], when: "1 month ago" },
  { id: "marrow", kind: "scene", title: "Marrow Street, After Hours", line: "The bakery is closed. Somebody is still baking.", by: "Oddments", src: marrow, accent: "orange", tags: ["cosy", "mystery"], level: "sfw", cast: [faces.tamsin], when: "1 month ago" },
  { id: "station", kind: "scene", title: "Station Nine Is Listening", line: "Crew of four. Five sets of footprints.", by: "Saltglass", src: station, accent: "purple", tags: ["space", "mystery"], level: "sfw", cast: [faces.halden, faces.keeper], when: "1 month ago" },
];
export const lantern = { src: inn, title: "The Last Room at the Lantern", line: "A crooked inn, a storm, one room left and a brass key that has already chosen." };
export const pens: Record<string, { since: string; about: string; accent: Accent }> = {
  Oddments: { since: "October", about: "Small mysteries and warm rooms. Copy, change, make them yours.", accent: "gold" },
  Saltglass: { since: "November", about: "Everything here is set on the same coast.", accent: "teal" },
  "M. Quillon": { since: "November", about: "", accent: "green" },
  "Bramble & Co": { since: "December", about: "Two of us write these.", accent: "orange" },
};
