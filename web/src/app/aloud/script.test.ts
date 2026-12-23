import { expect, test } from "vitest";
import { NARRATOR, PAUSES, type Reading, script } from "./script";

const people = [
  { id: "odile", name: "Odile Marsh" },
  { id: "bram", name: "Bram" },
  { id: "will", name: "Will" },
];
const read = (message: string, author = "odile", more: Partial<Reading> = {}) =>
  script(message, { author, people, ...more });
const says = (message: string, author?: string) =>
  read(message, author).map(({ who, text }) => `${who}: ${text}`);

test("in one block, the character says what is in quotes and the rest is told", () => {
  const curly = "She looks up. “We’re closed.” She wipes the counter. “Come back at dawn.”";
  const told = [
    "narrator: She looks up.",
    "odile: We’re closed.",
    "narrator: She wipes the counter.",
    "odile: Come back at dawn.",
  ];
  expect(says(curly)).toEqual(told);
  expect(says(curly.replace(/[“”]/g, '"'))).toEqual(told);
  expect(says(curly.replaceAll("“", "«").replaceAll("”", "»"))).toEqual(told);
  expect(says(curly.replaceAll("“", "„").replaceAll("”", "“"))).toEqual(told);
  expect(says(curly.replaceAll("“", "‘").replaceAll("”", "’"))).toEqual(told);
});

test("a quote that was never closed does not turn the rest around", () => {
  expect(says('She nods. "Come in. "Sit down." She points at a chair.')).toEqual([
    "narrator: She nods.",
    "odile: Come in. Sit down.",
    "narrator: She points at a chair.",
  ]);
  expect(says('"Come in.\nShe points at a chair. "Sit."').at(-2)).toBe(
    "narrator: She points at a chair.",
  );
});

test("between stars is what somebody does, and the rest is said", () => {
  expect(
    says("*She sighs and puts the lamp down.* We're closed, love. *points at the door* Out!"),
  ).toEqual([
    "narrator: She sighs and puts the lamp down.",
    "odile: We're closed, love.",
    "narrator: points at the door.",
    "odile: Out!",
  ]);
});

test("a thought or a stressed word between stars in a told story is told", () => {
  const thought = "*What was that noise?* She turns to the door, and her hand finds the lamp.";
  expect(new Set(read(thought).map(({ who }) => who))).toEqual(new Set([NARRATOR]));
  expect(says("The door is *very* old.")).toEqual(["narrator: The door is very old."]);
  expect(says('*She nods.* "Fine." She waits.').map((line) => line.split(":")[0])).toEqual([
    "narrator",
    "odile",
    "narrator",
  ]);
});

test("in a block with several people, each line goes to the one it names", () => {
  const block =
    'Odile lowers the lamp. "We are closed." "Please," says Bram, "only one crossing." "No," Odile replies. Bram smiles. "I have gold."';
  expect(
    read(block, NARRATOR)
      .filter(({ who }) => who !== NARRATOR)
      .map(({ who, text }) => [who, text]),
  ).toEqual([
    ["odile", "We are closed."],
    ["bram", "Please,"],
    ["bram", "only one crossing."],
    ["odile", "No,"],
    ["bram", "I have gold."],
  ]);
  // Somebody's own message can hold a line of another.
  expect(says('"Go away." "Never," said Bram.')).toEqual([
    "odile: Go away.",
    "bram: Never,",
    "narrator: said Bram.",
  ]);
});

test("a line that nobody is named for stays with whoever wrote it", () => {
  expect(says('Rain falls. "Who is there?"', NARRATOR)[1]).toBe("narrator: Who is there?");
  expect(says('"I will." She nods.')[0]).toBe("odile: I will.");
  expect(says('will he come? "yes" says will')).toContain("will: yes.");
});

test("a name in front of a line is not read, the voice says who it is", () => {
  expect(
    says(
      "**Odile:** We're closed.\nBram: *smiles* Only one crossing.\nNarrator: Rain falls.",
      NARRATOR,
    ),
  ).toEqual([
    "odile: We're closed.",
    "narrator: smiles.",
    "bram: Only one crossing.",
    "narrator: Rain falls.",
  ]);
});

