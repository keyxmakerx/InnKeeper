import { describe, expect, it } from "vitest";
import { changes, differing } from "./settle";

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
  it("does not leave out a word that both only happen to have", () => {
    expect(marked("Gruff first, and kind second.", "Counts everything twice, and says so.")).toBe("[Gruff first, and kind second.]");
    expect(marked("Gruff first, and kind second.", "Gruff at first and kind.")).toBe("Gruff [first, and kind second.]");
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

const shown = (before: string, now: string) =>
  changes(before, now)
    .map((one) => ("same" in one ? one.same : `[${one.gone}|${one.added}]`))
    .join("");

it("a change is told in the order of reading", () => {
  expect(shown("She wears the charm.", "She wears the charm, or sleeps.")).toBe("She wears the [charm.|charm, or sleeps.]");
  expect(shown("Ottoline does not trust Wren.", "Ottoline trusts Wren.")).toBe("Ottoline [does not trust|trusts] Wren.");
  expect(shown("one two three", "one 2 3")).toBe("one [two three|2 3]");
  expect(shown("same", "same")).toBe("same");
  expect(shown("", "new")).toBe("[|new]");
  expect(shown("a b c d", "b c x d")).toBe("[a |]b c[| x] d");
});

it("both texts can be read back from their changes", () => {
  const words = ["a", "b", "c", "d"];
  let seed = 7;
  const next = (below: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % below;
  const text = () => Array.from({ length: next(9) }, () => words[next(4)]).join(" ");
  for (let round = 0; round < 500; round++) {
    const [before, now] = [text(), text()];
    const all = changes(before, now);
    expect(all.map((one) => ("same" in one ? one.same : one.gone)).join("")).toBe(before);
    expect(all.map((one) => ("same" in one ? one.same : one.added)).join("")).toBe(now);
  }
});
