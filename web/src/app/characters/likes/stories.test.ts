// @vitest-environment node
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Piece } from "../../../protocol/Piece";
import type { SavedMessage } from "../../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import { openMessage } from "../../../engine/saved";
import type { Data } from "../../data";
import { Device, TestServer } from "../../data/testing";
import { storyRecords } from "../story/testing";
import { notThis, wishesInStories } from "./stories";

let server: TestServer;
beforeAll(async () => {
  server = await TestServer.start();
}, 300_000);
afterAll(() => server.stop());

const uuid = () => crypto.randomUUID();
const wish = (text: string, hints: string[]) => ({
  id: uuid(),
  text,
  on: true,
  covered: false,
  hints: hints.map((hint) => ({ id: uuid(), text: hint })),
});

async function played(notes: (persona: Piece) => string[][]) {
  const data: Data = (await Device.open(await server.signUp())).data;
  const records = await storyRecords();
  const robin = records.find((one) => one.collection === "persona")!.content as Piece;
  const story = records.find((one) => one.collection === "chat")!.content as SavedRoleplay;
  robin.wishes = [wish("To dance", ["Music", "A foot taps", "A hand", " "]), wish("A tune", ["A lute"])];
  let after: string | null = null;
  const messages = notes(robin).map((hints, at): SavedMessage => {
    const id = uuid();
    const message = openMessage(
      JSON.stringify({
        id,
        after,
        written: at,
        from: "narrator",
        text: "Snow.",
        hidden: false,
        present: { known: [robin.id] },
        out_of_character: null,
        hints: hints.map((hint) => ({ hint, what: "given" })),
      }),
    );
    after = id;
    return message;
  });
  story.newest = after;
  await data.saveAll(records);
  for (const content of messages) {
    await data.save({ id: content.id, collection: "message", parent: story.id, content });
  }
  return { data, robin, story, messages };
}

test("a wish is on its way from its first hint until the last, or until Not this", async () => {
  const { data, robin, story } = await played(({ wishes }) => [[], [wishes[0]!.hints[0]!.id]]);
  const [first, ...more] = await wishesInStories(data, robin);
  expect(first).toEqual({ story: story.id, name: story.name, wish: robin.wishes[0]!.id, done: false });
  expect(more).toEqual([]);

  expect(await notThis(data, first!)).toBe(true);
  expect(await notThis(data, first!)).toBe(true);
  const kept = await data.get<SavedRoleplay>(story.id);
  expect(kept?.state === "open" && kept.content.wishes).toEqual({ on: true, dropped: [first!.wish] });
  expect(await wishesInStories(data, robin)).toEqual([]);
});

test("Not this for two wishes at once keeps both", async () => {
  const { data, story } = await played(({ wishes }) => [[wishes[0]!.hints[0]!.id]]);
  const about = { story: story.id, name: story.name, done: false };
  const wishes = [uuid(), uuid()];
  await Promise.all(wishes.map((wish) => notThis(data, { ...about, wish })));
  const kept = await data.get<SavedRoleplay>(story.id);
  expect(kept?.state === "open" && kept.content.wishes?.dropped).toEqual(wishes);
});

test("the last hint ends it, and what was rewound does not count", async () => {
  const { data, robin, story, messages } = await played(({ wishes }) => [
    [wishes[0]!.hints[0]!.id],
    [wishes[0]!.hints[2]!.id],
  ]);
  expect((await wishesInStories(data, robin)).map(({ done }) => done)).toEqual([true]);
  const rewound = { ...story, newest: messages[0]!.id };
  await data.save({ id: story.id, collection: "chat", parent: null, content: rewound });
  expect((await wishesInStories(data, robin)).map(({ done }) => done)).toEqual([false]);

  // Nothing of it with other players, or for somebody else whom they play.
  const others = { ...story, personas: [...story.personas, { id: uuid(), kind: "player" as const }] };
  await data.save({ id: story.id, collection: "chat", parent: null, content: others });
  expect(await wishesInStories(data, robin)).toEqual([]);
});