test("a script as small models write it is read as one", () => {
  const scene =
    "ODILE:\n(sighing)\nCome in, then.\n\nBram walks in.\n\n**Bram:** (smiles) Thank you.";
  expect(says(scene, NARRATOR)).toEqual([
    "narrator: sighing.",
    "odile: Come in, then.",
    "narrator: Bram walks in.",
    "narrator: smiles.",
    "bram: Thank you.",
  ]);
});

test("small letters and missing marks still give sentences and breaths", () => {
  expect(
    says("she stops. he looks up, mr. reed too. nobody speaks for quite a long while after that"),
  ).toEqual([
    "narrator: she stops. he looks up, mr. reed too.",
    "narrator: nobody speaks for quite a long while after that.",
  ]);
  const breathless =
    "she looks at him for a long time and wonders if he is telling the truth but the rain keeps drumming on the roof so she steps aside and lets him in";
  const [first] = read(breathless);
  expect(first!.text).toContain(", but the rain");
  expect(first!.text.replaceAll(",", "")).toBe(`${breathless}.`);
});

test("a long sentence is cut, and nothing of it is lost", () => {
  const words = "word ".repeat(2000).trim();
  for (const message of [words, "a".repeat(5000), `${"the river rose, ".repeat(60)}and fell.`]) {
    const parts = read(message);
    expect(parts.every(({ text }) => text.length <= 241)).toBe(true);
    expect(
      parts
        .map(({ text }) => text)
        .join("")
        .replace(/[\s.]/g, ""),
    ).toBe(message.replace(/[\s.]/g, ""));
  }
});

test("no symbol is read out", () => {
  const messy =
    "# __She__ ~grins~ at [him](https://example.org/a_b) 👋🏽 <3 :) and w-waves -- https://example.org/x <br> `now`...";
  expect(says(messy)).toEqual(["narrator: She grins at him and waves — now…"]);
  expect(read('***\n\n…\n\n👋 ""')).toEqual([]);
});

test("the author can read all of it", () => {
  const parts = read("She nods. “Fine.”", "odile", { whole: true });
  expect(new Set(parts.map(({ who }) => who))).toEqual(new Set(["odile"]));
});

test("silence is short inside a sentence, longer when somebody else speaks, longest at a new scene", () => {
  const pauses = read(
    "“Yes,” she says. She nods.\nRain falls on the river and on the old ferry house. “Well?”\n***\nMorning.",
  ).map(({ pause }) => pause);
  expect(pauses).toEqual([0, PAUSES.within, PAUSES.paragraph, PAUSES.turn, PAUSES.scene]);
});

test("a hostile message is split quickly", () => {
  const began = performance.now();
  for (const piece of ['"', "*", "'a.", "[", "<a", "Odile ", "a-", "- ", "“ ", "e.g. ", "( "]) {
    read(piece.repeat(20_000 / piece.length), NARRATOR);
  }
  expect(performance.now() - began).toBeLessThan(3000);
});

test("a long text with many people is split in no time", () => {
  const crowd = Array.from({ length: 100 }, (_, at) => ({ id: `p${at}`, name: `Guest${at} Vale` }));
  const long = "“Oh.” He nods. ".repeat(1300);
  const began = performance.now();
  expect(script(long, { author: "p1", people: crowd }).length).toBeGreaterThan(2000);
  expect(performance.now() - began).toBeLessThan(1500);
});

test("a long number goes out in short parts, and a short one stays whole", () => {
  const parts = script(`The label says ${"9081726354".repeat(24)}.`, { author: "p1", people: [] });
  expect(parts.length).toBeGreaterThan(5);
  expect(parts.every(({ text }) => text.replace(/\D/g, "").length <= 40)).toBe(true);
  const digits = parts.map(({ text }) => text.replace(/\D/g, "")).join("");
  expect(digits).toBe("9081726354".repeat(24));

  const prices = "They paid 12,345 coins at 10:45 and 67,890 at 11:30, ".repeat(6);
  const said = script(prices, { author: "p1", people: [] });
  expect(said.length).toBeGreaterThan(1);
  for (const { text } of said) {
    expect(text.match(/\d[\d,:]*\d/g)?.every((one) => /^\d\d(,\d{3}|:\d\d)$/.test(one))).toBe(true);
  }
});
