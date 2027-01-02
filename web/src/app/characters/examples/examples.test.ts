// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { checkStory, EngineError } from "../../../engine";
import { storyMap } from "../../../engine/map";
import type { PublicStory } from "../../../protocol/PublicStory";
import { initSync } from "../../../wasm/inn_wasm";
import { beginFrom } from "../../chat/begin";
import { faceOf, faces } from "../faces";
import { looks } from "../faces/looks";
import type { Named } from "../outside";
import { newPersona } from "../personas";
import { recordsOf } from "../records";
import { copyExample, examples, readExample } from ".";
import { isOurs, isOurThing, OURS, printOf, printOfThing } from "./ours";
import things from "./things.json";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

function sceneOf(story: PublicStory) {
  if (typeof story.body === "string" || !("scene" in story.body)) throw new Error("a scene");
  return story.body.scene;
}

const all = (story: PublicStory) => [
  ...sceneOf(story).cast.map((member) => member.piece),
  ...story.books.flatMap((book) => book.pieces),
];

describe.each(examples)("$name", (example) => {
  test("keeps to the rules, and the list says what it is", async () => {
    // Reading it checks it.
    const story = await readExample(example);
    const scene = sceneOf(story);
    const { name, summary, tags, cast } = example;
    expect({ name, summary, tags }).toEqual({
      name: scene.name,
      summary: scene.summary,
      tags: scene.tags,
    });
    expect(cast.map((one) => one.name)).toEqual(scene.cast.map((member) => member.piece.name));
    // Each of them exists.
    for (const { face } of cast) if (face) expect(faceOf(face)).toBeTruthy();
  });

  test("shows what a story can hold", async () => {
    const story = await readExample(example);
    expect(sceneOf(story).cast.length).toBeGreaterThanOrEqual(3);
    expect(sceneOf(story).openings.length).toBeGreaterThanOrEqual(2);
    const kinds = story.books.flatMap((book) => book.pieces).map((piece) => piece.kind);
    for (const kind of ["place", "event", "rule"]) {
      expect(kinds).toContainEqual({ built_in: kind });
    }
    const readers = all(story).flatMap((piece) => piece.sections.map((s) => s.reader));
    expect(new Set(readers)).toEqual(new Set(["everyone", "character", "narrator"]));
  });

  test("everyone real is an adult", async () => {
    for (const piece of all(await readExample(example))) {
      if (piece.age !== null) expect(piece.age, piece.name).toBeGreaterThanOrEqual(18);
      const isPerson = "built_in" in piece.kind && piece.kind.built_in === "person";
      if (isPerson && piece.voice) expect(piece.age, piece.name).not.toBeNull();
    }
  });

  test("nobody grown wears a face that looks under 18", () => {
    for (const { name, face } of example.cast) {
      // Those with a word for a name were cut for their story.
      const look = looks[Number(face)];
      if (look) expect(look.ages[0], name).toBeGreaterThanOrEqual(18);
    }
  });

  test("a copy is the user's own", async () => {
    const [one, two] = [await copyExample(example, []), await copyExample(example, [])];
    if (typeof one.subject === "string" || !("scene" in one.subject)) throw new Error("a scene");
    const [scene, cast] = one.subject.scene;
    expect(scene.name).toBe(example.name);
    expect(scene.level).toBe(example.level ?? null);
    expect(scene.cast.map((member) => member.piece)).toEqual(cast.map((piece) => piece.id));
    expect(scene.books).toEqual(one.books.map(({ book }) => book.id));
    const ids = (copied: typeof one) =>
      JSON.stringify(copied).match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) ?? [];

    const records = recordsOf(one);
    const lore = one.books.flatMap(({ pieces }) => pieces);
    expect(records).toHaveLength(one.kinds.length + one.books.length + lore.length + cast.length + 1);
    expect(records.at(-1)).toMatchObject({ id: scene.id, collection: "scene", parent: null });
    for (const [n, { collection, parent }] of records.entries()) {
      const above = records.findIndex(({ id }) => id === parent);
      if (collection === "lore") expect(above).toBeGreaterThanOrEqual(0);
      else expect(parent).toBeNull();
      expect(above).toBeLessThan(n);
    }

    expect(ids(one).length).toBeGreaterThan(0);
    const others = new Set(ids(two));
    expect(ids(one).filter((id) => others.has(id))).toEqual([]);
  });
});

