import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { accents, showTheme, tintClass, voiceClass } from "./theme";

const css = readFileSync(resolve(import.meta.dirname, "theme.css"), "utf8");

/** A colour from theme.css, in light and in dark. */
function colours(name: string): [string, string] {
  const value = css.match(new RegExp(`\\n  ${name}: ([^;]+);`))?.[1];
  if (!value) throw new Error(`No ${name}`);
  const both = value.match(/light-dark\((#\w+), (#\w+)\)/);
  return both ? [both[1]!, both[2]!] : [value, value];
}

function brightness(colour: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const part = parseInt(colour.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [low, high] = [brightness(a), brightness(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

function expectContrast(front: [string, string], back: [string, string], least: number) {
  for (const theme of [0, 1] as const) {
    expect(contrast(front[theme], back[theme]), theme ? "dark" : "light").toBeGreaterThanOrEqual(least);
  }
}

const surfaces = ["--bg", "--panel", "--drawer", "--soft", "--field"];
const choices = accents.map((accent) => `--${accent}`);
const texts = ["--ink", "--mut", "--bad", "--ok", ...choices];
describe("readable text", () => {
  for (const surface of surfaces) {
    test.each(texts)(`%s on ${surface}`, (text) => {
      expectContrast(colours(text), colours(surface), 4.5);
    });
    test(`--edge shows on ${surface}`, () => {
      expectContrast(colours("--edge"), colours(surface), 3);
    });
  }

  test.each([
    ["--onwine", "--wine"],
    ["--lamplight", "--wine"],
    ["--onbrass", "--brass"],
    ["--onmark", "--mark"],
    ["--bg", "--ink"],
    ["--onyours", "--yours"],
    ["--saidbyyou", "--yours"],
  ])("%s on %s", (text, surface) => {
    expectContrast(colours(text), colours(surface), 4.5);
  });

  test.each(choices)("button text on %s", (colour) => {
    expectContrast(colours("--onacc"), colours(colour), 4.5);
  });

  test.each(accents)("%s has its classes, and its dark colour for dark parts", (accent) => {
    for (const [name, kind] of [["acc", tintClass(accent)], ["voice", voiceClass(accent)]]) {
      expect(css).toContain(`.${kind} {\n  --${name}: var(--${accent});\n  --${name}-lit: var(--${accent}-lit);`);
    }
    expect(colours(`--${accent}-lit`)[1]).toBe(colours(`--${accent}`)[1]);
  });
});

describe("showTheme", () => {
  afterEach(() => showTheme("system"));

  test("keeps a choice and gives it back to the device", () => {
    showTheme("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    showTheme("system");
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});
