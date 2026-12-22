import { MOST_MOVING, type Scene } from "./scenes";

const VERTEX = `attribute vec2 at; varying vec2 v; void main(){ v = vec2(at.x, 1.0 - at.y); gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0); }`;
const FRAGMENT = `
precision highp float;
varying vec2 v;
uniform sampler2D picture;
uniform float t, shown, wide, snow, dust;
uniform vec4 crop, embers, fog;
uniform vec4 place[${MOST_MOVING}];
uniform vec3 what[${MOST_MOVING}];

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float cloud(vec2 p){ return noise(p) * 0.55 + noise(p * 2.1 + 7.0) * 0.3 + noise(p * 4.3 + 3.0) * 0.15; }

// Specks in a grid whose cells move by "way". Few cells are filled.
float specks(vec2 p, float size, vec2 way, float filled, float soft){
  vec2 g = p * size - way * t;
  g.x += sin(t * 0.6 + floor(g.y) * 1.7) * 0.18;
  vec2 id = floor(g);
  float r = hash(id);
  if (r > filled) return 0.0;
  vec2 c = vec2(hash(id + 3.1), hash(id + 8.7)) * 0.6 - 0.3;
  float d = length(fract(g) - 0.5 - c);
  return smoothstep(soft, soft * 0.25, d) * (0.5 + 0.5 * hash(id + 5.0));
}

void main(){
  vec2 p = crop.xy + v * crop.zw;
  vec2 sway = vec2(sin(t * 0.23), cos(t * 0.17) * 0.6) * 0.006;
  vec2 off = vec2(0.0);
  float glow = 0.0, held = 0.0;
  for (int i = 0; i < ${MOST_MOVING}; i++) {
    float kind = what[i].x, much = what[i].y;
    if (kind < 0.5) break;
    float seed = float(i) * 13.7;
    vec2 d = (p - place[i].xy) / place[i].zw;
    float far = length(d);
    float m = smoothstep(1.0, 0.15, far);
    if (kind < 1.5) {
      float f = noise(vec2(t * what[i].z, seed)) * 0.65 + noise(vec2(t * what[i].z * 2.7, seed + 4.0)) * 0.35;
      glow += much * exp(-far * far * 2.0) * (f - 0.45) * 1.25;
    } else if (kind < 2.5) {
      vec2 q = vec2(d.x * 2.2, d.y * 2.0 + t * 3.2) + seed;
      vec2 n = vec2(noise(q), noise(q + 31.0)) - 0.5;
      off += m * much * n * place[i].zw * vec2(0.85, 0.75);
      held = max(held, m * what[i].z);
      glow += m * much * (noise(vec2(t * 7.0, seed)) - 0.4) * 0.35;
    } else if (kind < 3.5) {
      vec2 q = vec2(d.x * 1.5, d.y * 1.5 + t * 0.35) + seed;
      off += m * much * (vec2(noise(q), noise(q + 31.0)) - 0.5) * place[i].zw * 0.7;
    } else if (kind < 4.5) {
      off -= m * much * d * place[i].zw * 0.03 * sin(t * 1.25);
    } else if (kind < 5.5) {
      off += m * much * sway;
    } else {
      off.x += m * much * 0.006 * sin(t * 1.3 + d.y * 2.5 + seed);
    }
  }
  vec3 c = texture2D(picture, clamp(p + off, 0.001, 0.999)).rgb;
  if (held > 0.0) {
    vec3 was = texture2D(picture, p).rgb;
    float bright = smoothstep(0.22, 0.42, max(was.r, was.g));
    c = mix(c, mix(was, max(c, was * 0.72), bright), min(1.0, held * 3.0));
  }
  c *= 1.0 + clamp(glow, -0.4, 0.7);

  vec2 s = vec2(p.x * wide, p.y);
  if (fog.z > 0.0) {
    float a = smoothstep(1.0, 0.1, length((p - fog.xy) / fog.zw)) * smoothstep(0.3, 0.75, cloud(s * vec2(3.0, 5.0) + vec2(t * 0.09, t * 0.05)));
    c = mix(c, vec3(0.36, 0.52, 0.56), a * 0.6);
  }
  if (snow > 0.0) {
    float f = specks(s, 26.0, vec2(0.25, -2.2), 0.22, 0.1) * 0.6
            + specks(s + 5.0, 14.0, vec2(0.3, -1.9), 0.2, 0.12) * 0.8
            + specks(s + 9.0, 6.5, vec2(0.35, -1.5), 0.14, 0.13) * 0.55;
    c += vec3(0.82, 0.88, 1.0) * f * snow;
  }
  if (dust > 0.0) c += vec3(1.0, 0.75, 0.4) * specks(s, 13.0, vec2(0.12, 0.1), 0.12, 0.05) * 0.4 * (0.5 + 0.5 * sin(t + s.x * 20.0));
  if (embers.z > 0.0) {
    vec2 e = (p - embers.xy) / embers.zw;
    float rise = smoothstep(1.0, 0.0, abs(e.x + sin(e.y * 3.0 + t * 0.4) * 0.3)) * smoothstep(-1.0, -0.2, e.y) * smoothstep(0.15, -0.05, e.y);
    float f = specks(s, 30.0, vec2(0.3, 5.0), 0.2, 0.13) + specks(s + 4.0, 46.0, vec2(-0.4, 6.0), 0.16, 0.15);
    c += vec3(1.0, 0.55, 0.16) * f * rise;
  }
  gl_FragColor = vec4(c, 1.0) * shown;
}`;

