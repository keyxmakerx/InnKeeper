import type { Scenery } from "./map";
import { buildings, type MapTheme, type Paint, trees } from "./map-themes";

/** One of the shapes that a thing is built from. 100 is as wide as a usual thing. */
export type Solid = {
  solid: "block" | "cylinder" | "cone" | "dome" | "disc" | "roof" | "ball";
  /** The middle of its underside: to the right, up, to the front. */
  at: readonly [number, number, number];
  /** Wide, tall, deep. */
  size: readonly [number, number, number];
  /** In degrees around the three axes, in the order of `at`. */
  turn: readonly [number, number, number];
  /** What it is, such as "wall", so that a theme can change it. Or a colour as "#rrggbb". */
  colour: string;
  /** Plain three dimensions show only these. */
  main: boolean;
};

const part = (solid: Solid["solid"], at: Solid["at"], size: Solid["size"], colour: keyof Paint | `#${string}`, main = false, turn: Solid["turn"] = [0, 0, 0]): Solid => ({ solid, at, size, turn, colour, main });
/** A wheel that stands on the ground, `front` is where its inner side is. */
const wheel = (x: number, front: number, wide: number, colour: keyof Paint = "trunk"): Solid => part("cylinder", [x, wide / 2 + 0.5, front], [wide, 5, wide], colour, false, [90, 0, 0]);
const both = (x: number, make: (x: number) => Solid): Solid[] => [make(-x), make(x)];

