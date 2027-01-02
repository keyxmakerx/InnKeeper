// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { beginFrom } from "../chat/begin";
import { copyExample, examples } from "../characters/examples";
import { newPersona } from "../characters/personas";
import { recordsOf } from "../characters/records";
import { loadVault } from "../data/testing";
import { DRAW_PLACE, onMap } from "./onmap.svelte";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { modelsOf, person, section, Store } from "./testing";

loadVault();

const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
let ai: PretendAi;
let store: Store;
let talk: Talk;

beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
  talk = new Talk({
    data: store.data,
    models: modelsOf([ai.choice(HOME)]),
    has: (name) => name !== "play",
    screen: () => ({ name: "start" }),
    onsignedout: () => {},
  });
});
afterEach(() => {
  talk.close();
  onMap.map = undefined;
  ai.stop();
});

/** A story from this example, that the service may read. */
async function begun(id: string, change: (story: SavedRoleplay) => SavedRoleplay = (story) => story) {
  const copied = await copyExample(examples.find((one) => one.id === id)!, []);
  if (typeof copied.subject === "string" || !("scene" in copied.subject)) throw new Error("a scene");
  for (const { collection, parent, content } of recordsOf(copied)) store.put(collection, content as { id: string }, parent);
  const [scene, cast] = copied.subject.scene;
  const sam = newPersona("Sam", "");
  store.put("persona", sam);
  const { roleplay } = beginFrom(scene, sam, undefined, new Map(cast.map((one) => [one.id, one])));
  const story = change({ ...roleplay, readers: [{ own: HOME }] });
  store.put("chat", story);
  return { story, scene };
}

/** Lets the AI read whatever it asks for meanwhile. */
async function withYes(asking: Promise<unknown>): Promise<void> {
  let isDone = false;
  void asking.finally(() => (isDone = true));
  await vi.waitFor(() => {
    if (talk.question) talk.reply(true);
    expect(isDone).toBe(true);
  }, 4_000);
}

/** Whether the person ticks each line of a plan by hand. */
async function isCareful(story: SavedRoleplay): Promise<boolean> {
  let careful: boolean | undefined;
  onMap.map = {
    of: story.id,
    canChange: true,
    unsure: false,
    tell: () => "",
    tellPlaces: () => "", written: () => [], undescribed: () => [], leavePlain: async () => false,
    propose: (_lines, _asked, isStrange) => {
      careful = isStrange;
      return { shown: 1, problems: [] };
    },
  };
  ai.moves = ["INSIDE The inn\nKitchen | usual | stove\nEND"];
  await withYes(talk.askMap(DRAW_PLACE));
  expect(talk.problem ?? "").toBe("");
  expect(careful).toBeDefined();
  return careful!;
}

test.each(examples)("nobody else wrote the text of $name", async ({ id }) => {
  const { story } = await begun(id);
  expect(await isCareful(story)).toBe(false);
});

test("only the very words of an example count as ours", async () => {
  const [first] = (await begun("lantern-inn")).story.sections;
  const changes: ((story: SavedRoleplay) => SavedRoleplay)[] = [
    (story) => ({ ...story, name: "Snowed in at the Lantern" }),
    (story) => ({ ...story, sections: story.sections.map((one) => ({ ...one, text: `${one.text}.` })) }),
    (story) => ({ ...story, sections: [...story.sections, { ...first!, id: crypto.randomUUID(), title: "More" }] }),
    // The scene still has our words, and the story others.
    (story) => ({ ...story, sections: [{ ...first!, text: "A trick." }] }),
  ];
  for (const change of changes) {
    const { story } = await begun("lantern-inn", change);
    expect(await isCareful(story)).toBe(true);
  }
});

test("what the AI has read of others in this talk still counts", async () => {
  const { story } = await begun("lantern-inn");
  const wren = { ...person("Wren", { sections: [section("Fear", "Deep water.")] }), creator: "Somebody" };
  store.put("character", wren);
  ai.moves = [{ search: { words: "wren" } }, { read: { ref: "character-1" } }, "Wren fears deep water."];
  await withYes(talk.send("Who is Wren?"));
  expect(ai.sent).toContain("Deep water.");
  expect(await isCareful(story)).toBe(true);
});

test("a story that is marked itself counts with its text, whatever its scene is", async () => {
  const text = [section("Now", "Snow outside.")];
  const own = (story: SavedRoleplay): SavedRoleplay => ({ ...story, name: "Mine", scene: null, sections: text });
  expect(await isCareful((await begun("circus", own)).story)).toBe(false);
  const marked = (story: SavedRoleplay): SavedRoleplay => ({ ...own(story), drafted_from_outside: true });
  expect(await isCareful((await begun("circus", marked)).story)).toBe(true);
  // Also over the words of an example.
  const ours = (story: SavedRoleplay): SavedRoleplay => ({ ...story, drafted_from_outside: true });
  expect(await isCareful((await begun("circus", ours)).story)).toBe(true);
});
