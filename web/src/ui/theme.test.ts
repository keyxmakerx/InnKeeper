import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { accents, looks, type Look, showBright, showLook, showTheme, voiceClass } from "./theme";

const read = (file: string) =>
  readFileSync(resolve(import.meta.dirname, file), "utf8").replace(/\/\*[^]*?\*\//g, "");

/** Every value that a file gives to a name, in the parts whose selector fits. */
function valuesOf(css: string, fits: (selector: string) => boolean): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, selector, inside] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!fits(selector!.trim())) continue;
    for (const [, name, value] of inside!.matchAll(/(--[\w-]+):\s*([^;]+);/g)) found.set(name!, value!);
  }
  return found;
}

const shared = read("theme.css");
const isPage = (selector: string) => /^:root(,|$)/.test(selector.split(";").at(-1)!.trim());
const looksOf = Object.fromEntries(
  looks.map((look) => {
    const own = look === "velvet" ? isPage : (selector: string) => selector.startsWith(`:root[data-look="${look}"]`) && !/ [.a-z]/.test(selector.split(",")[0]!);
    const values = [
      ...valuesOf(shared, isPage),
      ...valuesOf(read("looks/velvet.css"), isPage),
      ...valuesOf(read(`looks/${look}.css`), own),
    ];
    return [look, new Map(values)];
  }),
) as Record<Look, Map<string, string>>;

/** Splits at commas or spaces that stand in no brackets. */
function parts(text: string, at: "," | " "): string[] {
  const found = [""];
  let depth = 0;
  for (const sign of text) {
    if (sign === "(") depth++;
    if (sign === ")") depth--;
    if (sign === at && depth === 0) found.push("");
    else found[found.length - 1] += sign;
  }
  return found.map((part) => part.trim()).filter(Boolean);
}

/** The names of a look, worked out as a browser would for one picture. */
class Page {
  private readonly known = new Map<string, number>();

  constructor(
    private readonly values: Map<string, string>,
    private readonly dark: boolean,
  ) {}

  private words(text: string): string {
    const inside = text.match(/^var\((--[\w-]+)(?:,\s*(.+))?\)$/);
    if (inside) {
      const value = this.values.get(inside[1]!) ?? inside[2];
      if (value === undefined) throw new Error(`No ${inside[1]}`);
      return this.words(value);
    }
    const both = text.match(/^light-dark\((.+)\)$/s);
    return both ? this.words(parts(both[1]!, ",")[this.dark ? 1 : 0]!) : text;
  }

  private number(text: string): number {
    const words = this.words(text);
    const sum = words.match(/^calc\((.+) ([*+-]) (.+)\)$/);
    if (!sum) return Number(words);
    const [a, b] = [this.number(sum[1]!), this.number(sum[3]!)];
    return sum[2] === "*" ? a * b : sum[2] === "+" ? a + b : a - b;
  }

  isNothing(name: string): boolean {
    return this.words(`var(${name})`) === "#0000";
  }

