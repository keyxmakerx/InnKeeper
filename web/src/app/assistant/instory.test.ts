// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { Story } from "../chat/story.svelte";
import { playInn } from "../chat/testing";
import { uncovered } from "../chat/uncovered.svelte";
import { loadVault } from "../data/testing";
import { StoryMemory, WITHOUT_AI } from "../memory/memory.svelte";
import type { Screen } from "../shell/address";
import { opener } from "./opener.svelte";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { modelsOf } from "./testing";

loadVault();

let ai: PretendAi;
let talk: Talk;
beforeEach(async () => {
  ai = await PretendAi.start();
});
afterEach(() => {
  talk.close();
  ai.stop();
  uncovered.always = false;
  opener.entry = undefined;
});

/** The inn story with three more messages. Sam, whom the person plays, misses the second. */
async function inn(at: (story: Story) => Screen = ({ id }) => ({ name: "play", story: id })) {
  const played = await playInn();
  const { story, data, who } = played;
  const [marta, osric] = [who.Marta.character, who.Osric.character];
  const sam = story.saved!.playing;
  const say = async (text: string, known: string[], more: Partial<SavedMessage> = {}) => {
    const message = { ...story.message({ from: "narrator", name: "", text, present: { known } }), ...more };
    await story.save([message], (now) => ({ ...now, newest: message.id }));
    return message.id;
  };
  const wears = { whose: marta, line: { piece: "Apron" }, now: "covered in flour", secret: false, by_hand: true };
  const hides = { whose: osric, line: { other: "Letter" }, now: "in his boot", secret: true, by_hand: true };
  await say("Marta pours the tea.", [marta, osric, sam], { ledger: { read: 0, changes: [wears] } });
  const apart = await say("Osric BURIES THE LANTERN behind the barn.", [osric], { ledger: { read: 0, changes: [hides] } });
  await say("Osric comes back with muddy boots.", [marta, osric, sam]);
  await story.save([], (now) => ({ ...now, ledger: { ...now.ledger, runs: "by_itself" } }));
  const [service] = story.saved!.readers;
  if (!service || !("own" in service)) throw new Error("no service");
  talk = new Talk({
    data,
    models: modelsOf([ai.choice(service.own)]),
    has: () => true,
    screen: () => at(story),
    onsignedout: () => {},
  });
  return { ...played, marta, osric, sam, apart };
}
/** On the page of the story, with Marta open there. */
async function innOpenAt() {
  const played = await inn(({ id }) => ({ name: "write", story: id }));
  opener.entry = played.marta;
  return played;
}
const original = (store: Awaited<ReturnType<typeof inn>>["store"], id: string) => {
  const item = store.items.get(id);
  return item?.state === "open" ? (item.content as Piece) : undefined;
};
const allow = async () => {
  await vi.waitFor(() => expect(talk.question).not.toBeNull());
  talk.reply(true);
};

test("what is covered for the person is not told, unless they always want to see it", async () => {
  const { story } = await inn();
  ai.moves = [{ read: { ref: "story-1" } }, { read: { ref: "story-1", words: "lantern barn" } }, "Tea."];
  await talk.send("What happened so far?");
  expect(ai.sent).toContain("muddy boots");
  expect(ai.sent).toContain("They see that it is covered");
  expect(ai.sent).not.toContain("BURIES");
  expect(ai.results[0]).toMatchObject({ text: "No message that you may read has these words." });

  uncovered.always = true;
  ai.moves = [{ read: { ref: "story-1", words: "lantern BARN" } }, "He did."];
  await talk.send("And Osric?");
  const [{ text }] = ai.results as [{ text: string }];
  expect(text).toBe("Narrator: Osric BURIES THE LANTERN behind the barn.");
  expect(story.branch.length).toBeGreaterThan(2);
});

test("it reads the Ledger and what is remembered, as far as the person's own character knows", async () => {
  const { story, data, marta, osric, sam } = await inn();
  const memory = new StoryMemory({ ...WITHOUT_AI, data, story });
  await memory.open();
  const write = async (title: string, text: string, only: string[]) =>
    expect(await memory.act({ type: "write", kind: "event", wording: { title, text, about: [], pieces: [], keywords: [], known_by: { only } } })).toBe(true);
  await write("Tea", "Marta makes strong tea.", [marta, sam]);
  await write("Barn", "THE LANTERN LIES BEHIND THE BARN.", [osric]);
  memory.close();

  ai.moves = [{ read: { ref: "story-1", part: "ledger" }, "read#2": { ref: "story-1", part: "remembered" } }, "Done."];
  await talk.send("What does Marta wear?");
  const [ledger, remembered] = ai.results as { text: string }[];
  expect(ledger!.text).toContain("wears Apron: covered in flour");
  expect(ledger!.text).not.toContain("Letter");
  expect(remembered!.text).toBe("- Tea: Marta makes strong tea. (known to Marta Quill)");
  expect(ai.sent).not.toContain("BEHIND THE BARN");

  uncovered.always = true;
  ai.moves = [{ read: { ref: "story-1", part: "ledger" }, "read#2": { ref: "story-1", part: "remembered" } }, "Done."];
  await talk.send("And now all of it");
  const [all, both] = ai.results as { text: string }[];
  expect(all!.text).toContain("Letter: in his boot (secret)");
  expect(both!.text).toContain("BEHIND THE BARN");
});

