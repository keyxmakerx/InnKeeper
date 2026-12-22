import dungeonSmall from "./scenes/dungeon-small.webp";
import dungeon from "./scenes/dungeon.webp";
import hallSmall from "./scenes/hall-small.webp";
import hall from "./scenes/hall.webp";
import innSmall from "./scenes/inn-small.webp";
import inn from "./scenes/inn.webp";
import kissSmall from "./scenes/kiss-small.webp";
import kiss from "./scenes/kiss.webp";

// The pictures were painted by Gemini for InnKeeper, everyone in them is made up.

/** One thing in a picture that moves. Places and sizes are parts of the picture, from its top left. */
export type Moving = readonly [
  x: number, y: number, width: number, height: number, kind: number, strength: number, extra: number,
];
type Area = readonly [x: number, y: number, width: number, height: number];

export type Scene = {
  name: string;
  src: string;
  small: string;
  /** What stays in view when the sides are cut off, from 0 to 1. */
  focus: number;
  snow?: number;
  dust?: number;
  /** Sparks rise out of it. */
  embers?: Area;
  fog?: Area;
  /** At most `MOST_MOVING`. */
  parts: readonly Moving[];
};

export const MOST_MOVING = 18;

type Kind = (x: number, y: number, width: number, height: number, strength?: number) => Moving;
const kind =
  (number: number, extra = 0): Kind =>
  (x, y, width, height, strength = 1) => [x, y, width, height, number, strength, extra];

const light = (x: number, y: number, width: number, height: number, strength = 0.5, speed = 5): Moving => [
  x, y, width, height, 1, strength, speed,
];
const flame = kind(2);
/** A fire behind something dark, such as a grate, which has to stay still. */
const hearth = kind(2, 1);
const smoke = kind(3);
const breath = kind(4);
/** Moves a little against what is behind it. */
const near = kind(5);
const cloth = kind(6);

export const scenes: readonly Scene[] = [
  {
    name: "The inn in the snow",
    src: inn,
    small: innSmall,
    focus: 0.42,
    snow: 1,
    parts: [
      light(0.535, 0.44, 0.16, 0.17, 0.75), light(0.49, 0.62, 0.17, 0.24, 0.4, 3), light(0.48, 0.1, 0.05, 0.07, 0.5, 2),
      light(0.35, 0.54, 0.05, 0.07, 0.6, 2.6), light(0.6, 0.57, 0.06, 0.05, 0.6, 3), light(0.72, 0.44, 0.04, 0.06, 0.6, 2.2),
      smoke(0.69, 0.06, 0.12, 0.1), smoke(0.76, 0.14, 0.09, 0.08),
      cloth(0.65, 0.74, 0.05, 0.06, 0.7), cloth(0.1, 0.35, 0.16, 0.2, 0.5), cloth(0.25, 0.78, 0.2, 0.14, 0.5),
      near(0.05, 0.5, 0.35, 0.8, 1.6), near(0.62, 0.7, 0.08, 0.14, 0.6),
    ],
  },
  {
    name: "By the fire",
    src: hall,
    small: hallSmall,
    focus: 0.42,
    embers: [0.12, 0.62, 0.16, 0.5],
    dust: 1,
    parts: [
      hearth(0.112, 0.565, 0.078, 0.125, 0.8), light(0.13, 0.62, 0.34, 0.36, 0.6), light(0.13, 0.62, 0.7, 0.6, 0.22, 4),
      flame(0.112, 0.255, 0.012, 0.025), flame(0.293, 0.31, 0.012, 0.022), light(0.11, 0.26, 0.09, 0.1, 0.5), light(0.293, 0.31, 0.06, 0.08, 0.5),
      light(0.605, 0.22, 0.16, 0.13, 0.4, 4), light(0.39, 0.22, 0.06, 0.08, 0.4, 3), light(0.93, 0.33, 0.07, 0.1, 0.5), light(0.733, 0.33, 0.05, 0.08, 0.5),
      flame(0.55, 0.225, 0.01, 0.018), flame(0.669, 0.225, 0.01, 0.018), flame(0.932, 0.325, 0.012, 0.022),
      breath(0.2, 0.83, 0.13, 0.09), near(0.25, 0.85, 0.32, 0.2, 1),
    ],
  },
  {
    name: "Snow on the balcony",
    src: kiss,
    small: kissSmall,
    focus: 0.3,
    snow: 0.6,
    parts: [
      light(0.145, 0.21, 0.17, 0.2, 0.55, 4), light(0.69, 0.26, 0.15, 0.17, 0.55, 4), light(0.61, 0.36, 0.06, 0.08, 0.5, 5), light(0.15, 0.37, 0.05, 0.07, 0.5, 5),
      light(0.7, 0.65, 0.16, 0.07, 0.35, 6), light(0.9, 0.7, 0.13, 0.06, 0.35, 6),
      flame(0.143, 0.215, 0.014, 0.035, 0.8), flame(0.69, 0.265, 0.014, 0.035, 0.8),
      breath(0.33, 0.6, 0.17, 0.2, 0.7), cloth(0.19, 0.7, 0.08, 0.2, 0.5), cloth(0.44, 0.8, 0.08, 0.1, 0.4),
      near(0.33, 0.55, 0.24, 0.55, 1.1), near(0.4, 0.95, 0.6, 0.15, 1.1),
    ],
  },
  {
    name: "Under the mountain",
    src: dungeon,
    small: dungeonSmall,
    focus: 0.55,
    embers: [0.4, 0.44, 0.1, 0.4],
    fog: [0.82, 0.8, 0.26, 0.3],
    parts: [
      flame(0.398, 0.44, 0.022, 0.05), light(0.398, 0.46, 0.28, 0.34, 0.6), light(0.35, 0.7, 0.35, 0.3, 0.25, 5),
      flame(0.143, 0.315, 0.018, 0.04), light(0.143, 0.32, 0.14, 0.2, 0.55), flame(0.394, 0.355, 0.012, 0.03),
      flame(0.541, 0.378, 0.012, 0.03), light(0.541, 0.38, 0.07, 0.12, 0.6), flame(0.645, 0.4, 0.009, 0.02), light(0.645, 0.4, 0.04, 0.07, 0.6),
      flame(0.971, 0.373, 0.013, 0.032), light(0.971, 0.38, 0.07, 0.12, 0.6),
      light(0.875, 0.35, 0.16, 0.26, 0.7, 0.7), breath(0.88, 0.46, 0.07, 0.06, 1.6),
      cloth(0.17, 0.66, 0.05, 0.1, 0.8), near(0.3, 0.72, 0.36, 0.3, 1.1),
    ],
  },
];