test("a story that begins from an example is known by its own words", async () => {
  const stories = await Promise.all(
    examples.map(async (example) => {
      const { subject } = await copyExample(example, []);
      if (typeof subject === "string" || !("scene" in subject)) throw new Error("a scene");
      const [scene, cast] = subject.scene;
      const byId = new Map(cast.map((one) => [one.id, one]));
      return beginFrom(scene, newPersona("Sam", ""), scene.openings[0], byId).roleplay;
    }),
  );
  // Changed one of the texts? Then add its new line. The old one can stay, for stories that began before.
  const prints = await Promise.all(stories.map(printOf));
  expect(OURS).toEqual(expect.arrayContaining(prints));
  expect(new Set(prints).size).toBe(examples.length);

  for (const story of stories) {
    const [first, ...others] = story.sections;
    expect(await isOurs(story)).toBe(true);
    // What an AI is not told of the place does not count, and all that it is told does.
    expect(await isOurs({ ...story, sections: [...story.sections, { ...first!, reader: "nobody" }] })).toBe(true);
    expect(await isOurs({ ...story, name: `${story.name}!` })).toBe(false);
    expect(await isOurs({ ...story, sections: [...story.sections, { ...first!, text: "x".repeat(2_000) }] })).toBe(false);
    const changed = story.sections.map((one) => ({ ...one, text: one.text.replace("e", "a") }));
    expect(await isOurs({ ...story, sections: changed })).toBe(false);
    expect(await isOurs({ ...story, sections: others })).toBe(false);
  }
});

/** What an AI may well call a room later on, and the place that it belongs to. */
const rooms: Record<string, string[]> = {
  "lantern-inn": ["The common room", "Marta's kitchen"],
  "station-nine": ["The radio room", "The mess", "Workshop"],
  "marrow-street": ["The shop", "The back of the shop"],
  "low-season": ["The kitchen", "The pub"],
  engagement: ["The ballroom", "The terrace"],
  circus: ["The big tent", "The cook tent"],
  "winter-guest": ["The dining room", "The music room"],
  "halcyon-deck": ["The bar", "The store room"],
  "qasr-amar": ["The square", "Leyla's stall"],
  "night-train": ["The bar", "The corridor"],
  "dragon-library": ["The night desk", "The gallery"],
  "under-the-bakery": ["The shop", "The bridge"],
};

test.each(examples)("the map of $name has one place where the story begins", async (example) => {
  const { subject, books } = await copyExample(example, []);
  if (typeof subject === "string" || !("scene" in subject)) throw new Error("a scene");
  const [scene, cast] = subject.scene;
  const persona = newPersona("Sam", "");
  const pieces = [...cast, ...books.flatMap((book) => book.pieces)];
  for (const opening of scene.openings) {
    const { roleplay, first } = beginFrom(scene, persona, opening, new Map(cast.map((one) => [one.id, one])));
    const later = rooms[example.id]!.map((place) => ({
      ...first!,
      id: crypto.randomUUID(),
      stamp: { stamp: { time: "Later", place }, by_hand: false },
    }));
    const { places } = storyMap({
      story: roleplay.id,
      persona: persona.id,
      settings: roleplay.map,
      maps: [],
      people: [persona, ...cast].map(({ id, name }) => ({ id, name })),
      pieces,
      messages: [first!, ...later],
      ledger: roleplay.ledger,
    });
    const names = places.map(({ name }) => name);
    const own = pieces.map(({ name }) => name);
    expect(names.filter((name) => !own.includes(name)), opening.title).toEqual([]);
    expect(names.length).toBeGreaterThan(0);
  }
});