/** A thing is made once, and every look of the map draws it from that. */
export const recipes = {
  // Nature
  leafy: [
    part("cylinder", [0, 0, 0], [15, 50, 15], "trunk", true),
    part("ball", [-22, 34, -6], [62, 58, 58], "dark", true),
    part("ball", [22, 38, -2], [60, 58, 58], "dark"),
    part("ball", [0, 60, 6], [72, 78, 66], "leaf", true),
  ],
  round: [
    part("cylinder", [0, 0, 0], [13, 50, 13], "trunk", true),
    part("ball", [0, 38, 0], [84, 84, 84], "leaf", true),
    part("ball", [24, 32, 16], [48, 46, 48], "dark"),
  ],
  pine: [
    part("cylinder", [0, 0, 0], [14, 30, 14], "trunk"),
    part("cone", [0, 22, 0], [86, 62, 86], "dark", true),
    part("cone", [0, 56, 0], [66, 56, 66], "leaf"),
    part("cone", [0, 90, 0], [44, 50, 44], "dark", true),
  ],
  bush: [
    part("dome", [-16, 0, 0], [60, 42, 50], "dark", true),
    part("dome", [16, 0, 8], [62, 54, 54], "leaf", true),
  ],
  flowers: [
    part("dome", [0, 0, 0], [84, 16, 62], "leaf", true),
    part("ball", [-26, 13, 8], [16, 16, 16], "roof"),
    part("ball", [-8, 17, -6], [16, 16, 16], "lamp", true),
    part("ball", [8, 11, 20], [16, 16, 16], "wall"),
    part("ball", [18, 18, -2], [16, 16, 16], "roof", true),
    part("ball", [31, 9, 12], [14, 14, 14], "lamp"),
  ],
  rock: [
    part("dome", [-6, 0, 0], [72, 50, 56], "stone", true),
    part("dome", [28, 0, 12], [44, 25, 36], "stone"),
  ],
  // Buildings
  house: [
    part("block", [0, 0, 0], [100, 50, 73], "wall", true),
    part("roof", [0, 47, 0], [117, 40, 90], "roof", true),
    part("block", [27, 60, -7], [12, 40, 12], "stone"),
    part("block", [0, 0, 37], [17, 30, 1], "trunk"),
    part("block", [-30, 18, 37], [15, 15, 1], "lamp"),
    part("block", [30, 18, 37], [15, 15, 1], "lamp"),
  ],
  barn: [
    part("block", [0, 0, 0], [124, 55, 86], "roof", true),
    part("roof", [0, 53, 0], [138, 50, 102], "trunk", true),
    ...both(11, (x) => part("block", [x, 0, 43], [20, 40, 1.5], "wall")),
    ...both(45, (x) => part("block", [x, 24, 43], [14, 14, 1.5], "lamp")),
  ],
  mill: [
    part("cylinder", [0, 0, 0], [66, 92, 66], "wall", true),
    part("cone", [0, 92, 0], [80, 42, 80], "roof", true),
    part("block", [0, 0, 32], [17, 30, 2], "trunk"),
    part("block", [0, 48, 32], [13, 14, 2], "lamp"),
    ...[45, 135, 225, 315].flatMap((turn) => [
      part("block", [0, 90, 40], [5, 74, 3], "trunk", turn < 180, [0, 0, turn]),
      part("block", [Math.round(-40 * Math.sin((turn * Math.PI) / 180)), Math.round(90 + 40 * Math.cos((turn * Math.PI) / 180)) , 38], [17, 34, 2], "way", false, [0, 0, turn]),
    ]),
    part("ball", [0, 85, 40], [11, 11, 8], "trunk"),
  ],
  chapel: [
    part("block", [16, 0, 0], [98, 52, 60], "wall", true),
    part("roof", [16, 50, 0], [108, 40, 74], "roof", true),
    part("block", [-44, 0, 6], [36, 96, 36], "wall", true),
    part("cone", [-44, 96, 6], [54, 56, 54], "roof", true),
    part("ball", [-44, 149, 6], [9, 9, 9], "lamp"),
    part("block", [-44, 0, 24], [16, 28, 1], "trunk"),
    part("block", [-44, 62, 24], [10, 18, 1], "lamp"),
    ...[2, 27, 52].map((x) => part("block", [x, 16, 30], [10, 23, 1], "lamp")),
  ],
  stall: [
    ...both(44, (x) => part("cylinder", [x, 0, -26], [6, 72, 6], "trunk")),
    part("block", [0, 0, 16], [92, 32, 26], "trunk", true),
    part("ball", [-28, 32, 18], [15, 13, 15], "roof"),
    part("ball", [-11, 32, 18], [15, 13, 15], "lamp"),
    part("ball", [8, 32, 18], [15, 13, 15], "leaf"),
    part("block", [30, 32, 16], [22, 11, 16], "way"),
    ...both(44, (x) => part("cylinder", [x, 0, 30], [6, 72, 6], "trunk")),
    part("roof", [0, 70, 0], [112, 24, 84], "roof", true),
    ...[-44, -22, 0, 22, 44].map((x, index) => part("block", [x, 60, 41], [22, 11, 2], index % 2 ? "roof" : "wall")),
  ],
  block: [
    part("block", [0, 0, 0], [88, 210, 74], "wall", true),
    part("block", [0, 210, 0], [96, 7, 82], "roof", true),
    part("block", [18, 217, 0], [28, 15, 26], "stone"),
    part("block", [0, 0, 37], [24, 27, 1], "trunk"),
    ...[40, 68, 96, 124, 152, 180].flatMap((up, row) => [-27, 0, 27].map((x, index) => part("block", [x, up, 37], [16, 16, 1], (row * 2 + index) % 4 ? "water" : "lamp"))),
  ],
  shop: [
    part("block", [0, 0, 0], [116, 62, 72], "wall", true),
    part("block", [0, 62, 0], [122, 9, 78], "roof", true),
    part("block", [-20, 10, 36], [60, 30, 1], "water"),
    part("block", [36, 0, 36], [22, 38, 1], "trunk"),
    part("block", [0, 47, 47], [110, 3, 26], "roof", false, [24, 0, 0]),
    part("block", [0, 71, 33], [58, 15, 3], "lamp"),
  ],
  // Streets
  lamp: [
    part("cylinder", [0, 0, 0], [23, 10, 23], "trunk"),
    part("cylinder", [0, 10, 0], [9, 90, 9], "trunk", true),
    part("ball", [0, 97, 0], [28, 28, 28], "lamp", true),
    part("cone", [0, 120, 0], [37, 15, 37], "trunk"),
  ],
  sign: [
    part("cylinder", [0, 0, 0], [8, 90, 8], "trunk", true),
    part("block", [16, 64, 5], [56, 15, 3], "wall", true),
    part("block", [-13, 42, 5], [50, 15, 3], "way", true),
  ],
  bench: [
    ...both(29, (x) => part("block", [x, 0, 0], [6, 17, 24], "stone")),
    part("block", [0, 28, -11], [80, 17, 4], "trunk", true),
    part("block", [0, 17, 2], [80, 5, 27], "trunk", true),
  ],
  fountain: [
    part("cylinder", [0, 0, 0], [106, 18, 106], "stone", true),
    part("disc", [0, 18, 0], [90, 1, 90], "water", true),
    part("cylinder", [0, 18, 0], [15, 36, 15], "stone", true),
    part("cylinder", [0, 52, 0], [50, 7, 50], "stone"),
    part("disc", [0, 59, 0], [42, 1, 42], "water"),
    part("cone", [0, 59, 0], [15, 32, 15], "water", true),
  ],
  bin: [
    part("cylinder", [0, 0, 0], [30, 42, 30], "dark", true),
    part("cylinder", [0, 40, 0], [34, 5, 34], "stone"),
    part("dome", [0, 45, 0], [32, 13, 32], "dark", true),
  ],
  lights: [
    part("cylinder", [0, 0, 0], [7, 80, 7], "stone", true),
    part("block", [0, 76, 0], [25, 58, 16], "trunk", true),
    part("ball", [0, 115, 8], [14, 14, 6], "#d8453a"),
    part("ball", [0, 98, 8], [14, 14, 6], "lamp"),
    part("ball", [0, 81, 8], [14, 14, 6], "#3fa863"),
  ],
  // The country
  well: [
    part("cylinder", [0, 0, 0], [66, 34, 66], "stone", true),
    part("disc", [0, 34, 0], [50, 1, 50], "water", true),
    ...both(27, (x) => part("cylinder", [x, 30, 0], [6, 60, 6], "trunk")),
    part("cylinder", [27, 72, 0], [5, 54, 5], "trunk", false, [0, 0, 90]),
    part("block", [0, 44, 0], [13, 13, 13], "way"),
    part("roof", [0, 87, 0], [82, 28, 56], "roof", true),
  ],
  fence: [
    ...[-51, -17, 17, 51].map((x) => part("block", [x, 0, 0], [8, 40, 8], "trunk", Math.abs(x) > 50)),
    ...[12, 26].map((up) => part("block", [0, up, 5], [116, 7, 3], "way", true)),
  ],
  hay: [
    part("cylinder", [0, 64, 0], [5, 26, 5], "trunk"),
    part("cylinder", [0, 0, 0], [80, 20, 80], "lamp"),
    part("dome", [0, 18, 0], [84, 60, 84], "lamp", true),
  ],
  barrel: [
    part("cylinder", [0, 0, 0], [42, 52, 42], "trunk", true),
    ...[8, 38].map((up) => part("cylinder", [0, up, 0], [45, 6, 45], "stone")),
    part("disc", [0, 52, 0], [35, 1, 35], "way", true),
  ],
  tent: [
    part("roof", [0, 0, 0], [104, 66, 78], "way", true),
    part("cone", [0, 0, 36], [36, 50, 6], "trunk", true),
    part("cylinder", [0, 60, 0], [4, 16, 4], "trunk"),
  ],
  // The sea and old places
  lighthouse: [
    part("dome", [0, 0, 0], [96, 20, 76], "stone", true),
    part("cylinder", [0, 10, 0], [54, 52, 54], "wall", true),
    part("cylinder", [0, 62, 0], [47, 40, 47], "roof", true),
    part("cylinder", [0, 102, 0], [42, 38, 42], "wall", true),
    part("cylinder", [0, 140, 0], [54, 6, 54], "trunk"),
    part("cylinder", [0, 146, 0], [28, 24, 28], "lamp", true),
    part("cone", [0, 170, 0], [42, 24, 42], "roof", true),
    part("block", [0, 12, 27], [14, 24, 2], "trunk"),
  ],
  tower: [
    part("cylinder", [0, 0, 0], [66, 10, 66], "stone"),
    part("cylinder", [0, 0, 0], [56, 104, 56], "stone", true),
    part("cylinder", [0, 100, 0], [70, 22, 70], "wall", true),
    part("cone", [0, 122, 0], [84, 58, 84], "roof", true),
    part("cylinder", [0, 178, 0], [4, 18, 4], "trunk"),
    part("block", [0, 0, 27], [16, 28, 3], "trunk"),
    part("block", [0, 56, 27], [8, 18, 2], "lamp"),
    ...both(17, (x) => part("block", [x, 106, 30], [8, 11, 2], "lamp")),
  ],
  ruin: [
    part("block", [-6, 0, -18], [96, 34, 14], "stone", true),
    part("block", [-40, 34, -18], [28, 34, 14], "stone", true),
    part("cylinder", [36, 0, 14], [20, 72, 20], "stone", true),
    part("block", [36, 72, 14], [28, 8, 26], "way"),
    part("cylinder", [2, 0, 18], [20, 30, 20], "stone"),
    part("dome", [-34, 0, 20], [34, 14, 26], "stone"),
  ],
  // Rooms
  table: [
    ...both(42, (x) => part("block", [x, 0, -18], [7, 38, 7], "trunk")),
    ...both(42, (x) => part("block", [x, 0, 18], [7, 38, 7], "trunk", true)),
    part("block", [0, 38, 0], [106, 8, 54], "way", true),
    part("cylinder", [-20, 46, 4], [24, 4, 24], "wall"),
    part("cylinder", [22, 46, -4], [11, 15, 11], "water"),
  ],
  chair: [
    ...both(16, (x) => part("block", [x, 0, 14], [6, 26, 6], "trunk", true)),
    part("block", [0, 32, -16], [40, 44, 6], "trunk", true),
    part("block", [0, 26, 0], [42, 7, 38], "way", true),
    part("block", [0, 33, 2], [34, 4, 30], "roof"),
  ],
  bed: [
    part("block", [-56, 0, 0], [8, 56, 60], "trunk", true),
    part("block", [54, 0, 0], [7, 34, 60], "trunk", true),
    part("block", [0, 8, 0], [106, 14, 56], "trunk"),
    part("block", [0, 22, 0], [104, 12, 54], "wall", true),
    part("block", [17, 23, 1], [70, 15, 57], "roof", true),
    part("ball", [-38, 30, 2], [26, 16, 42], "stone"),
  ],
  sofa: [
    part("block", [0, 14, -14], [104, 42, 14], "roof", true),
    part("block", [0, 6, 4], [94, 22, 36], "roof", true),
    ...both(25, (x) => part("block", [x, 28, 5], [44, 7, 34], "wall")),
    ...both(53, (x) => part("block", [x, 4, 3], [14, 36, 42], "roof", true)),
  ],
  hearth: [
    part("block", [0, 0, -4], [106, 74, 34], "stone", true),
    part("block", [0, 82, -8], [58, 58, 26], "stone", true),
    part("block", [0, 74, -2], [118, 8, 42], "trunk", true),
    part("block", [0, 4, 14], [60, 50, 2], "#4b403c"),
    part("cylinder", [22, 9, 16], [6, 44, 6], "trunk", false, [0, 0, 90]),
    part("cone", [0, 12, 18], [34, 38, 8], "#e8743a", true),
    part("cone", [2, 12, 22], [18, 22, 6], "lamp"),
  ],
  stove: [
    part("cylinder", [24, 56, -10], [12, 70, 12], "trunk"),
    part("block", [0, 6, 0], [78, 50, 48], "stone", true),
    part("block", [0, 56, 0], [84, 6, 52], "trunk", true),
    part("block", [-14, 16, 24], [36, 26, 2], "#4b403c"),
    part("block", [-14, 20, 26], [26, 12, 1], "lamp", true),
    part("cylinder", [-18, 62, 2], [28, 18, 28], "roof"),
  ],
  shelf: [
    part("block", [0, 0, -4], [94, 116, 22], "trunk", true),
    ...[8, 44, 80].map((up) => part("block", [0, up, 7], [84, 28, 2], "#4b403c")),
    ...["roof", "wall", "water", "lamp", "leaf", "stone"].flatMap((colour, index) =>
      [8, 44, 80].map((up, row) => part("block", [-34 + ((index + row * 2) % 6) * 13, up, 11], [10, 18 + ((index + row) % 3) * 4, 6], colour as keyof Paint, index % 2 === 0)),
    ),
  ],
  cupboard: [
    part("block", [0, 0, 0], [84, 112, 36], "trunk", true),
    part("block", [0, 112, 0], [92, 7, 42], "trunk", true),
    ...both(19, (x) => part("block", [x, 10, 18], [34, 92, 2], "way", true)),
    ...both(6, (x) => part("ball", [x, 54, 21], [6, 6, 4], "lamp")),
  ],
  counter: [
    part("block", [0, 0, 0], [138, 46, 32], "trunk", true),
    part("block", [0, 46, 2], [148, 7, 42], "way", true),
    ...[-48, 0, 48].map((x) => part("block", [x, 8, 16], [38, 30, 2], "way")),
    ...[-42, -24].map((x) => part("cylinder", [x, 53, 4], [12, 16, 12], "lamp")),
    part("cylinder", [36, 53, 0], [10, 28, 10], "leaf"),
  ],
  bath: [
    ...both(34, (x) => part("ball", [x, 0, 14], [12, 12, 12], "stone")),
    part("block", [0, 8, 0], [104, 32, 50], "wall", true),
    part("block", [0, 40, 0], [112, 6, 56], "wall", true),
    part("block", [0, 46, 0], [94, 1, 42], "water", true),
    part("cylinder", [-46, 46, 0], [6, 26, 6], "stone"),
    part("block", [-39, 70, 0], [18, 5, 6], "stone"),
  ],
  chest: [
    part("block", [0, 0, 0], [80, 32, 44], "trunk", true),
    part("dome", [0, 32, 0], [84, 22, 46], "way", true),
    ...both(28, (x) => part("block", [x, 0, 22], [7, 34, 2], "stone")),
    part("block", [0, 24, 23], [13, 15, 3], "lamp"),
  ],
  crate: [
    part("block", [0, 0, 0], [62, 58, 54], "way", true),
    ...[0, 50].map((up) => part("block", [0, up, 27], [66, 9, 3], "trunk", up > 0)),
    ...both(28, (x) => part("block", [x, 0, 27], [9, 58, 3], "trunk", true)),
    part("block", [0, 9, 27], [8, 41, 2], "trunk"),
  ],
  console: [
    part("block", [0, 0, 0], [116, 38, 36], "stone", true),
    part("block", [0, 38, 6], [122, 7, 48], "trunk", true),
    ...[-39, 0, 39].map((x) => part("block", [x, 50, -12], [35, 34, 4], "water", true)),
    ...[-46, -34, -10, 4, 30, 44].map((x, index) => part("block", [x, 45, 18], [7, 4, 7], index % 2 ? "lamp" : "roof")),
  ],
  // Travel
  boat: [
    part("ball", [0, 0, 0], [104, 40, 46], "trunk", true),
    part("disc", [0, 20, 0], [104, 3, 46], "way", true),
    part("cylinder", [0, 20, 0], [5, 92, 5], "trunk"),
    part("cone", [16, 32, 0], [42, 74, 4], "wall", true),
  ],
  cart: [
    ...both(25, (x) => wheel(x, -28, 38)),
    part("block", [62, 22, 0], [46, 5, 7], "trunk"),
    part("dome", [0, 40, 0], [78, 24, 40], "lamp", true),
    part("block", [0, 20, 0], [88, 22, 46], "way", true),
    ...both(25, (x) => wheel(x, 23, 38)),
  ],
  bridge: [
    ...both(32, (x) => part("block", [x, 0, 0], [15, 22, 46], "stone", true)),
    part("block", [0, 22, 0], [88, 8, 52], "way", true),
    part("block", [-62, 10.5, 0], [46, 8, 52], "way", true, [0, 0, 26]),
    part("block", [62, 10.5, 0], [46, 8, 52], "way", true, [0, 0, -26]),
    ...[-24, 24].flatMap((front) => [
      ...[-40, 0, 40].map((x) => part("block", [x, 30, front], [5, 20, 4], "trunk")),
      part("block", [0, 47, front], [90, 5, 4], "trunk"),
    ]),
  ],
  car: [
    ...both(26, (x) => wheel(x, -20, 21)),
    part("block", [-4, 31, 0], [50, 15, 34], "water", true),
    part("block", [-4, 46, 0], [48, 4, 34], "roof", true),
    part("block", [0, 9, 0], [94, 22, 41], "roof", true),
    ...[-13, 13].map((front) => part("block", [47, 17, front], [2, 7, 8], "lamp")),
    ...both(26, (x) => wheel(x, 17, 21)),
  ],
  bus: [
    ...both(46, (x) => wheel(x, -21, 25)),
    part("block", [0, 10, 0], [156, 52, 44], "roof", true),
    part("block", [0, 62, 0], [150, 5, 40], "wall", true),
    part("block", [-10, 34, 22], [124, 18, 1], "water"),
    part("block", [64, 13, 22], [17, 40, 1], "water"),
    ...[-14, 14].map((front) => part("block", [78, 17, front], [2, 8, 9], "lamp")),
    ...both(46, (x) => wheel(x, 18, 25)),
  ],
  // Fire and machines
  fire: [
    part("cylinder", [0, 0, 0], [64, 9, 64], "stone", true),
    part("cylinder", [-25, 10, 0], [9, 42, 9], "trunk", false, [0, 0, -52]),
    part("cylinder", [25, 10, 4], [9, 42, 9], "trunk", false, [0, 0, 52]),
    part("cone", [0, 9, 0], [38, 58, 38], "#e8743a", true),
    part("cone", [2, 9, 12], [22, 34, 18], "lamp", true),
  ],
  crane: [
    part("block", [0, 0, 0], [48, 13, 48], "stone", true),
    part("block", [0, 13, 0], [14, 188, 14], "lamp", true),
    part("block", [36, 188, 0], [156, 10, 10], "lamp", true),
    part("block", [-34, 170, 0], [20, 18, 18], "stone"),
    part("cone", [0, 200, 0], [17, 25, 17], "lamp"),
    part("block", [15, 168, 0], [18, 20, 16], "water"),
    part("cylinder", [92, 126, 0], [3, 64, 3], "trunk"),
    part("block", [92, 108, 0], [26, 18, 24], "roof", true),
  ],
} satisfies Record<string, readonly Solid[]>;
export type RecipeId = keyof typeof recipes;

