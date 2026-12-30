import { expect, test } from "vitest";
import { compare } from "./compare";
import { canKeepBoth, nameOf, nameOnMap, titleOf, valueText } from "./words";

const FERRY = "0192c7a0-0000-7000-8000-000000000001";
const names = (id: string) => (id === FERRY ? "The ferry" : undefined);

test("a record goes by its name, or by what it is", () => {
  expect(titleOf("character", { name: "Wren" })).toBe("Wren");
  expect(titleOf("chat", { title: " " })).toBe("A story");
  expect(titleOf("message", { name: "Wren", text: "Good evening" })).toBe("A message from Wren");
  expect(titleOf("memory", undefined)).toBe("A memory");
  expect(titleOf("own", { now: { piece: { name: "Wren" } } })).toBe("Wren, as in one story");
  expect(titleOf("own", { now: { same_as: FERRY } })).toBe("Something that is different in one story");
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

test("when an event comes some time is never shown", () => {
  const plan = (until: number) => ({ starts: [{ sometime: { since: 712, from: 10, until } }], lasts: 14 });
  const said = valueText(plan(2513), () => undefined, "plan");
  expect(said).toContain("Some time, by itself");
  expect(said).not.toMatch(/712|10|2513/);
  // Two devices with other numbers.
  const { clashes } = compare({ plan: plan(20) }, { plan: plan(2513) }, { plan: plan(3513) });
  expect(clashes.length).toBeGreaterThan(0);
  for (const { path, here, there } of clashes) {
    for (const one of [here, there]) expect(valueText(one, () => undefined, path.at(-1))).not.toMatch(/712|10|513/);
  }
});

test("a secret wish is never shown", () => {
  const sam = { name: "Sam", limits: [{ id: FERRY, text: "No spiders", firmness: "never" }], wishes: [{ id: FERRY, text: "Dance" }] };
  expect(valueText(sam, names)).toBe("Name: Sam\nWhat must not happen: Text: No spiders\nFirmness: never");
  expect(valueText({ text: "Hello", hints: [{ hint: FERRY, what: "given" }] }, names)).toBe("Hello");
});

test("a key is never shown whole", () => {
  const shown = valueText({ base_url: "https://ai.example/v1", key: "aaaaaaaaaaaa1234" }, names);
  expect(shown).toBe("Address: https://ai.example/v1\nKey: ends in 1234");
});

test("a clash on a map names no place and no floor", () => {
  const map = (x: number, floor: string) => ({
    name: "Under the inn",
    inside: "loose:crypt",
    spots: [{ place: "loose:crypt", at: [x, 1] }],
    floors: [{ id: "1", name: floor }],
  });
  const { clashes } = compare(map(1, "Hall"), map(2, "Vault"), map(3, "Secret hall"));
  expect(clashes.map(nameOnMap).sort()).toEqual(["Floors", "Where places lie"]);
  expect(titleOf("map", map(1, "Hall"))).toBe("A map inside a place");
});
