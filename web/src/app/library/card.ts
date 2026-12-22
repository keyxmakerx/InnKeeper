import { mount, unmount } from "svelte";
import type { PublicStory } from "../../protocol/PublicStory";
import { cleanPicture } from "../../wasm/inn_wasm";
import PublicMap from "./PublicMap.svelte";

const WIDE = 960;
const HIGH = 540;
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
 * without its spoilers or names. Undefined if this browser cannot do it: the card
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
    return await painted(from, backOf(stage));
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

async function painted(from: SVGSVGElement, back: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const copy = from.cloneNode(true) as SVGSVGElement;
  const [before, after] = [from, copy].map((one) => [...one.querySelectorAll<SVGElement>("*")]) as [
    SVGElement[],
    SVGElement[],
  ];
  before.forEach((one, at) => {
    const now = getComputedStyle(one);
    const to = after[at]!;
    to.removeAttribute("class");
    to.setAttribute("style", LOOKS.map((name) => `${name}:${now.getPropertyValue(name)}`).join(";"));
  });
  // Pictures of the user's own things have an address that only this page knows.
  for (const image of copy.querySelectorAll("image")) image.remove();
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", `${WIDE}`);
  copy.setAttribute("height", `${HIGH}`);
  copy.removeAttribute("style");
  // Not on the drawing itself, or what is moved into sight would be cut off.
  const moved = document.createElementNS("http://www.w3.org/2000/svg", "g");
  moved.setAttribute("style", `transform:${from.style.transform}`);
  moved.append(...copy.childNodes);
  copy.append(moved);
  copy.removeAttribute("class");

  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml" }));
  try {
    const image = new Image(WIDE, HIGH);
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [WIDE, HIGH];
    const paper = canvas.getContext("2d")!;
    paper.fillStyle = back;
    paper.fillRect(0, 0, WIDE, HIGH);
    paper.drawImage(image, 0, 0);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", 0.86));
    const clean = blob && cleanPicture(new Uint8Array(await blob.arrayBuffer()));
    return clean ? new Uint8Array(clean) : undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}