export const groups = { nature: "Nature", buildings: "Buildings", streets: "Streets", rooms: "Rooms", country: "Farm and camp", travel: "Travel", machines: "Machines" };
export type Group = keyof typeof groups;
/**
 * What there is to choose from. `thing` is the word that a map stores beside
 * the id, and says what it is in any theme. `tint` is the part that takes the
 * colour somebody picks.
 */
export type Entry = { id: RecipeId; name: string; group: Group; thing: string; tint: keyof Paint; in: readonly ("country" | "city")[]; words?: string };
const entry = (id: RecipeId, name: string, group: Group, thing: string, tint: keyof Paint, where: string, words?: string): Entry => ({ id, name, group, thing, tint, in: where.split(" ") as Entry["in"], ...(words ? { words } : {}) });
export const catalogue: readonly Entry[] = [
  entry("leafy", "Leafy trees", "nature", "tall_plant", "leaf", "country", "wood forest"),
  entry("pine", "Pines", "nature", "tall_plant", "dark", "country", "fir wood forest"),
  entry("round", "Round trees", "nature", "tall_plant", "leaf", "country city", "park street"),
  entry("bush", "Bush", "nature", "low_plant", "leaf", "country city", "hedge shrub"),
  entry("flowers", "Flowers", "nature", "low_plant", "roof", "country city", "garden meadow"),
  entry("rock", "Rock", "nature", "rock", "stone", "country", "stone boulder"),
  entry("house", "House", "buildings", "dwelling", "roof", "country city", "home cottage"),
  entry("barn", "Barn", "buildings", "dwelling", "roof", "country", "farm stable"),
  entry("mill", "Windmill", "buildings", "landmark", "roof", "country", "farm"),
  entry("chapel", "Chapel", "buildings", "landmark", "roof", "country city", "church temple bell"),
  entry("tower", "Tower", "buildings", "dwelling", "roof", "country", "castle stone wizard"),
  entry("stall", "Market stall", "buildings", "landmark", "roof", "country city", "shop food"),
  entry("block", "Tower block", "buildings", "dwelling", "wall", "city", "skyscraper flats office"),
  entry("shop", "Shop", "buildings", "dwelling", "roof", "city", "store cafe bar"),
  entry("lamp", "Street lamp", "streets", "light", "lamp", "country city", "light lantern"),
  entry("sign", "Signpost", "streets", "sign", "wall", "country city", "way direction"),
  entry("bench", "Bench", "streets", "seat", "trunk", "country city", "seat park"),
  entry("fountain", "Fountain", "streets", "landmark", "stone", "country city", "water square"),
  entry("bin", "Bin", "streets", "container", "dark", "city", "rubbish trash"),
  entry("lights", "Traffic light", "streets", "light", "trunk", "city", "crossing street"),
  entry("well", "Well", "country", "landmark", "roof", "country", "water"),
  entry("fence", "Fence", "country", "other", "way", "country", "wall field"),
  entry("hay", "Haystack", "country", "other", "lamp", "country", "farm field"),
  entry("barrel", "Barrel", "country", "container", "trunk", "country", "cask harbour"),
  entry("tent", "Tent", "country", "dwelling", "way", "country", "tents sleep"),
  entry("table", "Table", "rooms", "other", "way", "country city", "desk"),
  entry("chair", "Chair", "rooms", "seat", "way", "country city", "stool armchair"),
  entry("bed", "Bed", "rooms", "other", "roof", "country city", "bunk sleep"),
  entry("sofa", "Sofa", "rooms", "seat", "roof", "country city", "couch"),
  entry("hearth", "Fireplace", "rooms", "fire", "stone", "country city", "hearth fire"),
  entry("stove", "Stove", "rooms", "fire", "stone", "country city", "oven kitchen cook"),
  entry("shelf", "Shelf", "rooms", "container", "trunk", "country city", "books bookcase"),
  entry("cupboard", "Cupboard", "rooms", "container", "way", "country city", "wardrobe cabinet locker"),
  entry("counter", "Counter", "rooms", "other", "way", "country city", "bar"),
  entry("bath", "Bath", "rooms", "other", "wall", "country city", "tub washing"),
  entry("chest", "Chest", "rooms", "container", "way", "country city", "treasure"),
  entry("crate", "Crate", "rooms", "container", "way", "country city", "box store"),
  entry("console", "Control desk", "machines", "machine", "stone", "city", "computer screen controls"),
  entry("lighthouse", "Lighthouse", "buildings", "landmark", "roof", "country city", "sea harbour"),
  entry("ruin", "Ruin", "buildings", "landmark", "stone", "country", "old wall column"),
  entry("boat", "Sailing boat", "travel", "vehicle", "wall", "country city", "ship harbour"),
  entry("cart", "Cart", "travel", "vehicle", "way", "country", "wagon farm"),
  entry("bridge", "Bridge", "travel", "crossing", "way", "country city", "river"),
  entry("car", "Car", "travel", "vehicle", "roof", "city", "taxi street"),
  entry("bus", "Bus", "travel", "vehicle", "roof", "city", "street"),
  entry("fire", "Campfire", "country", "fire", "lamp", "country", "camp flame"),
  entry("crane", "Crane", "machines", "machine", "lamp", "city", "building site harbour"),
];
const same = (word: string) => word.toLowerCase().replace(/[^a-z]/g, "").replace(/s$/, "");
const words = new Map(catalogue.flatMap((one) => [[same(one.name), one], [one.id, one]] as const));
/** The app's own thing by the word that a map stores. It may come from a file or an AI, so its name does too: "Street lamp". */
export const entryOf = (form?: string): Entry | undefined => (form ? (words.get(form) ?? words.get(same(form))) : undefined);
/** What a thing is when a map says no more than its part, or a form that this app does not know. */
export function usualFor(thing: string, city: boolean): RecipeId | undefined {
  const usual: Partial<Record<string, RecipeId>> = { seat: "bench", container: city ? "bin" : "barrel", sign: "sign", landmark: "fountain", vehicle: city ? "car" : "cart", machine: "crane", crossing: "bridge", light: "lamp", rock: "rock", low_plant: "bush", fire: "fire" };
  return Object.hasOwn(usual, thing) ? usual[thing] : undefined;
}
/** The recipe of a small thing, if it has one. The theme says which tree and which house are the usual ones. */
export function recipeFor({ kind, form }: Pick<Scenery, "kind" | "form">, { tree, house }: Pick<MapTheme, "tree" | "house">): Entry | undefined {
  if (kind === "trees") return entryOf(trees.find((one) => one === form) ?? (entryOf(form) ? form : tree));
  if (kind === "house") return entryOf(buildings.find((one) => one === form) ?? (entryOf(form) ? form : house));
  return entryOf(form) ?? entryOf(kind);
}