test("a part of a story asks for the same permission as all of it", async () => {
  const { story } = await inn();
  await story.save([], (now) => ({ ...now, readers: [] }));
  ai.moves = [{ read: { ref: "story-1", part: "ledger" } }, "All right."];
  const sent = talk.send("What does Marta wear?");
  await vi.waitFor(() => expect(talk.question?.things[0]?.name).toBe(story.saved!.name));
  talk.reply(false);
  await sent;
  expect(ai.sent).not.toContain("flour");
});

test("on the page of a story somebody is read and changed as they are there", async () => {
  const { story, store, marta } = await innOpenAt();
  await story.changeHere(marta, (now) => ({ ...now, summary: "Limps since the storm." }));
  ai.moves = [
    { read: { ref: "character-2" } },
    { draft: { ref: "character-2", line: "Limps, and sells the inn." } },
    "Look at the draft.",
  ];
  const sent = talk.send("Let her sell the inn");
  await sent;
  expect(ai.asked[0]!.messages.at(-1)!.content).toContain("open on it: ref character-2");
  expect(ai.sent).toContain("Limps since the storm.");
  const [draft] = talk.drafts.all;
  expect(draft).toMatchObject({ only: { id: story.id } });
  const [line] = draft!.fields;
  expect(line!.before).toBe("Limps since the storm.");
  expect(original(store, marta)!.summary).not.toContain("Limps");

  await talk.drafts.keep(draft!, line!.id);
  expect(draft!.problem).toBe("");
  await vi.waitFor(() => expect(story.pieces.get(marta)!.summary).toBe("Limps, and sells the inn."));
  expect(original(store, marta)!.summary).not.toContain("Limps");
  await talk.drafts.undo(draft!, line!.id);
  await vi.waitFor(() => expect(story.pieces.get(marta)!.summary).toBe("Limps since the storm."));
  expect(talk.draftPlace(draft!)).toBe(`#/story/${story.id}/write/${marta}`);
});

test("anywhere else the original is read and changed", async () => {
  const { story, store, marta } = await inn(() => ({ name: "collection" }));
  await story.changeHere(marta, (now) => ({ ...now, summary: "Limps since the storm." }));
  ai.moves = [{ search: { words: "Marta Quill", kind: "character" } }, { read: { ref: "character-1" } }, { draft: { ref: "character-1", line: "Sells the inn." } }, "Look."];
  const sent = talk.send("Let her sell the inn");
  // The example is somebody else's text, so reading more of it needs a press.
  await allow();
  await sent;
  expect(ai.sent).not.toContain("Limps");
  const [draft] = talk.drafts.all;
  expect(draft!.only).toBeUndefined();
  await talk.drafts.keep(draft!, draft!.fields[0]!.id);
  expect(original(store, marta)!.summary).toBe("Sells the inn.");
  expect(story.pieces.get(marta)!.summary).toBe("Limps since the storm.");
});

test("what was hidden in this story is not told on its page", async () => {
  const { story, marta } = await innOpenAt();
  await story.changeHere(marta, (now) => ({
    ...now,
    sections: now.sections.map((one, at) => (at ? one : { ...one, text: "HERS ALONE", reader: "nobody" as const })),
  }));
  ai.moves = [{ read: { ref: "character-2" } }, "Read."];
  await talk.send("Who is this?");
  expect(ai.results[0]).toMatchObject({ name: "Marta Quill" });
  expect(ai.sent).not.toContain("HERS ALONE");

  await story.changeHere(marta, (now) => ({ ...now, spoiler: true }));
  ai.moves = [{ read: { ref: "character-2" } }, { read: { ref: "story-1" } }, "Nothing."];
  const sent = talk.send("And now?");
  await allow();
  await sent;
  expect(ai.asked.at(-2)!.messages.at(-1)!.content).toContain("not there any more");
  // Among the people of the story it is left out too.
  const { text } = ai.results[0] as { text: string };
  expect(text).toContain('"name":"Osric');
  expect(text).not.toContain('"name":"Marta Quill"');
});

test("a search on the page of a story does not find who is hidden there", async () => {
  const { story, marta } = await innOpenAt();
  const search = async () => {
    ai.moves = [{ search: { words: "Marta Quill", kind: "character" } }, "Done."];
    const sent = talk.send("Look for Marta");
    if (await Promise.race([sent.then(() => false), vi.waitFor(() => expect(talk.question).not.toBeNull()).then(() => true)])) talk.reply(true);
    await sent;
    return { told: JSON.stringify(ai.results), shown: talk.said.at(-1)!.found.map(({ thing }) => thing.id) };
  };
  await story.changeHere(marta, (now) => ({ ...now, summary: "Limps." }));
  expect((await search()).shown).toContain(marta);
  await story.changeHere(marta, (now) => ({ ...now, spoiler: true }));
  const { told, shown } = await search();
  expect(shown).not.toContain(marta);
  expect(told).not.toContain("Marta");
});