test("a story takes the level over once, and what is for adults has only adults in it", async () => {
  const levels = examples.filter(({ level }) => level).map(({ id, level }) => [id, level]);
  expect(levels).toEqual([["winter-guest", "nsfw"], ["halcyon-deck", "nsfw"]]);
  for (const example of examples.filter(({ level }) => level)) {
    for (const piece of all(await readExample(example))) {
      const isPerson = "built_in" in piece.kind && piece.kind.built_in === "person";
      if (isPerson) expect(piece.age, piece.name).toBeGreaterThanOrEqual(18);
    }
    const { subject } = await copyExample(example, []);
    if (typeof subject === "string" || !("scene" in subject)) throw new Error("a scene");
    const [scene, cast] = subject.scene;
    const people = new Map(cast.map((one) => [one.id, one]));
    const begin = () => beginFrom(scene, newPersona("Sam", ""), undefined, people).roleplay;
    const story = begin();
    expect(story.level).toBe("nsfw");
    scene.level = null;
    expect(story.level).toBe("nsfw");
    expect(begin().level).toBeNull();
  }
});

test("there are 128 faces to choose from", () => {
  expect(new Set(faces).size).toBe(128);
});

test("an item that breaks a rule is refused with a code", async () => {
  const story = structuredClone(await readExample(examples[0]!));
  sceneOf(story).name = "";
  expect(() => checkStory(story, false, 0)).toThrow(EngineError);
});

/** All that comes from changing one text of it, but for ids. */
function oneLetterMore(what: unknown): unknown[] {
  if (typeof what === "string") return /^[0-9a-f-]{36}$/.test(what) ? [] : [`${what}x`];
  if (Array.isArray(what)) return what.flatMap((one, at) => oneLetterMore(one).map((other) => what.with(at, other)));
  if (typeof what !== "object" || what === null) return [];
  return Object.entries(what).flatMap(([key, one]) => (key === "level" ? [] : oneLetterMore(one).map((other) => ({ ...what, [key]: other }))));
}

test("each thing of an example is known by its own words", async () => {
  const records = (await Promise.all(examples.map(async (example) => recordsOf(await copyExample(example, []))))).flat() as unknown as Named[];
  const prints = [...new Set(await Promise.all(records.map(printOfThing)))];
  // Changed one of the texts? Then put its new line into `things.json`. The old one
  // stays, for stories that began before.
  expect(prints.filter((one) => !(things as string[]).includes(one))).toEqual([]);

  for (const { collection, id, content: whole } of records) {
    // What came with the app stays so, whatever the person makes of it. Anybody else's mark wins.
    expect(whole.shipped).toBe(true);
    const isStill = (change: object) => isOurThing({ collection, content: { ...whole, ...change } as Named["content"] });
    expect(await isStill({ name: "Somebody else", summary: "Changed." })).toBe(true);
    for (const change of [{ drafted_from_outside: true }, { creator: "Somebody" }, { creator: "" }, { kept: { a: "" } }]) expect(await isStill(change)).toBe(false);

    // Without it, as older versions copied it, the words decide.
    const { shipped: _, ...content } = whole;
    const is = (change: object, where = collection) => isOurThing({ collection: where, content: { ...content, ...change } as Named["content"] });
    expect(await is({})).toBe(true);
    // Another copy has other ids, and a picture.
    expect(await is({ id: crypto.randomUUID(), picture: id })).toBe(true);
    const { name } = content as unknown as { name: string };
    const others = [
      { name: `${name}!` }, { summary: "A trick." }, { tags: ["A trick."] }, { more: "A trick." }, { more: null }, { id: "A trick." }, { picture: "A trick." },
      { links: ["A trick."] }, { kind: { own: crypto.randomUUID() } }, { creator: "Somebody" }, { creator: "" }, { kept: { a: "" } }, { drafted_from_outside: true },
    ];
    for (const change of others) expect(await is(change)).toBe(false);
    // One letter more, in each text that it has.
    for (const changed of oneLetterMore(content)) expect(await isOurThing({ collection, content: changed as Named["content"] })).toBe(false);
    expect(await is({}, "persona")).toBe(false);
    // Only on a scene these are the person's own.
    for (const change of [{ level: "nsfw" }, { note: { text: "Slowly." } }]) expect(await is(change)).toBe(collection === "scene");
  }
});