  /** How bright a colour is to the eye, from 0 to 1. */
  brightness(name: string): number {
    const known = this.known.get(name);
    if (known !== undefined) return known;
    const words = this.words(name.startsWith("--") ? `var(${name})` : name);
    const [light, colour, hue] = parts(words.match(/^oklch\((.+)\)$/s)?.[1] ?? "", " ").map((one) => this.number(one));
    if (![light, colour, hue].every(Number.isFinite)) throw new Error(`${name} is ${words}`);
    const turn = (hue! * Math.PI) / 180;
    const [a, b] = [colour! * Math.cos(turn), colour! * Math.sin(turn)];
    const l = (light! + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (light! - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (light! - 0.0894841775 * a - 1.291485548 * b) ** 3;
    // What a screen cannot show is cut off.
    const [red, green, blue] = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((one) => Math.min(1, Math.max(0, one))) as [number, number, number];
    const bright = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    this.known.set(name, bright);
    return bright;
  }

  contrast(a: string, b: string): number {
    const [low, high] = [this.brightness(a), this.brightness(b)].sort((x, y) => x - y) as [number, number];
    return (high + 0.05) / (low + 0.05);
  }
}

const surfaces = ["--bg", "--panel", "--drawer", "--soft", "--field"];
const pairs: [front: string, back: string, least: number][] = [
  ...surfaces.flatMap((surface): [string, string, number][] => [
    ...["--ink", "--mut", "--acc", "--bad", "--ok", "--gold", "--gray"].map(
      (text): [string, string, number] => [text, surface, 4.5],
    ),
    ["--edge", surface, 3],
    ["--pick", surface, 3],
  ]),
  ["--mut", "--bar", 4.5],
  ["--onhere", "--here", 4.5],
  ["--onstrip", "--strip", 4.5],
  ["--onstrip-go", "--strip-go", 4.5],
  ["--onfill", "--fill", 4.5],
  ["--onacc", "--acc", 4.5],
  ["--onknob", "--knob", 4.5],
  ["--onknob", "--knob-over", 4.5],
  ["--onknob", "--knob-raised", 4.5],
  ["--onknob-bad", "--knob", 4.5],
  ["--onmark", "--mark", 4.5],
  ["--ink", "--mine", 4.5],
  ["--acc", "--mine", 4.5],
  ["--onwine", "--wine", 4.5],
  ["--lamplight", "--wine", 4.5],
  ["--onyours", "--yours", 4.5],
  ["--saidbyyou", "--yours", 4.5],
  ["--bg", "--ink", 4.5],
];
const rooms = [...Array(18).keys()].map((step) => step * 20);
const vivids = [0.3, 1, 1.25];

/** The pairs that some picture makes too hard to read, with the worst of each. */
function tooClose(look: Look, dark: boolean, pairs: [string, string, number][], more: [string, string][] = []) {
  const worst = new Map<string, number>();
  for (const room of rooms) {
    for (const lit of rooms) {
      for (const vivid of vivids) {
        const picture = { "--hue-room": room, "--hue-soft": room, "--lit": lit, "--vivid": vivid };
        const values = Object.entries(picture).map(([name, value]) => [name, String(value)] as [string, string]);
        const page = new Page(new Map([...looksOf[look], ...values, ...more]), dark);
        for (const [front, back, least] of pairs) {
          if (page.isNothing(back)) continue;
          const found = page.contrast(front, back);
          const name = `${front} on ${back}`;
          if (found < least) worst.set(name, Math.min(found, worst.get(name) ?? 21));
        }
      }
    }
  }
  return Object.fromEntries(worst);
}

describe.each(looks)("%s", (look) => {
  test.each(["light", "dark"])("can be read on every picture when it is %s", (scheme) => {
    expect(tooClose(look, scheme === "dark", pairs)).toEqual({});
  });

  test.each(accents)("shows the name of whoever is %s", (accent) => {
    const voice = [
      ...valuesOf(shared, (selector) => selector === '[class*="voice-"]'),
      ...[...valuesOf(shared, (selector) => selector === `.${voiceClass(accent)}`)].filter(
        ([, value]) => value !== "initial",
      ),
    ];
    const names = surfaces.map((surface): [string, string, number] => ["--voice", surface, 4.5]);
    expect(tooClose(look, false, names, voice)).toEqual({});
    const bubble = ["--voice", "--ink", "--mut"].map((text): [string, string, number] => [text, "--voice-soft", 4.5]);
    expect(tooClose(look, false, bubble, voice)).toEqual({});
    const over: [string, string, number] = ["--voice-lit", "--wine", 4.5];
    expect(tooClose(look, true, [...names, ...bubble, over], voice)).toEqual({});
  });
});

describe("what a page is told", () => {
  const page = document.documentElement;
  afterEach(() => {
    showTheme("system");
    showBright(undefined);
    showLook("velvet");
  });

  test("keeps a choice and gives it back to the device", () => {
    showTheme("dark");
    expect(page.dataset.theme).toBe("dark");
    showTheme("system");
    expect(page.dataset.theme).toBeUndefined();
  });

  test("goes by the picture only for whoever chose that, and only while there is one", () => {
    showBright(true);
    expect(page.dataset.theme).toBeUndefined();
    showTheme("picture");
    expect(page.dataset.theme).toBe("light");
    showBright(false);
    expect(page.dataset.theme).toBe("dark");
    showBright(undefined);
    expect(page.dataset.theme).toBeUndefined();
  });

  test("names a look, unless it is the first", () => {
    showLook("ink");
    expect(page.dataset.look).toBe("ink");
    showLook("velvet");
    expect(page.dataset.look).toBeUndefined();
  });

  test("a look brings its own lines, unless somebody picked some", () => {
    showLook("block");
    expect(page.dataset.lines).toBe("cards");
    showLook("block", "text");
    expect(page.dataset.lines).toBe("text");
  });
});
