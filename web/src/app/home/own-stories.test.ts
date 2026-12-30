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

async function levelOf(more: object, records: object[] = []) {
  const { data, store } = pretendData();
  const story = { name: "Inn", picture: null, cast: [{ piece: "marta" }], personas: [{ id: "sam", kind: "character" }], newest: null };
  const marta = { id: "marta", collection: "character" as const, content: { name: "Marta", picture: null, age: 40 } };
  await store.saveAll([marta, { id: "story", collection: "chat" as const, content: { ...story, level: "nsfw", ...more } }, ...records] as never);
  const stories = new OwnStories(data);
  await vi.waitFor(() => expect(stories.ready).toBe(true));
  const { level } = stories.rows[0]!;
  stories.close();
  return level;
}

test("a story has the badge of its level only where the level counts", async () => {
  expect(await levelOf({})).toBe("nsfw");
  expect(await levelOf({ level: null })).toBeNull();
  // With others it is as openly told as all of them write.
  expect(await levelOf({ personas: [{ id: "sam", kind: "character" }, { id: "bo", kind: "player" }] })).toBeNull();
  const young = { id: "marta", collection: "character", content: { name: "Marta", picture: null, age: 16 } };
  expect(await levelOf({}, [young])).toBeNull();
  expect(await levelOf({ level: "sfw" }, [young])).toBe("sfw");
  // Younger in this story than elsewhere.
  const own = { id: "own", parent: "story", collection: "own", content: { now: { piece: young.content } } };
  expect(await levelOf({}, [own])).toBeNull();
});

test("a screen that is gone gets nothing more, also when it was still being read for", async () => {
  const { data, store } = pretendData();
  const content = { name: "Inn", picture: null, cast: [], personas: [], newest: null };
  await store.saveAll([{ id: "story", collection: "chat" as const, content }] as never);
  const read = vi.spyOn(data, "list");
  const stories = new OwnStories(data);
  expect(read).toHaveBeenCalled();
  stories.close();
  await new Promise((done) => setTimeout(done, 20));
  expect(stories.rows).toEqual([]);
  expect(stories.ready).toBe(false);
});
