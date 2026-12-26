import { expect, test, vi } from "vitest";
import { pretendData } from "../chat/testing";
import { OwnStories } from "./own-stories.svelte";

const said = (id: string, after: string | null, known: string[], place: string) => ({
  id,
  collection: "message" as const,
  content: {
    after,
    from: { character: "marta" },
    present: { known },
    written: 5,
    stamp: { stamp: { place, time: "Dusk" }, by_hand: false },
  },
});

async function lineOf(more: object) {
  const { data, store } = pretendData();
  await store.saveAll([
    said("one", null, ["sam", "marta"], "The common room"),
    said("two", "one", ["marta"], "The hidden cellar"),
    {
      id: "story",
      collection: "chat" as const,
      content: {
        name: "Inn", picture: null, cast: [], personas: [{ id: "sam", kind: "character" }], playing: "sam",
        newest: "two", stamps: "shown", elsewhere: [], ...more,
      },
    },
  ] as never);
  const stories = new OwnStories(data);
  await vi.waitFor(() => expect(stories.now).toBeDefined());
  const { line } = stories.now!;
  stories.close();
  return line;
}

test("where the story is leaves out what is covered while it is played", async () => {
  expect(await lineOf({})).toBe("The common room · Dusk");
  expect(await lineOf({ newest: "one" })).toBe("The common room · Dusk");
});

test("nothing is said where the place is not shown, or the group has split up", async () => {
  expect(await lineOf({ stamps: "background" })).toBe("");
  expect(await lineOf({ elsewhere: [{ id: "a", people: ["marta"] }] })).toBe("");
});