test("the AI cannot tell from a cast who is open on the page", async () => {
  const { story, marta } = await innOpenAt();
  const ask = async (name: string) => {
    ai.moves = [{ draft: { kind: "scene", name: `Harbour of ${name}`, cast: [name] } }, "Here."];
    await talk.send("A scene");
    return JSON.stringify(ai.results[0]).replaceAll(name, "X").replace(/draft-\d+/, "draft");
  };
  expect(await ask("Marta Quill")).toBe(await ask("Nobody Known"));
  await story.changeHere(marta, (now) => ({ ...now, spoiler: true }));
  expect(await ask("Marta Quill")).toBe(await ask("Somebody Else"));
  // Nor is there a ref for somebody who is hidden there.
  const asked = JSON.stringify(ai.asked.at(-1)!.messages.filter(({ role }) => role === "user").at(-1));
  expect(asked).toContain("Open page: write");
  expect(asked).not.toContain("open on it");
});

test("nothing of a story is read while something of it does not open", async () => {
  const { story, store, marta } = await inn();
  await story.changeHere(marta, (now) => ({ ...now, summary: "Limps." }));
  const [own] = await store.list("own", story.id);
  const { content: _, ...rest } = own as { content: unknown } & typeof own;
  store.items.set(own!.id, { ...rest, state: "damaged" } as typeof own & object);
  ai.moves = [{ read: { ref: "story-1" }, "read#2": { ref: "story-1", part: "remembered" } }, "I cannot."];
  await talk.send("What happened?");
  for (const result of ai.results) expect(result).toMatchObject({ problem: expect.stringContaining("does not open") });
  expect(ai.sent).not.toContain("Marta");
});

test("the original does not stand in for somebody whose version here does not open", async () => {
  const { story, store, marta } = await inn();
  await story.changeHere(marta, (now) => ({ ...now, summary: "Limps." }));
  const [own] = await store.list("own", story.id);
  if (own?.state !== "open") throw new Error("not open");
  const { content, ...rest } = own;
  store.items.set(own.id, { ...rest, state: "damaged", last: content });
  ai.moves = [{ read: { ref: "story-1" } }, "Osric is there."];
  await talk.send("Who is in it?");
  const { text } = ai.results[0] as { text: string };
  expect(text).toContain('"name":"Osric');
  expect(text).not.toContain('"name":"Marta Quill"');
});

test("a memory of somebody who is hidden from the person is not told", async () => {
  const { story, data, marta, osric, sam } = await inn();
  uncovered.always = true;
  await story.changeHere(osric, (now) => ({ ...now, spoiler: true }));
  const memory = new StoryMemory({ ...WITHOUT_AI, data, story });
  await memory.open();
  for (const [text, only] of [["ONLY HIS", [osric]], ["Both know the cellar.", [marta, osric]], ["Sam knows too.", [osric, sam]]] as const) {
    const wording = { title: "", text, about: [], pieces: [], keywords: [], known_by: { only: [...only] } };
    expect(await memory.act({ type: "write", kind: "event", wording })).toBe(true);
  }
  memory.close();
  ai.moves = [{ read: { ref: "story-1", part: "remembered" }, "read#2": { ref: "story-1", part: "ledger" } }, "Done."];
  await talk.send("What is remembered?");
  const [remembered, ledger] = ai.results as { text: string }[];
  expect(remembered!.text).toContain("Both know the cellar. (known to Marta Quill)");
  expect(remembered!.text).not.toMatch(/ONLY HIS|Osric/);
  expect(ledger!.text).not.toContain("Letter");

  // Whoever left the story still counts, and so does whoever plays.
  await story.save([], (now) => ({ ...now, cast: now.cast.filter(({ piece }) => piece !== osric) }));
  ai.moves = [{ read: { ref: "story-1", part: "remembered" } }, "Done."];
  await talk.send("And now?");
  const [{ text: later }] = ai.results as [{ text: string }];
  expect(later).toContain("Both know the cellar.");
  expect(later).toContain("Sam knows too.");
  expect(later).not.toContain("ONLY HIS");
});

test("a service that may not read the story is not told how somebody is in it", async () => {
  const { story, marta } = await innOpenAt();
  await story.changeHere(marta, (now) => ({ ...now, summary: "Limps since the storm." }));
  await story.save([], (now) => ({ ...now, readers: [] }));
  ai.moves = [{ read: { ref: "character-2" } }, "Fine."];
  const sent = talk.send("Who is this?");
  await vi.waitFor(() => expect(talk.question?.things.map(({ name }) => name)).toEqual([story.saved!.name]));
  expect(ai.sent).not.toContain("Limps");
  await allow();
  await sent;
  expect(ai.results[0]).toMatchObject({ line: "Limps since the storm." });
});
