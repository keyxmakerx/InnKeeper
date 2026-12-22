import type { Paint } from "./map-themes";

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

const part = (solid: Solid["solid"], at: Solid["at"], size: Solid["size"], colour: keyof Paint, main = false): Solid => ({ solid, at, size, turn: [0, 0, 0], colour, main });

/** A thing is made once, and every look of the map draws it from that. */
export const recipes = {
  leafy: [
    part("cylinder", [0, 0, 0], [15, 47, 15], "trunk"),
    part("cone", [0, 30, 0], [90, 90, 90], "dark", true),
    part("cone", [0, 70, 0], [70, 83, 70], "leaf", true),
  ],
  house: [
    part("block", [0, 0, 0], [100, 50, 73], "wall", true),
    part("roof", [0, 47, 0], [117, 40, 90], "roof", true),
    part("block", [27, 60, -7], [12, 40, 12], "stone"),
    part("block", [0, 0, 37], [17, 30, 1], "trunk"),
    part("block", [-30, 18, 37], [15, 15, 1], "lamp"),
    part("block", [30, 18, 37], [15, 15, 1], "lamp"),
  ],
  lamp: [
    part("cylinder", [0, 0, 0], [23, 10, 23], "trunk"),
    part("cylinder", [0, 10, 0], [9, 90, 9], "trunk", true),
    part("ball", [0, 97, 0], [28, 28, 28], "lamp", true),
    part("cone", [0, 120, 0], [37, 15, 37], "trunk"),
  ],
} satisfies Record<string, readonly Solid[]>;
export type RecipeId = keyof typeof recipes;

type P = readonly [number, number, number];
type Side = { corners: P[]; colour: string };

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

function turned(degrees: Solid["turn"], [x, up, front]: P): (corner: P) => P {
  const [a, b, c] = degrees.map((one) => (one * Math.PI) / 180) as [number, number, number];
  return ([u, v, w]) => {
    [v, w] = [v * Math.cos(a) - w * Math.sin(a), v * Math.sin(a) + w * Math.cos(a)];
    [u, w] = [u * Math.cos(b) + w * Math.sin(b), w * Math.cos(b) - u * Math.sin(b)];
    [u, v] = [u * Math.cos(c) - v * Math.sin(c), u * Math.sin(c) + v * Math.cos(c)];
    return [u + x, v + up, w + front];
  };
}

const near = (value: number) => Math.round(value * 10) / 10;
/** Seen from the front and flat, as paths. What is behind comes first. */
export function flat(solids: readonly Solid[]): { d: string; colour: string }[] {
  return [...solids]
    .sort((a, b) => a.at[2] + a.size[2] / 2 - (b.at[2] + b.size[2] / 2))
    .map((one) => ({ d: one.turn.some(Boolean) ? around(sides([one], true, 20).flatMap(({ corners }) => corners)) : upright(one), colour: one.colour }));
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
function around(corners: readonly P[]): string {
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