export type P = readonly [number, number, number];
export type Side = { corners: readonly P[]; colour: string };

/** Its sides with their corners: to the right, up, to the front. */
export function sides(solids: readonly Solid[], rich: boolean, round = rich ? 9 : 7): Side[] {
  const out: Side[] = [];
  // Something that has no main part at all shows whole.
  const every = rich || !solids.some((one) => one.main);
  for (const { solid, at, size: [wide, tall, deep], turn, colour, main } of solids) {
    if (!every && !main) continue;
    const place = turned(turn, at);
    const add = (...corners: P[]) => out.push({ corners: corners.map(place), colour });
    const [w, d] = [wide / 2, deep / 2];
    if (solid === "block") {
      const ring = (h: number): P[] => [[-w, h, -d], [w, h, -d], [w, h, d], [-w, h, d]];
      const [low, top] = [ring(0), ring(tall)];
      for (let i = 0; i < 4; i++) add(low[i]!, low[(i + 1) % 4]!, top[(i + 1) % 4]!, top[i]!);
      add(...top);
      if (turn.some(Boolean)) add(...low.reverse());
      continue;
    }
    if (solid === "roof") {
      add([-w, 0, d], [w, 0, d], [w, tall, 0], [-w, tall, 0]);
      add([w, 0, -d], [-w, 0, -d], [-w, tall, 0], [w, tall, 0]);
      add([w, 0, d], [w, 0, -d], [w, tall, 0]);
      add([-w, 0, -d], [-w, 0, d], [-w, tall, 0]);
      continue;
    }
    // Round ones: rings from the foot to the top, each with its height and how wide it is there.
    const bow = (from: number): [number, number][] => Array.from({ length: 5 }, (_, i) => {
      const angle = from + ((Math.PI / 2 - from) * i) / 4;
      return [Math.sin(angle), Math.cos(angle)];
    });
    const rings: [number, number][] = solid === "cone" ? [[0, 1], [1, 0]] : solid === "dome" ? bow(0) : solid === "ball" ? bow(-Math.PI / 2).map(([h, r]) => [(h + 1) / 2, r]) : [[0, 1], [1, 1]];
    const ring = ([h, r]: [number, number]): P[] => Array.from({ length: round }, (_, i) => [w * r * Math.cos((i * 2 * Math.PI) / round), h * tall, d * r * Math.sin((i * 2 * Math.PI) / round)]);
    for (let on = 1; on < rings.length; on++) {
      const [low, top] = [ring(rings[on - 1]!), ring(rings[on]!)];
      for (let i = 0; i < round; i++) {
        const next = (i + 1) % round;
        if (rings[on]![1] < 0.001) add(low[i]!, low[next]!, top[0]!);
        else if (rings[on - 1]![1] < 0.001) add(low[0]!, top[next]!, top[i]!);
        else add(low[i]!, low[next]!, top[next]!, top[i]!);
      }
    }
    if (solid === "cylinder" || solid === "disc") add(...ring([1, 1]));
    if (turn.some(Boolean) && solid !== "ball") add(...ring([0, 1]).reverse());
  }
  return out;
}

