import { blend, type MapTheme, paintIn, themes } from "./map-themes";
import { type Painted, type Room, type Scenery, type Spot, type Stairs, walls } from "./map";

/**
 * The map in three dimensions, drawn by a few hundred lines of our own: no
 * library, one draw call, and nothing at all while nothing moves.
 */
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
export type Building = "house" | "tower" | "open";

/** How far down it looks, and how strongly far things shrink. */
const pitch = (47 * Math.PI) / 180;
const [down, flat] = [Math.sin(pitch), Math.cos(pitch)];
const lens = 1.9;
const near = 0.3;

const measures = ({ scale, turn, width, height }: Camera) => {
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

type Rgb = readonly [number, number, number];
const hex = (text: string): Rgb => [0, 2, 4].map((at) => parseInt(text.slice(at, at + 2), 16) / 255) as unknown as Rgb;
/** The colours of a theme as numbers, with those that only three dimensions need. */
function coloursOf(theme: MapTheme, dark: boolean) {
  const all = dark ? theme.night : theme.day;
  return {
    ...(Object.fromEntries(Object.entries(all).map(([name, colour]) => [name, hex(colour.slice(1))])) as Record<keyof typeof all, Rgb>),
    room: hex(blend(all.land, all.wall, 0.5).slice(1)),
    side: hex(blend(all.shore, "#000000", 0.22).slice(1)),
    shade: hex(blend(all.land, all.shore, 0.55).slice(1)),
  };
}

export type World = {
  places: readonly (Spot & { id: string; building: Building; loose?: boolean; now?: boolean })[];
  /** Points along each way. */
  ways: readonly (readonly Spot[])[];
  scenery: readonly Scenery[];
  painted?: readonly Painted[];
  /** Roofs, trunks and windows. Otherwise one shape in one colour for each thing. */
  rich?: boolean;
  theme?: MapTheme;
  /** The assistant's draft shows in the colour of the lamp. */
  proposed?: Readonly<Record<string, string>>;
  /** Inside a building: the floor that is looked at, and faint outlines of the one below it. */
  rooms?: readonly Room[];
  /** `up` where they lead to a floor above this one. */
  stairs?: readonly (Stairs & { up: boolean })[];
  below?: readonly Room[];
};
/** How high one step of a raised part is. */
export const rise = 0.05;

/** Everything as triangles: place, direction and colour, nine numbers for each corner. */
export function shape({ places, ways, scenery, rooms, stairs = [], below = [], rich = false, proposed = {}, painted = [], theme = themes.plain }: World, dark: boolean): Float32Array<ArrayBuffer> {
  const paint = coloursOf(theme, dark);
  const out: number[] = [];
  type P = readonly [number, number, number];
  /** Mixed into every colour while something of a draft is drawn. */
  let soft: Rgb | undefined;
  const drafts = (id: string) => (soft = proposed[id] === "gone" ? paint.back : proposed[id] ? paint.lamp : undefined);
  const face = (corners: readonly P[], colour: Rgb) => {
    const [a, b, c] = corners as [P, P, P];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
    const long = Math.hypot(...n) || 1;
    const shown = soft ? colour.map((part, index) => part * 0.4 + soft![index]! * 0.6) : colour;
    for (let at = 2; at < corners.length; at++) for (const p of [a, corners[at - 1]!, corners[at]!]) out.push(...p, n[0] / long, n[1] / long, n[2] / long, ...shown);
  };
  /** A prism or a cone with this many sides. Its height is the third number. */
  const solid = (x: number, y: number, low: number, high: number, wide: number, top: number, sides: number, colour: Rgb, cap = colour, turn = 0, deep = 1) => {
    const ring = (r: number, h: number): P[] => Array.from({ length: sides }, (_, i) => [x + r * Math.cos(turn + (i * 2 * Math.PI) / sides), y + r * deep * Math.sin(turn + (i * 2 * Math.PI) / sides), h]);
    const [under, over] = [ring(wide, low), ring(top, high)];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      face(top ? [under[i]!, under[j]!, over[j]!, over[i]!] : [under[i]!, under[j]!, [x, y, high]], colour);
    }
    if (top) face(over, cap);
  };
  // A large map is drawn with fewer corners, or an older phone could not turn it.
  const large = places.length + scenery.length > 150;
  const plain = !rich || large;
  const shade = (x: number, y: number, wide: number) => {
    if (!plain) solid(x, y, 0, 0.004, wide, wide, 14, paint.shade);
  };
  /** A box from one corner to the other. */
  const box = (x: number, y: number, wide: number, deep: number, low: number, high: number, colour: Rgb, cap = colour) => {
    const ring = (h: number): P[] => [[x, y, h], [x + wide, y, h], [x + wide, y + deep, h], [x, y + deep, h]];
    const [under, over] = [ring(low), ring(high)];
    for (let i = 0; i < 4; i++) face([under[i]!, under[(i + 1) % 4]!, over[(i + 1) % 4]!, over[i]!], colour);
    face(over, cap);
  };
  const line = (a: Spot, b: Spot, thick: number, low: number, high: number, colour: Rgb, cap = colour) =>
    box(Math.min(a.x, b.x) - thick / 2, Math.min(a.y, b.y) - thick / 2, Math.abs(a.x - b.x) + thick, Math.abs(a.y - b.y) + thick, low, high, colour, cap);

  if (rooms) {
    const faint = paint.back.map((part, index) => part * 0.72 + paint.side[index]! * 0.28) as unknown as Rgb;
    for (const one of below) if (one.high === undefined) for (const [a, b] of walls({ ...one, doors: [] })) line(a, b, 0.025, -0.624, -0.62, faint);
    for (const one of rooms) {
      drafts(one.id);
      if (one.high === undefined) {
        box(one.x, one.y, one.wide, one.deep, -0.12, 0, paint.side, one.place ? paint.room : paint.shade);
        for (const [a, b] of walls(one)) line(a, b, 0.05, 0, 0.17, paint.wall, paint.side);
      } else if (one.high > 0) box(one.x + 0.03, one.y + 0.03, one.wide - 0.06, one.deep - 0.06, 0, one.high * rise, paint.trunk, paint.way);
      // A hole would need a floor with a gap, so what is sunk is dark with a low rim.
      else if (one.high < 0) box(one.x + 0.03, one.y + 0.03, one.wide - 0.06, one.deep - 0.06, 0, 0.004, paint.side, paint.side);
    }
    for (const { id, x, y, up } of stairs) {
      drafts(id);
      if (up) for (let i = 0; i < 5; i++) box(x - 0.2 + i * 0.08, y - 0.13, 0.08, 0.26, 0, 0.05 + i * 0.05, paint.stone);
      else for (let i = 0; i < 5; i++) box(x - 0.2 + i * 0.08, y - 0.13, 0.07, 0.26, 0, 0.005, i % 2 ? paint.side : paint.trunk);
    }
    return new Float32Array(out);
  }
  /** A dome, out of rings. */
  const dome = (x: number, y: number, wide: number, high: number, colour: Rgb) => {
    const rings = large ? 2 : 4;
    for (let i = 0; i < rings; i++) {
      const [a, b] = [(i * Math.PI) / 2 / rings, ((i + 1) * Math.PI) / 2 / rings];
      solid(x, y, high * Math.sin(a), high * Math.sin(b), wide * Math.cos(a), i === rings - 1 ? 0 : wide * Math.cos(b), large ? 7 : 16, colour);
    }
  };
  const house = (x: number, y: number, size: number, turn: number, one = false) => {
    shade(x + size * 0.12, y + size * 0.16, size * 0.92);
    if (theme.house === "dome") return dome(x, y, size * 0.62, size * 0.85, one ? paint.roof : paint.wall);
    if (theme.house === "block") {
      const tall = size * (one ? 2.1 : 1.5 + ((Math.abs(x * 7 + y * 13) * 10) % 10) / 6);
      box(x - size * 0.5, y - size * 0.42, size, size * 0.84, 0, tall, one ? paint.roof : paint.wall);
      if (!plain) for (let h = 0.12; h < tall - 0.06; h += 0.11) for (const u of [-0.3, 0, 0.3]) face([[x + (u - 0.09) * size, y + size * 0.43, h], [x + (u + 0.09) * size, y + size * 0.43, h], [x + (u + 0.09) * size, y + size * 0.43, h + 0.05], [x + (u - 0.09) * size, y + size * 0.43, h + 0.05]], paint.lamp);
      return;
    }
    if (theme.house === "flat") {
      box(x - size * 0.7, y - size * 0.5, size * 1.4, size, 0, size * 0.6, paint.wall, one ? paint.roof : paint.wall);
      if (!plain) box(x - size * 0.45, y - size * 0.4, size * 0.7, size * 0.6, size * 0.6, size * 1.05, paint.wall, paint.roof);
      return;
    }
    if (plain) return box(x - size * 0.6, y - size * 0.45, size * 1.2, size * 0.9, 0, size * 0.85, one ? paint.roof : paint.wall);
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const at = (u: number, v: number, h: number): P => [x + (u * c - v * s) * size, y + (u * s + v * c) * size, h * size];
    const [w, d, h, r] = [0.62, 0.44, 0.55, 1.02];
    const walls: [number, number][] = [[-w, -d], [w, -d], [w, d], [-w, d]];
    walls.forEach(([u, v], i) => {
      const [p, q] = walls[(i + 1) % 4]!;
      face([at(u, v, 0), at(p, q, 0), at(p, q, h), at(u, v, h)], paint.wall);
    });
    face([at(w, -d, h), at(w, d, h), at(w, 0, r)], paint.wall);
    face([at(-w, d, h), at(-w, -d, h), at(-w, 0, r)], paint.wall);
    const [e, o] = [w + 0.09, d + 0.1];
    face([at(-e, o, h - 0.1), at(e, o, h - 0.1), at(e, 0, r + 0.03), at(-e, 0, r + 0.03)], paint.roof);
    face([at(e, -o, h - 0.1), at(-e, -o, h - 0.1), at(-e, 0, r + 0.03), at(e, 0, r + 0.03)], paint.roof);
    // A door and two lit windows on the front.
    const patch = (u: number, low: number, wide: number, high: number, colour: Rgb) => face([at(u - wide, d + 0.01, low), at(u + wide, d + 0.01, low), at(u + wide, d + 0.01, high), at(u - wide, d + 0.01, high)], colour);
    patch(0, 0, 0.1, 0.36, paint.trunk);
    for (const u of [-0.36, 0.36]) patch(u, 0.2, 0.09, 0.4, paint.lamp);
  };

  // The land: a disc under each place and a dam under each way, all as high as each other.
  const disc = (x: number, y: number, wide: number, sides: number) => {
    // The side ends a little lower, or it would show through the land next to it.
    solid(x, y, -0.2, -0.006, wide * 1.08, wide * 1.002, sides, paint.side, paint.land);
    face(Array.from({ length: sides }, (_, i): P => [x + wide * Math.cos((i * 2 * Math.PI) / sides), y + wide * Math.sin((i * 2 * Math.PI) / sides), 0]), paint.land);
  };
  for (const { x, y } of places) disc(x, y, 0.56, large ? 10 : 24);
  for (const { x, y } of scenery) disc(x, y, 0.4, large ? 7 : 16);
  for (const way of ways) {
    way.forEach((spot, index) => {
      if (index % (large ? 4 : 2) === 1) disc(spot.x, spot.y, 0.33, large ? 6 : 14);
      if (!large || index % 2) solid(spot.x, spot.y, 0, 0.012, 0.035, 0.035, large ? 4 : 6, paint.way);
    });
  }
  // Flat, each a hair above the one before it.
  painted.forEach((one, layer) => {
    const colour = hex(paintIn(theme, dark, one).slice(1));
    const high = 0.003 + layer * 0.0006;
    for (const { x, y } of one.line) {
      if (one.ground) disc(x, y, one.wide / 2 + 0.08, 10);
      face(Array.from({ length: 12 }, (_, i): P => [x + (one.wide / 2) * Math.cos((i * Math.PI) / 6), y + (one.wide / 2) * Math.sin((i * Math.PI) / 6), high]), colour);
    }
  });
  for (const one of places) {
    drafts(one.id);
    if (one.loose) continue;
    // Behind its sign, so that people stand before it.
    if (one.building === "house") house(one.x, one.y - 0.12, 0.34, 0, true);
    if (one.building === "tower") {
      shade(one.x + 0.05, one.y - 0.04, 0.24);
      solid(one.x, one.y - 0.12, 0, 0.52, 0.17, 0.15, 10, paint.stone);
      if (!plain) solid(one.x, one.y - 0.12, 0.52, 0.82, 0.21, 0, 10, paint.roof);
    }
    if (one.building === "open" && !plain) for (let i = 0; i < 7; i++) solid(one.x + 0.36 * Math.cos((i * 2 * Math.PI) / 7 + 0.4), one.y + 0.32 * Math.sin((i * 2 * Math.PI) / 7 + 0.4), 0, 0.09, 0.05, 0.035, 5, paint.stone);
  }
  for (const { kind, x, y, id } of scenery) {
    drafts(id);
    const luck = [...id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 997, 7) / 997;
    if (kind === "trees") {
      for (const [u, v, size] of [[-0.14, -0.06, 1], [0.13, -0.1, 0.8], [0.02, 0.13, 0.9]] as const) {
        const tall = size * (0.85 + luck * 0.3);
        shade(x + u + 0.03, y + v + 0.04, 0.13 * tall);
        if (theme.tree === "round" || theme.tree === "glass") {
          solid(x + u, y + v, 0, 0.16 * tall, 0.02, 0.02, 5, paint.trunk);
          for (const [low, high, wide, top] of [[0.13, 0.22, 0.06, 0.12], [0.22, 0.32, 0.12, 0.11], [0.32, 0.4, 0.11, 0]] as const) solid(x + u, y + v, low * tall, high * tall, wide * tall, top * tall, large ? 5 : 10, paint.leaf);
          continue;
        }
        if (theme.tree === "palm") {
          solid(x + u, y + v, 0, 0.36 * tall, 0.028, 0.02, 5, paint.trunk);
          for (let i = 0; i < 6; i++) {
            const [c, s] = [Math.cos(i * 1.047 + luck * 6), Math.sin(i * 1.047 + luck * 6)];
            const tip = (long: number, wide: number, h: number): P => [x + u + c * long - s * wide, y + v + s * long + c * wide, h * tall];
            face([tip(0, 0, 0.37), tip(0.1, -0.035, 0.4), tip(0.21, 0, 0.27), tip(0.1, 0.035, 0.4)], i % 2 ? paint.leaf : paint.dark);
          }
          continue;
        }
        if (theme.tree === "cactus") {
          solid(x + u, y + v, 0, 0.32 * tall, 0.045, 0.04, 7, paint.dark);
          for (const way of [-1, 1]) solid(x + u + way * 0.075, y + v, 0.12, 0.24 * tall, 0.028, 0.026, 6, paint.dark);
          continue;
        }
        if (theme.tree === "coral") {
          for (const [a, b] of [[0, 0], [0.06, 0.03], [-0.05, 0.05]] as const) solid(x + u + a, y + v + b, 0, (0.3 - Math.abs(a)) * tall, 0.02, 0.05, 6, a ? paint.dark : paint.leaf);
          continue;
        }
        if (plain) {
          solid(x + u, y + v, 0, 0.5 * tall, 0.15 * tall, 0, large ? 5 : 12, paint.dark);
          continue;
        }
        solid(x + u, y + v, 0, 0.1, 0.03, 0.03, 5, paint.trunk);
        solid(x + u, y + v, 0.08, 0.34 * tall, 0.15 * tall, 0.05, 7, paint.dark, paint.dark, luck * 3);
        solid(x + u, y + v, 0.24 * tall, 0.52 * tall, 0.11 * tall, 0, 7, paint.leaf, paint.leaf, luck * 5);
      }
    } else if (kind === "hill") {
      if (plain) {
        dome(x, y, 0.36, 0.3, paint.hill);
        continue;
      }
      solid(x, y, 0, 0.2, 0.36, 0.22, 11, paint.hill, paint.hill, luck * 6, 0.85);
      solid(x + 0.03, y - 0.02, 0.18, 0.36, 0.23, 0.05, 9, paint.hill, paint.hill, luck * 4);
    } else if (kind === "water") {
      solid(x, y, 0, 0.006, 0.36, 0.35, 20, paint.water, paint.water, 0, 0.75);
    } else if (kind === "fire") {
      solid(x, y, 0, 0.03, 0.12, 0.12, 8, paint.stone);
      solid(x, y, 0.03, 0.2, 0.07, 0, 6, paint.lamp);
    } else if (kind === "well") {
      solid(x, y, 0, 0.12, 0.11, 0.11, 12, paint.stone, paint.water);
      if (!plain) solid(x, y, 0.24, 0.34, 0.15, 0, 4, paint.roof, paint.roof, Math.PI / 4);
    } else if (kind === "boat") {
      solid(x, y, 0, 0.09, 0.13, 0.2, 10, paint.trunk, paint.way, 0, 0.5);
      if (!plain) solid(x, y, 0.09, 0.36, 0.09, 0, 3, paint.wall);
    } else house(x, y, 0.19, luck * 1.2 - 0.6);
  }
  return new Float32Array(out);
}

