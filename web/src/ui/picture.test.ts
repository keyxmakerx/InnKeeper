import { afterEach, describe, expect, test } from "vitest";
import { coloursIn, showColours, showPicture, toPick } from "./picture";

/** So many dots of each colour. */
const picture = (...colours: [red: number, green: number, blue: number, count: number][]) =>
  colours.flatMap(([r, g, b, count]) => Array.from({ length: count }, () => [r, g, b, 255]).flat());

describe("the colours in a picture", () => {
  test("a dark blue room with a fire: the room is blue, the light is orange", () => {
    const found = coloursIn(picture([14, 24, 60, 900], [240, 140, 40, 60]));
    expect(found.room).toBeGreaterThan(245);
    expect(found.room).toBeLessThan(285);
    expect(found.lit).toBeGreaterThan(45);
    expect(found.lit).toBeLessThan(80);
    expect(found.bright).toBe(false);
  });

  test("one colour alone still gives a second one for the buttons", () => {
    const found = coloursIn(picture([20, 60, 30, 500]));
    expect(Math.abs(found.lit - found.room)).toBeGreaterThanOrEqual(30);
  });

  test("a morning is bright, and a gray picture stays pale", () => {
    const found = coloursIn(picture([225, 226, 228, 400], [150, 152, 155, 100]));
    expect(found.bright).toBe(true);
    expect(found.vivid).toBe(0.3);
  });
});

describe("the page", () => {
  const { style } = document.documentElement;
  afterEach(() => showColours());

  test("takes them, never a brown for the soft one, and gives them back", () => {
    showColours({ room: 45, lit: 255, vivid: 0.8, bright: false });
    expect(style.getPropertyValue("--hue-room")).toBe("45");
    expect(style.getPropertyValue("--hue-soft")).toBe("0");
    expect(style.getPropertyValue("--vivid")).toBe("0.8");
    showColours();
    expect(style.getPropertyValue("--hue-room")).toBe("");
  });

  test("takes what somebody picked instead, and nothing beyond what was tried", async () => {
    await showPicture(undefined, { room: 50, light: 60, strength: 900 });
    expect(style.getPropertyValue("--hue-room")).toBe("50");
    expect(style.getPropertyValue("--hue-soft")).toBe("50");
    expect(style.getPropertyValue("--lit")).toBe("60");
    expect(style.getPropertyValue("--vivid")).toBe("1.25");
    await showPicture(undefined, null);
    expect(style.getPropertyValue("--lit")).toBe("");
    // Without a picture, picking begins with the inn.
    expect(toPick()).toEqual({ room: 265, light: 75, strength: 100 });
  });

  test("goes back to the colours of the house when there is no picture to read", async () => {
    showColours({ room: 200, lit: 60, vivid: 1, bright: true });
    await showPicture(undefined);
    expect(style.getPropertyValue("--lit")).toBe("");
  });
});