export function turned(degrees: Solid["turn"], [x, up, front]: P): (corner: P) => P {
  const [a, b, c] = degrees.map((one) => (one * Math.PI) / 180) as [number, number, number];
  return ([u, v, w]) => {
    [v, w] = [v * Math.cos(a) - w * Math.sin(a), v * Math.sin(a) + w * Math.cos(a)];
    [u, w] = [u * Math.cos(b) + w * Math.sin(b), w * Math.cos(b) - u * Math.sin(b)];
    [u, v] = [u * Math.cos(c) - v * Math.sin(c), u * Math.sin(c) + v * Math.cos(c)];
    return [u + x, v + up, w + front];
  };
}

type Shape = { d: string; colour: string };
const known = new WeakMap<readonly Solid[], Shape[]>();
const near = (value: number) => Math.round(value * 10) / 10;
/** Seen from the front and flat, as paths. What is behind comes first. Parts of one colour that touch nothing between them are one path. */
export function flat(solids: readonly Solid[]): Shape[] {
  const before = known.get(solids);
  if (before) return before;
  type Box = readonly [number, number, number, number];
  const out: (Shape & { boxes: Box[] })[] = [];
  const over = (a: Box, b: Box) => a[0] <= b[1] && b[0] <= a[1] && a[2] <= b[3] && b[2] <= a[3];
  for (const one of [...solids].sort((a, b) => a.at[2] + a.size[2] / 2 - (b.at[2] + b.size[2] / 2))) {
    const corners = sides([one], true, 20).flatMap((side) => side.corners);
    const [xs, ups] = [corners.map(([x]) => x), corners.map(([, up]) => up)];
    const box: Box = [Math.min(...xs), Math.max(...xs), Math.min(...ups), Math.max(...ups)];
    const d = one.turn.some(Boolean) ? around(corners) : upright(one);
    let to = out.length - 1;
    while (to >= 0 && out[to]!.colour !== one.colour && !out[to]!.boxes.some((each) => over(each, box))) to--;
    const same = out[to];
    if (same && same.colour === one.colour && !same.boxes.some((each) => over(each, box))) {
      same.d += d;
      same.boxes.push(box);
    } else out.push({ d, colour: one.colour, boxes: [box] });
  }
  known.set(solids, out);
  return out;
}
/** Where to look so that a thing fills its picture, for `viewBox`. The small ones stay somewhat smaller. */
export function frameOf(solids: readonly Solid[], tall = 1): string {
  const corners = sides(solids, true, 20).flatMap((side) => side.corners);
  const reach = (pick: (corner: P) => number) => [Math.min(...corners.map(pick)), Math.max(...corners.map(pick))] as const;
  const [[left, right], [, top]] = [reach(([x]) => x), reach(([, up]) => up * tall)];
  const wide = Math.max(right - left, top, 70) * 1.12;
  return [(left + right) / 2 - wide / 2, -(top + wide) / 2, wide, wide].map(near).join(" ");
}
function upright({ solid, at: [x, up], size: [wide, tall] }: Solid): string {
  const [left, right, foot, top, middle, w] = [near(x - wide / 2), near(x + wide / 2), near(-up), near(-up - tall), near(x), near(wide / 2)];
  if (solid === "cone") return `M${left} ${foot}Q${middle} ${near(foot + w * 0.3)} ${right} ${foot}L${middle} ${top}z`;
  if (solid === "dome") return `M${left} ${foot}A${w} ${near(tall)} 0 0 1 ${right} ${foot}z`;
  if (solid === "ball") return `M${left} ${near(foot - tall / 2)}a${w} ${near(tall / 2)} 0 1 0 ${near(wide)} 0a${w} ${near(tall / 2)} 0 1 0 ${near(-wide)} 0z`;
  if (solid === "roof") return `M${left} ${foot}L${near(x - wide * 0.34)} ${top}H${near(x + wide * 0.34)}L${right} ${foot}z`;
  return `M${left} ${foot}V${top}H${right}V${foot}z`;
}
/** The line around all of these points, seen from the front. Every solid bulges outwards, so it is its outline. */
export function around(corners: readonly P[]): string {
  const all = corners.map(([x, up]) => [near(x), near(-up)] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (from: typeof all) => {
    const line: (readonly [number, number])[] = [];
    for (const c of from) {
      for (let [a, b] = line.slice(-2); a && b && (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) <= 0; [a, b] = line.slice(-2)) line.pop();
      line.push(c);
    }
    return line.slice(0, -1);
  };
  return `M${[...half(all), ...half([...all].reverse())].map((one) => one.join(" ")).join("L")}z`;
}
