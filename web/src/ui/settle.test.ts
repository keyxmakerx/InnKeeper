import { describe, expect, it } from "vitest";
import { differing } from "./settle";

const marked = (mine: string, other: string) =>
  differing(mine, other)
    .map(({ text, only }) => (only ? `[${text}]` : text))
    .join("");

describe("what only one side has", () => {
  it("marks nothing in the same text", () => {
    expect(differing("Dry and gentle.", "Dry and gentle.")).toEqual([{ text: "Dry and gentle.", only: false }]);
    expect(differing("", "")).toEqual([]);
  });
  it("marks words in the middle and at the end", () => {
    expect(marked("Dry and gentle. Never loud.", "Dry and kind. Never loud.")).toBe("Dry and [gentle.] Never loud.");
    expect(marked("Copper hair, hard to lie to.", "Copper hair, and a long memory.")).toBe("Copper hair, [hard to lie to.]");
  });
  it("finds what is shared between two changes", () => {
    expect(marked("one two three four five", "1 two three 4 five")).toBe("[one] two three [four] five");
  });
  it("marks everything when nothing is shared", () => {
    expect(marked("Critical", "Important")).toBe("[Critical]");
    expect(marked("Critical", "")).toBe("[Critical]");
    expect(marked("", "Important")).toBe("");
  });
  it("loses no text, also in long ones", () => {
    const long = Array.from({ length: 6000 }, (_, at) => `word${at}`).join(" ");
    const other = `start ${long.replace("word3000", "changed")} end`;
    expect(differing(long, other).map(({ text }) => text).join("")).toBe(long);
  });
});
