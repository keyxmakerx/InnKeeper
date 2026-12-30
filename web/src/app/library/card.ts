import { mount, unmount } from "svelte";
import type { PublicStory } from "../../protocol/PublicStory";
import { cleanPicture } from "../../wasm/inn_wasm";
import PublicMap from "./PublicMap.svelte";

const WIDE = 960;
const HIGH = 540;
/** How much of the picture stays free around the map. */
const ROOM = 0.06;
/** So that a map of one small place still looks like a place on a map. */
const CLOSEST = 2.5;
/** What a drawing without its page needs written out. */
const LOOKS = [
  "display",
  "fill",
  "fill-opacity",
  "filter",
  "mix-blend-mode",
  "opacity",
  "stroke",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-opacity",
  "stroke-width",
  "transform",
  "transform-box",
  "transform-origin",
  "translate",
  "rotate",
  "scale",
  "visibility",
];

/** A frame of this page, or a while if the page is not in sight. */
const frame = () =>
  new Promise<void>((resolve) => {
    const wait = setTimeout(resolve, 60);
    requestAnimationFrame(() => {
      clearTimeout(wait);
      resolve();
    });
  });

/**
 * A small picture of a published map, for its card. Drawn from the item alone and
 * without its spoilers or names: each place has a plain sign. Undefined if this browser cannot do it: the card
 * is a plain one then.
 */
export async function pictureOf(story: PublicStory): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const stage = document.createElement("div");
  stage.inert = true;
  stage.setAttribute("aria-hidden", "true");
  stage.style.cssText = `position:fixed;left:-9999px;top:0;width:${WIDE}px;height:${HIGH}px;color-scheme:light`;
  document.body.append(stage);
  const drawing = mount(PublicMap, { target: stage, props: { story, still: true } });
  try {
    // The map shows its many small things only after the first frame.
    for (let at = 0; at < 4; at++) await frame();
    const from = stage.querySelector<SVGSVGElement>(".earth > svg");
    if (!from) return undefined;
    return await painted(from, backOf(stage), signsOf(stage));
  } catch {
    return undefined;
  } finally {
    void unmount(drawing);
    stage.remove();
  }
}

function backOf(stage: HTMLElement): string {
  const probe = document.createElement("i");
  probe.style.color = "var(--m-back, #d9d2c0)";
  (stage.querySelector(".map") ?? stage).append(probe);
  const { color } = getComputedStyle(probe);
  probe.remove();
  return color;
}

interface Point {
  x: number;
  y: number;
}
interface Box extends Point {
  wide: number;
  high: number;
}

/** Where the places stand. The rooms of a building have no sign, on the map either. */
function signsOf(stage: HTMLElement): Point[] {
  const { left, top } = stage.getBoundingClientRect();
  return [...stage.querySelectorAll("[data-mark] .sign:not(.spare)")].map((sign) => {
    const box = sign.getBoundingClientRect();
    return { x: box.left + box.width / 2 - left, y: box.top + box.height / 2 - top };
  });
}

/** The part of the drawing that has the whole map in it, in the shape of the picture. */
function cropOf(paper: CanvasRenderingContext2D, signs: readonly Point[]): Box {
  const { data } = paper.getImageData(0, 0, WIDE, HIGH);
  let [left, top, right, bottom] = [WIDE, HIGH, 0, 0];
  const take = (x: number, y: number, round = 0) => {
    [left, top] = [Math.min(left, x - round), Math.min(top, y - round)];
    [right, bottom] = [Math.max(right, x + round), Math.max(bottom, y + round)];
  };
  // The corner has the colour of nothing. A soft edge hardly differs from it.
  const differs = (at: number) =>
    Math.abs(data[at]! - data[0]!) + Math.abs(data[at + 1]! - data[1]!) + Math.abs(data[at + 2]! - data[2]!) > 30;
  for (let y = 0; y < HIGH; y += 2) for (let x = 0; x < WIDE; x += 2) if (differs((y * WIDE + x) * 4)) take(x, y);
  for (const { x, y } of signs) take(x, y, 20);
  if (right <= left || bottom <= top) return { x: 0, y: 0, wide: WIDE, high: HIGH };
  const share = Math.max((right - left) / WIDE, (bottom - top) / HIGH) / (1 - 2 * ROOM);
  const part = Math.min(1, Math.max(1 / CLOSEST, share));
  const [wide, high] = [WIDE * part, HIGH * part];
  const within = (middle: number, size: number, all: number) => Math.min(all - size, Math.max(0, middle - size / 2));
  return { x: within((left + right) / 2, wide, WIDE), y: within((top + bottom) / 2, high, HIGH), wide, high };
}

async function painted(
  from: SVGSVGElement,
  back: string,
  signs: readonly Point[],
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const copy = from.cloneNode(true) as SVGSVGElement;
  const [before, after] = [from, copy].map((one) => [...one.querySelectorAll<SVGElement>("*")]) as [
    SVGElement[],
    SVGElement[],
  ];
  before.forEach((one, at) => {
    const now = getComputedStyle(one);
    const to = after[at]!;
    to.removeAttribute("class");
    to.removeAttribute("style");
    // One by one, because the page's own rules refuse a whole style in words.
    for (const name of LOOKS) to.style.setProperty(name, now.getPropertyValue(name));
  });
  // Pictures of the user's own things have an address that only this page knows.
  for (const image of copy.querySelectorAll("image")) image.remove();
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", `${WIDE}`);
  copy.setAttribute("height", `${HIGH}`);
  copy.removeAttribute("style");
  // Not on the drawing itself, or what is moved into sight would be cut off.
  const moved = document.createElementNS("http://www.w3.org/2000/svg", "g");
  moved.style.transform = from.style.transform;
  moved.append(...copy.childNodes);
  copy.append(moved);
  copy.removeAttribute("class");

  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [WIDE, HIGH];
  const paper = canvas.getContext("2d", { willReadFrequently: true })!;
  const draw = async () => {
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml" }));
    try {
      const image = new Image(WIDE, HIGH);
      image.src = url;
      await image.decode();
      paper.fillStyle = back;
      paper.fillRect(0, 0, WIDE, HIGH);
      paper.drawImage(image, 0, 0);
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  await draw();
  // Drawn again closer, and not only made larger, so that it stays sharp.
  const { x, y, wide, high } = cropOf(paper, signs);
  copy.setAttribute("viewBox", `${x} ${y} ${wide} ${high}`);
  await draw();
  // Many places need smaller signs.
  const round = signs.length > 24 ? 11 : 18;
  for (const sign of signs) {
    paper.beginPath();
    paper.arc(((sign.x - x) * WIDE) / wide, ((sign.y - y) * HIGH) / high, round, 0, 2 * Math.PI);
    paper.fillStyle = "#4a1524";
    paper.fill();
    paper.lineWidth = round / 4;
    paper.strokeStyle = "#fbf7f4";
    paper.stroke();
  }
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", 0.86));
  const clean = blob && cleanPicture(new Uint8Array(await blob.arrayBuffer()));
  return clean ? new Uint8Array(clean) : undefined;
}
