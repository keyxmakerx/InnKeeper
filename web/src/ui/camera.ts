import type { Spot } from "./map";

/** How the map in three dimensions is looked at. The drawing itself, `solid.ts`, is only fetched once somebody wants it. */
export type Camera = {
  /** What it looks at. */
  middle: Spot;
  /** Pixels for one step, at the middle. */
  scale: number;
  /** Turned by, in radians. */
  turn: number;
  width: number;
  height: number;
};

/** How far down it looks, and how strongly far things shrink. */
const pitch = (47 * Math.PI) / 180;
export const [down, flat] = [Math.sin(pitch), Math.cos(pitch)];
const lens = 1.9;
export const near = 0.3;

export const measures = ({ scale, turn, width, height }: Camera) => {
  const focus = Math.max(width, height) * lens;
  return { focus, far: focus / scale, cos: Math.cos(turn), sin: Math.sin(turn) };
};

/** Where a point of the ground, or above it, is on the screen. */
export function toScreen(camera: Camera, { x, y }: Spot, high = 0): Spot & { depth: number } {
  const { focus, far, cos, sin } = measures(camera);
  const [dx, dy] = [x - camera.middle.x, y - camera.middle.y];
  const across = dx * cos + dy * sin;
  const toward = -dx * sin + dy * cos;
  const depth = Math.max(near, far - toward * flat - high * down);
  return { x: camera.width / 2 + (focus * across) / depth, y: camera.height / 2 - (focus * (high * flat - toward * down)) / depth, depth };
}
/** And back: which point of the ground is under a finger. */
export function toGround(camera: Camera, at: Spot): Spot {
  const { focus, far, cos, sin } = measures(camera);
  const up = Math.min((camera.height / 2 - at.y) / focus, (down / flat) * 0.8);
  const toward = (up * far) / (up * flat - down);
  const across = ((at.x - camera.width / 2) / focus) * (far - toward * flat);
  return { x: camera.middle.x + across * cos - toward * sin, y: camera.middle.y + across * sin + toward * cos };
}
/** How high one step of a raised part is. */
export const rise = 0.05;

/** The thing under a finger: the nearest one whose foot or body is no more than this many pixels away. */
export function under<T extends Spot>(things: readonly T[], at: Spot, place: (thing: T) => Spot, reach = 24): T | undefined {
  let [best, least]: [T | undefined, number] = [undefined, reach];
  for (const one of things) {
    const { x, y } = place(one);
    const far = Math.hypot(x - at.x, y - at.y);
    if (far <= least) [best, least] = [one, far];
  }
  return best;
}
