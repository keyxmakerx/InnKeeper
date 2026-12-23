import { expect, test } from "vitest";
import { Tokens } from "./tokens";

const words = ["[UNK]", "[CLS]", "[SEP]", "the", "ferry", "##man", "cafe", "!", "渡", "s", "'", "wi", "##dow"];
const tokens = new Tokens({ model: { vocab: Object.fromEntries(words.map((word, at) => [word, at])) } });
const read = (text: string) => tokens.of(text).map((at) => words[at]);

test("cuts text as the model was taught it", () => {
  expect(read("The FERRYMAN!")).toEqual(["[CLS]", "the", "ferry", "##man", "!", "[SEP]"]);
  expect(read("café\u0000\n the\u00a0ferry")).toEqual(["[CLS]", "cafe", "the", "ferry", "[SEP]"]);
  expect(read("widow's 渡渡")).toEqual(["[CLS]", "wi", "##dow", "'", "s", "渡", "渡", "[SEP]"]);
  // What it does not know is one unknown word, however much of it is known.
  expect(read("ferryboat the")).toEqual(["[CLS]", "[UNK]", "the", "[SEP]"]);
  expect(read("s".repeat(101))).toEqual(["[CLS]", "[UNK]", "[SEP]"]);
  expect(read("")).toEqual(["[CLS]", "[SEP]"]);
});

test("gives the model no more than it reads", () => {
  const long = tokens.of("the ferry ".repeat(500));
  expect(long).toHaveLength(256);
  expect(long.at(-1)).toBe(words.indexOf("[SEP]"));
});
