// @vitest-environment node
import { beforeAll, expect, test } from "vitest";
import type { PublicScene } from "../../protocol/PublicScene";
import type { PublicStory } from "../../protocol/PublicStory";
import type { Share } from "../../protocol/Share";
import { loadVault } from "../data/testing";
import { examples, readExample } from "../characters/examples";
import { around, contentsOf, nameOf, placeAt } from "./contents";
import { dayText, isOver } from "./days";

beforeAll(loadVault);

/** Fields that hold a fixed word, which the page shows in its own words or not at all. */
const FIXED = new Set([
  ..."accent icon reader built_in place style speaks order wordiness also_rule from importance again".split(" "),
]);

/** Puts another word into every text of a share, and returns them. */
function mark(share: Share): string[] {
  const words: string[] = [];
  const next = () => words[words.push(`word${words.length}.`) - 1]!;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (typeof value !== "object" || value === null) return;
    for (const [key, inside] of Object.entries(value)) {
      const at = value as Record<string, unknown>;
      // A stamp has a place of its own, in words.
      const fixed = FIXED.has(key) && !(key === "place" && "time" in value);
      if (key === "tags" || key === "any" || key === "also") at[key] = [next()];
      else if (typeof inside === "string" && !fixed) at[key] = next();
      else visit(inside);
    }
  };
  visit(share);
  return words;
}

async function filled(): Promise<Share> {
  const story = JSON.parse(JSON.stringify(await readExample(examples[0]!))) as PublicStory;
  if (typeof story.body === "string" || !("scene" in story.body)) throw new Error("a scene");
  const { scene } = story.body;
  const accent = null;
  scene.page.blocks = [
    { heading: { text: "", accent } },
    { text: { text: "", accent } },
    "divider",
    { picture: { picture: 0, description: "" } },
  ];
  scene.cast[0]!.piece.sections[0]!.traits = [{ name: "", text: "" }];
  scene.cast[0]!.piece.ties = [
    { to: null, name: "", what: "", line: "", reader: "character" },
    { to: scene.cast[1]!.piece.number, name: "", what: "", line: "", reader: "narrator" },
  ];
  scene.groups = [{ number: 900, name: "" }];
  scene.cast[0]!.group = 900;
  const stamp = { time: "", place: "" };
  scene.openings[0]!.stamp = stamp;
  scene.cast[0]!.piece.voice!.openings = [{ title: "", text: "", group: false, stamp: { ...stamp } }];
  story.kinds = [{ number: 901, name: "", accent: "teal", icon: "star", people: true }];
  scene.cast[1]!.piece.kind = { own: 901 };
  const event = story.books.flatMap(({ pieces }) => pieces).find(({ plan }) => plan)!;
  event.plan!.starts = [{ words: { ...event.usage.words } }, { reached: { point: "", watched: true } }];
  event.plan!.outcomes = [{ id: 1, point: "", watched: true, fact: "", unnoticed: false }];
  return {
    explicit: false,
    adults_in_messages: false,
    story,
    pictures: [],
    play: {
      people: [{ name: "", age: 30, character: null }],
      places: [],
      messages: [{ from: "gone", name: "", text: "", present: null, stamp: { ...stamp } }],
      note: { text: "", below: 4 },
      instructions: "",
      closing: "",
      lore_fits: true,
    },
  };
}

test("every text in a share is shown", async () => {
  const share = await filled();
  const words = mark(share);
  expect(words.length).toBeGreaterThan(80);
  const shown = JSON.stringify(contentsOf(share));
  expect(words.filter((word) => !shown.includes(word))).toEqual([]);
  // The ages and pictures too.
  expect(shown).toContain('"30"');
  expect(contentsOf(share).groups[0]!.pictures).toContain(0);
});

test("lore that is switched off says so", async () => {
  const share = await filled();
  share.story.books[0]!.pieces[0]!.usage.enabled = false;
  expect(contentsOf(share).groups.filter(({ off }) => off)).toHaveLength(1);
});

test("a place is told in words", async () => {
  const share = await filled();
  expect(nameOf(share)).toBe("Snowed In at the Lantern");
  share.play!.messages[0]!.text = "Robin.";
  expect(placeAt(share, "/play/messages/0/text")).toEqual({ where: "Message 1", text: "Robin." });
  const { where } = placeAt(share, "/story/body/scene/cast/0/piece/sections/0/text");
  expect(where).toMatch(/Marta Quill, Profile$/);
  expect(placeAt(share, "/story/nothing/here").text).toBe("");
  const { scene } = share.story.body as { scene: PublicScene };
  scene.cast[0]!.piece.ties = [{ to: null, name: "Tobias", what: "brother", line: "Taught Robin.", reader: "everyone" }];
  const line = placeAt(share, "/story/body/scene/cast/0/piece/ties/0/line");
  expect(line).toEqual({ where: expect.stringMatching(/Marta Quill, connection to Tobias$/), text: "Taught Robin." });
});

test("the words around a name are found in a long text", () => {
  const text = `${"far ".repeat(100)}and ROBIN sat${" down".repeat(100)}`;
  expect(around(text, ["Robin Vale"])).toMatch(/^…far .*and ROBIN sat down.*…$/);
  expect(around("Short.", ["Robin"])).toBe("Short.");
});

test("a link works on its last day", () => {
  const day = Date.UTC(2026, 11, 29) / 1000;
  expect(dayText(day)).toContain("2026");
  expect(isOver(day, Date.UTC(2026, 11, 29, 23, 59))).toBe(false);
  expect(isOver(day, Date.UTC(2026, 11, 30))).toBe(true);
});
