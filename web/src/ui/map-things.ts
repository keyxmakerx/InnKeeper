import type { Paint } from "./map-themes";

/**
 * A thing is made once, out of a few solid shapes, and every look of the map
 * draws it from that. One step of the map is 1. The front is where y is large.
 */
export type Part = {
  form: "block" | "cylinder" | "cone" | "dome" | "ball" | "roof";
  /** The middle of its foot: to the right, to the front, up. */
  at: readonly [number, number, number];
  /** Wide, deep, high. */
  size: readonly [number, number, number];
  /** Colours by what they are, so that a theme can change them. */
  role: keyof Paint;
  /** Plain three dimensions show only these. */
  main?: boolean;
};
export type Recipe = { name: string; parts: readonly Part[] };

export const recipes = {
  leafy: {
    name: "Tree",
    parts: [
      { form: "cylinder", at: [0, 0, 0], size: [0.045, 0.045, 0.14], role: "trunk" },
      { form: "cone", at: [0, 0, 0.09], size: [0.27, 0.27, 0.27], role: "dark", main: true },
      { form: "cone", at: [0, 0, 0.21], size: [0.21, 0.21, 0.25], role: "leaf", main: true },
    ],
  },
  house: {
    name: "House",
    parts: [
      { form: "block", at: [0, 0, 0], size: [0.3, 0.22, 0.15], role: "wall", main: true },
      { form: "roof", at: [0, 0, 0.14], size: [0.35, 0.27, 0.12], role: "roof", main: true },
      { form: "block", at: [0.08, -0.02, 0.18], size: [0.035, 0.035, 0.12], role: "stone" },
      { form: "block", at: [0, 0.111, 0], size: [0.05, 0.004, 0.09], role: "trunk" },
      { form: "block", at: [-0.09, 0.111, 0.055], size: [0.045, 0.004, 0.045], role: "lamp" },
      { form: "block", at: [0.09, 0.111, 0.055], size: [0.045, 0.004, 0.045], role: "lamp" },
    ],
  },
  lamp: {
    name: "Street lamp",
    parts: [
      { form: "cylinder", at: [0, 0, 0], size: [0.07, 0.07, 0.03], role: "trunk" },
      { form: "cylinder", at: [0, 0, 0.03], size: [0.026, 0.026, 0.27], role: "trunk", main: true },
      { form: "ball", at: [0, 0, 0.29], size: [0.085, 0.085, 0.085], role: "lamp", main: true },
      { form: "cone", at: [0, 0, 0.36], size: [0.11, 0.11, 0.045], role: "trunk" },
    ],
  },
} satisfies Record<string, Recipe>;
export type RecipeId = keyof typeof recipes;

const near = (value: number) => Math.round(value * 1000) / 10;
/** Seen from the front, flat, as a path on a grid of a hundred to a step. What is behind comes first. */
export function flat({ parts }: Recipe): { d: string; role: keyof Paint }[] {
  return [...parts]
    .sort((a, b) => a.at[1] + a.size[1] / 2 - (b.at[1] + b.size[1] / 2))
    .map(({ form, at: [x, , z], size: [wide, , high], role }) => {
      const [left, right, foot, top, middle] = [near(x - wide / 2), near(x + wide / 2), near(-z), near(-z - high), near(x)];
      const [w, h] = [near(wide / 2), near(high)];
      const d = {
        block: `M${left} ${foot}V${top}H${right}V${foot}z`,
        cylinder: `M${left} ${foot}V${top}H${right}V${foot}z`,
        cone: `M${left} ${foot}Q${middle} ${foot + w * 0.3} ${right} ${foot}L${middle} ${top}z`,
        dome: `M${left} ${foot}A${w} ${h} 0 0 1 ${right} ${foot}z`,
        ball: `M${left} ${foot - h / 2}a${w} ${h / 2} 0 1 0 ${w * 2} 0a${w} ${h / 2} 0 1 0 ${-w * 2} 0z`,
        roof: `M${left} ${foot}L${near(x - wide * 0.34)} ${top}H${near(x + wide * 0.34)}L${right} ${foot}z`,
      }[form];
      return { d, role };
    });
}

type P = readonly [number, number, number];
/** Its sides, each with its corners in order and a colour by name. */
export function sides({ parts }: Recipe, rich: boolean): { corners: P[]; role: keyof Paint }[] {
  const out: { corners: P[]; role: keyof Paint }[] = [];
  for (const { form, at: [x, y, z], size: [wide, deep, high], role, main } of parts) {
    if (!rich && !main) continue;
    const add = (...corners: P[]) => out.push({ corners, role });
    const [w, d] = [wide / 2, deep / 2];
    if (form === "block") {
      const ring = (h: number): P[] => [[x - w, y - d, h], [x + w, y - d, h], [x + w, y + d, h], [x - w, y + d, h]];
      const [low, top] = [ring(z), ring(z + high)];
      for (let i = 0; i < 4; i++) add(low[i]!, low[(i + 1) % 4]!, top[(i + 1) % 4]!, top[i]!);
      add(...top);
      continue;
    }
    if (form === "roof") {
      const top = z + high;
      add([x - w, y + d, z], [x + w, y + d, z], [x + w, y, top], [x - w, y, top]);
      add([x + w, y - d, z], [x - w, y - d, z], [x - w, y, top], [x + w, y, top]);
      add([x + w, y + d, z], [x + w, y - d, z], [x + w, y, top]);
      add([x - w, y - d, z], [x - w, y + d, z], [x - w, y, top]);
      continue;
    }
    // Round ones: rings from the foot to the top, each with its height and how wide it is there.
    const round = rich ? 9 : 7;
    const bow = (from: number): [number, number][] => Array.from({ length: 5 }, (_, i) => { const turn = from + ((Math.PI / 2 - from) * i) / 4; return [Math.sin(turn), Math.cos(turn)]; });
    const rings: [number, number][] = form === "cylinder" ? [[0, 1], [1, 1]] : form === "cone" ? [[0, 1], [1, 0]] : form === "dome" ? bow(0) : bow(-Math.PI / 2).map(([h, r]) => [(h + 1) / 2, r]);
    const ring = ([h, r]: [number, number]): P[] => Array.from({ length: round }, (_, i) => [x + w * r * Math.cos((i * 2 * Math.PI) / round), y + d * r * Math.sin((i * 2 * Math.PI) / round), z + h * high]);
    for (let at = 1; at < rings.length; at++) {
      const [low, top] = [ring(rings[at - 1]!), ring(rings[at]!)];
      for (let i = 0; i < round; i++) {
        const next = (i + 1) % round;
        if (rings[at]![1] < 0.001) add(low[i]!, low[next]!, top[0]!);
        else if (rings[at - 1]![1] < 0.001) add(low[0]!, top[next]!, top[i]!);
        else add(low[i]!, low[next]!, top[next]!, top[i]!);
      }
    }
    if (form === "cylinder") add(...ring([1, 1]));
  }
  return out;
}