const vertex = `#version 300 es
in vec3 place; in vec3 side; in vec3 colour;
uniform vec4 turned; uniform vec4 seen; uniform vec2 middle; uniform vec3 lamp;
out vec3 paint; out float fog;
void main() {
  vec2 d = place.xy - middle;
  float across = d.x * turned.x + d.y * turned.y;
  float toward = -d.x * turned.y + d.y * turned.x;
  float depth = seen.y - toward * turned.w - place.z * turned.z;
  float up = place.z * turned.w - toward * turned.z;
  float n = ${near.toFixed(1)}; float f = seen.y * 4.0;
  gl_Position = vec4(2.0 * seen.x * across / seen.z, 2.0 * seen.x * up / seen.w, (depth * (f + n) - 2.0 * f * n) / (f - n), depth);
  float sun = 0.72 + 0.34 * max(0.0, dot(side, normalize(vec3(-0.5, 0.35, 0.8))));
  float glow = lamp.z * exp(-dot(place.xy - lamp.xy, place.xy - lamp.xy) * 1.6);
  paint = colour * sun + colour * vec3(1.0, 0.78, 0.45) * glow;
  fog = smoothstep(seen.y * 1.12, seen.y * 1.75, depth);
}`;
const fragment = `#version 300 es
precision mediump float;
in vec3 paint; in float fog; uniform vec3 sky; out vec4 colour;
void main() { colour = vec4(mix(paint, sky, fog), 1.0); }`;

