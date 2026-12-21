import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { showTheme, tints, voices } from "./theme";

const css = readFileSync(resolve(import.meta.dirname, "theme.css"), "utf8");

/** A colour from theme.css, in light and in dark. */
function colours(name: string, block = ":root {"): [string, string] {
  const from = css.indexOf(block);
  const value = css.slice(from).match(new RegExp(`${name}: ([^;]+);`))?.[1];
  if (from < 0 || !value) throw new Error(`No ${name} in ${block}`);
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

const surfaces = ["--bg", "--panel", "--drawer", "--soft"];
const accents = tints.map((tint) => [`tint-${tint}`, colours("--acc", `.tint-${tint} {`)] as const);
const speakers = voices.map((v) => [`voice-${v}`, colours("--voice", `.voice-${v} {`)] as const);

describe("readable text", () => {
  for (const surface of surfaces) {
    test.each(["--ink", "--mut", "--bad", "--ok"])(`%s on ${surface}`, (text) => {
      expectContrast(colours(text), colours(surface), 4.5);
    });
    test.each([...accents, ...speakers])(`%s on ${surface}`, (_, colour) => {
      expectContrast(colour, colours(surface), 4.5);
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
  ])("%s on %s", (text, surface) => {
    expectContrast(colours(text), colours(surface), 4.5);
  });

  test.each(accents)("button text on %s", (_, colour) => {
    expectContrast(colours("--onacc"), colour, 4.5);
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
