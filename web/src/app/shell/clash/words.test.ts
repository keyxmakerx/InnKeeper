import { expect, test } from "vitest";
import { compare } from "./compare";
import { canKeepBoth, nameOf, titleOf, valueText } from "./words";

const FERRY = "0192c7a0-0000-7000-8000-000000000001";
const names = (id: string) => (id === FERRY ? "The ferry" : undefined);

test("a record goes by its name, or by what it is", () => {
  expect(titleOf("character", { name: "Wren" })).toBe("Wren");
  expect(titleOf("chat", { title: " " })).toBe("A story");
  expect(titleOf("message", { name: "Wren", text: "Good evening" })).toBe("A message from Wren");
  expect(titleOf("memory", undefined)).toBe("A memory");
});

test("a clash says which section or field it is about", () => {
  const wren = (text: string, called: string) => ({
    name: "Wren",
    voice: { called },
    sections: [{ id: FERRY, title: "Her past", text }],
  });
  const { clashes, joined } = compare(wren("", ""), wren("a", "b"), wren("c", "d"));
  expect(clashes.map((clash) => nameOf(clash, joined, names)).sort()).toEqual([
    "Her past",
    "How they speak: What the AI calls them",
  ]);
  const past = clashes.find(({ here }) => here === "a")!;
  expect(canKeepBoth(past)).toBe(true);
});

test("values are shown in words", () => {
  expect(valueText(true, names)).toBe("Yes");
  expect(valueText("critical", names, "importance")).toBe("Critical");
  expect(valueText("few_words", names, "wordiness")).toBe("Few words");
  // What a person wrote stays as it is.
  expect(valueText("few_words", names, "text")).toBe("few_words");
  expect(valueText([FERRY], names)).toBe("The ferry");
  expect(valueText("0192c7a0-0000-7000-8000-000000000002", names)).toBe(
    "Something that is not on this device",
  );
  expect(valueText({ service: FERRY, model: "wren-8b" }, names)).toBe(
    "Service: The ferry\nModel: wren-8b",
  );
});

test("a key is never shown whole", () => {
  const shown = valueText({ base_url: "https://ai.example/v1", key: "aaaaaaaaaaaa1234" }, names);
  expect(shown).toBe("Address: https://ai.example/v1\nKey: ends in 1234");
});