export type Solid = { build: (world: World, dark: boolean) => void; draw: (camera: Camera, lamp?: Spot) => void; free: () => void; corners: () => number };

/** Nothing where the browser has no WebGL. Show the flat map then. */
export function solidOn(canvas: HTMLCanvasElement): Solid | undefined {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "low-power" });
  if (!gl) return undefined;
  const program = gl.createProgram();
  for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return undefined;
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  ["place", "side", "colour"].forEach((name, index) => {
    const at = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 36, index * 12);
  });
  const at = (name: string) => gl.getUniformLocation(program, name);
  const [turned, seen, middle, lampAt, skyAt] = [at("turned"), at("seen"), at("middle"), at("lamp"), at("sky")];
  let corners = 0;
  let isDark = false;
  let sky: Rgb = [0, 0, 0];
  return {
    build(world, dark) {
      const all = shape(world, dark);
      corners = all.length / 9;
      isDark = dark;
      const theme = world.theme ?? themes.plain;
      sky = hex((dark ? theme.night : theme.day).back.slice(1));
      gl.bufferData(gl.ARRAY_BUFFER, all, gl.STATIC_DRAW);
    },
    draw(camera, lamp) {
      const { focus, far, cos, sin } = measures(camera);
      // More than two dots for each point costs a phone a lot and shows nothing.
      const fine = Math.min(2, devicePixelRatio);
      const [w, h] = [Math.round(camera.width * fine), Math.round(camera.height * fine)];
      if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
      gl.viewport(0, 0, w, h);
      gl.clearColor(...(sky as [number, number, number]), 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform4f(turned, cos, sin, down, flat);
      gl.uniform4f(seen, focus, far, camera.width, camera.height);
      gl.uniform2f(middle, camera.middle.x, camera.middle.y);
      gl.uniform3f(lampAt, lamp?.x ?? 0, lamp?.y ?? 0, lamp ? (isDark ? 0.6 : 0.14) : 0);
      gl.uniform3f(skyAt, ...(sky as [number, number, number]));
      gl.drawArrays(gl.TRIANGLES, 0, corners);
    },
    free: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
    corners: () => corners,
  };
}
