import { describe, expect, it } from "vitest";
import { grown, isSeen, type Seen } from "./library";

const start: Seen = { nsfw: false, edge: false, hidden: [] };

describe("what a person comes across", () => {
  it("starts with SFW only", () => {
    expect(isSeen({ level: "sfw", tags: [] }, start)).toBe(true);
    expect(isSeen({ level: "nsfw", tags: [] }, start)).toBe(false);
    expect(isSeen({ level: "edge", tags: [] }, start)).toBe(false);
  });
  it("turns NSFW and Edge on separately", () => {
    expect(isSeen({ level: "nsfw", tags: [] }, { ...start, edge: true })).toBe(false);
    expect(isSeen({ level: "edge", tags: [] }, { ...start, nsfw: true })).toBe(false);
  });
  it("hides a theme however it is written, also as a tag and at any level", () => {
    const seen = { nsfw: true, edge: true, hidden: [" Ghosts"] };
    expect(isSeen({ level: "edge", themes: ["ghosts"], tags: [] }, seen)).toBe(false);
    expect(isSeen({ level: "sfw", tags: ["GHOSTS "] }, seen)).toBe(false);
    expect(isSeen({ level: "sfw", tags: ["ghost ships"] }, seen)).toBe(true);
  });
  it("counts a missing age as too young", () => {
    expect([undefined, 0, 17, 18].map(grown)).toEqual([false, false, false, true]);
  });
});
