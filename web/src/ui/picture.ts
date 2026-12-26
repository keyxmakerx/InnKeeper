import { showBright } from "./theme";

/** What the picture of a story gives to the page. The look decides how light every
 * colour is, so that words stay readable on any picture. */
export interface Colours {
  /** The hue of the room, in degrees. */
  room: number;
  /** The hue of what lights it: buttons, links and marks. */
  lit: number;
  /** How vivid it is, from 0.3 to 1.25. */
  vivid: number;
  /** A bright picture, such as a morning. */
  bright: boolean;
}

const SIDE = 48;
const STEPS = 36;
const WIDTH = 360 / STEPS;
const linear = (part: number) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

/** The colours in the dots of a picture, four numbers each. */
export function coloursIn(dots: ArrayLike<number>): Colours {
  const count = dots.length / 4;
  const room = new Array<number>(STEPS).fill(0);
  const lights = new Array<number>(STEPS).fill(0);
  let allLight = 0;
  let allColour = 0;
  for (let at = 0; at < dots.length; at += 4) {
    const [r, g, b] = [0, 1, 2].map((part) => linear(dots[at + part]! / 255)) as [number, number, number];
    // To Oklab, where equal steps look equal.
    const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b);
    const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
    const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
    const light = 0.2105 * l + 0.7936 * m - 0.0041 * s;
    const x = 1.978 * l - 2.4286 * m + 0.4506 * s;
    const y = 0.0259 * l + 0.7828 * m - 0.8087 * s;
    const colour = Math.hypot(x, y);
    const step = Math.floor((((Math.atan2(y, x) * 180) / Math.PI + 360) % 360) / WIDTH) % STEPS;
    allLight += light;
    allColour += colour;
    room[step]! += colour * (1.15 - light);
    lights[step]! += colour * colour * light * light;
  }
  const { hue: main } = strongest(room);
  const any = strongest(lights);
  const other = strongest(lights, (hue) => apart(hue, main) >= 40);
  let lit = other.hue;
  if (other.weight <= any.weight * 0.12) {
    // All of one colour: a neighbour of it still sets the buttons apart.
    lit = apart(any.hue, main) < 25 ? (main + (main < 120 ? 30 : 330)) % 360 : any.hue;
  }
  const vivid = Math.max(0.3, Math.min(1.25, allColour / count / 0.056));
  return { room: main, lit, vivid: Math.round(vivid * 100) / 100, bright: allLight / count > 0.54 };
}

function strongest(weights: number[], fits: (hue: number) => boolean = () => true) {
  const hueOf = (step: number) => step * WIDTH + WIDTH / 2;
  let best = { hue: hueOf(0), weight: -1 };
  for (let step = 0; step < STEPS; step++) {
    const near = weights[(step + STEPS - 1) % STEPS]! + weights[(step + 1) % STEPS]!;
    const weight = 2 * weights[step]! + near;
    if (fits(hueOf(step)) && weight > best.weight) best = { hue: hueOf(step), weight };
  }
  return best;
}

/** Undefined if the browser gives no true dots, as some do against tracking. */
function dotsOf(picture: CanvasImageSource): Uint8ClampedArray | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const brush = canvas.getContext("2d", { willReadFrequently: true });
  if (!brush) return undefined;
  const known = [40, 90, 160];
  brush.fillStyle = `rgb(${known.join()})`;
  brush.fillRect(0, 0, SIDE, SIDE);
  const read = () => brush.getImageData(0, 0, SIDE, SIDE).data;
  const isTrue = read().every((part, at) => at % 4 === 3 || Math.abs(part - known[at % 4]!) <= 4);
  if (!isTrue) return undefined;
  brush.drawImage(picture, 0, 0, SIDE, SIDE);
  return read();
}

/** Without any: back to the colours of the house. */
export function showColours(colours?: Colours): void {
  const { style } = document.documentElement;
  const names = ["--hue-room", "--hue-soft", "--lit", "--vivid"];
  if (!colours) for (const name of names) style.removeProperty(name);
  else {
    const { room, lit, vivid } = colours;
    const isBrown = room > 20 && room < 80;
    const values = [room, isBrown ? (room + 315) % 360 : room, lit, vivid];
    names.forEach((name, at) => style.setProperty(name, String(values[at])));
  }
  showBright(colours?.bright);
}

let newest = 0;
/**
 * Gives the page the colours of this picture, at an address made from the decrypted
 * file. They are worked out here, sent nowhere and kept nowhere but on the page.
 */
export async function showPicture(src: string | undefined): Promise<void> {
  const mine = ++newest;
  let colours: Colours | undefined;
  if (src) {
    const picture = new Image();
    picture.src = src;
    try {
      await picture.decode();
      const dots = dotsOf(picture);
      colours = dots && coloursIn(dots);
    } catch {
      // It cannot be read, and the house has colours too.
    }
  }
  if (mine === newest) showColours(colours);
}