const STAYS = 13;
const FADES = 1.8;

export type Show = {
  go: (scene: number) => Promise<void>;
  move: (on: boolean) => void;
  stop: () => void;
};

type Options = {
  first: number;
  moving: boolean;
  /** Called when another scene begins. */
  onscene: (scene: number) => void;
  /** The browser took the drawing away. The canvas is empty from here on. */
  onlost: () => void;
};

/**
 * Draws painted scenes that move, one after the other: a still picture each,
 * with flames, light, smoke, snow and a slow drift worked out from it. Answers
 * nothing where the browser cannot.
 */
export async function playScenes(
  canvas: HTMLCanvasElement,
  scenes: readonly Scene[],
  { first, moving, onscene, onlost }: Options,
): Promise<Show | undefined> {
  const gl = canvas.getContext("webgl", { antialias: false });
  const program = gl?.createProgram();
  if (!gl || !program) return;
  for (const [kind, text] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "at");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const where = {
    t: at("t"),
    shown: at("shown"),
    wide: at("wide"),
    snow: at("snow"),
    dust: at("dust"),
    crop: at("crop"),
    embers: at("embers"),
    fog: at("fog"),
    place: at("place"),
    what: at("what"),
  };

  type Ready = {
    scene: Scene;
    texture: WebGLTexture;
    wide: number;
    place: Float32Array;
    what: Float32Array;
  };
  const loading = new Map<number, Promise<Ready>>();
  async function load(number: number): Promise<Ready> {
    const scene = scenes[number]!;
    const picture = new Image();
    picture.src = scene.src;
    await picture.decode();
    const texture = gl!.createTexture()!;
    gl!.bindTexture(gl!.TEXTURE_2D, texture);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, picture);
    for (const side of [gl!.TEXTURE_WRAP_S, gl!.TEXTURE_WRAP_T])
      gl!.texParameteri(gl!.TEXTURE_2D, side, gl!.CLAMP_TO_EDGE);
    for (const size of [gl!.TEXTURE_MIN_FILTER, gl!.TEXTURE_MAG_FILTER])
      gl!.texParameteri(gl!.TEXTURE_2D, size, gl!.LINEAR);
    const place = new Float32Array(MOST_MOVING * 4);
    const what = new Float32Array(MOST_MOVING * 3);
    scene.parts.forEach((part, index) => {
      place.set(part.slice(0, 4), index * 4);
      what.set(part.slice(4), index * 3);
    });
    return { scene, texture, wide: picture.width / picture.height, place, what };
  }
  function ready(number: number): Promise<Ready> {
    let one = loading.get(number);
    if (!one) {
      one = load(number);
      loading.set(number, one);
      // Asked for again next time.
      one.catch(() => loading.delete(number));
    }
    return one;
  }

  function draw({ scene, texture, wide, place, what }: Ready, shown: number, age: number) {
    // Fills the canvas, and comes slowly closer.
    const shape = canvas.width / canvas.height;
    const zoom = 1.03 + 0.05 * Math.min(1, age / (STAYS + FADES * 2));
    const width = Math.min(1, shape / wide) / zoom;
    const height = Math.min(1, wide / shape) / zoom;
    const left = Math.max(0, Math.min(1 - width, scene.focus - width / 2));
    gl!.bindTexture(gl!.TEXTURE_2D, texture);
    gl!.uniform1f(where.t, clock);
    gl!.uniform1f(where.shown, shown);
    gl!.uniform1f(where.wide, wide);
    gl!.uniform1f(where.snow, scene.snow ?? 0);
    gl!.uniform1f(where.dust, scene.dust ?? 0);
    gl!.uniform4f(where.crop, left, (1 - height) / 2, width, height);
    gl!.uniform4fv(where.embers, scene.embers ?? [0, 0, 0, 0]);
    gl!.uniform4fv(where.fog, scene.fog ?? [0, 0, 0, 0]);
    gl!.uniform4fv(where.place, place);
    gl!.uniform3fv(where.what, what);
    gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
  }

  let clock = 5;
  let age = 0;
  let number = first;
  let now = await ready(first);
  let before: { ready: Ready; age: number } | undefined;

  function paint() {
    const sharp = Math.min(devicePixelRatio, 1.5);
    const width = Math.round(canvas.clientWidth * sharp);
    const height = Math.round(canvas.clientHeight * sharp);
    if (!width || !height) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl!.viewport(0, 0, width, height);
    const part = Math.min(1, age / FADES);
    if (part === 1) before = undefined;
    if (before) draw(before.ready, 1, before.age + age);
    draw(now, before ? part * part * (3 - 2 * part) : 1, age);
  }

  let wanted = first;
  async function go(next: number) {
    wanted = next;
    const found = await ready(next);
    // Another one was picked in the meantime.
    if (wanted !== next || next === number || stopped) return;
    before = { ready: now, age };
    number = next;
    now = found;
    age = moving ? 0 : FADES;
    onscene(next);
    paint();
    ready((next + 1) % scenes.length).catch(() => {});
  }

  let stopped = false;
  let last: number | undefined;
  let frame = 0;
  function step(time: number) {
    if (!moving || stopped) return;
    frame = requestAnimationFrame(step);
    // 30 a second is enough, and easier on a phone.
    if (last !== undefined && time - last < 30) return;
    const passed = (time - (last ?? time)) / 1000;
    last = time;
    // Nothing jumps after a long gap, but on a slow computer a scene still ends on time.
    clock += Math.min(0.1, passed);
    age += Math.min(1, passed);
    if (age > STAYS && wanted === number) {
      go((number + 1) % scenes.length).catch(() => {
        // It could not be loaded. Stay here a while longer.
        wanted = number;
        age = FADES;
      });
    }
    paint();
  }
  function move(on: boolean) {
    moving = on;
    last = undefined;
    cancelAnimationFrame(frame);
    if (on) frame = requestAnimationFrame(step);
  }
  const resized = new ResizeObserver(paint);
  function stop() {
    stopped = true;
    cancelAnimationFrame(frame);
    resized.disconnect();
  }
  canvas.addEventListener("webglcontextlost", () => {
    if (stopped) return;
    stop();
    onlost();
  });

  resized.observe(canvas);
  paint();
  move(moving);
  return {
    go,
    move,
    stop() {
      stop();
      // Browsers allow only a few of these at a time.
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
