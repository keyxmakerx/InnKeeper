import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { AiError } from "../ai";
import { type Answer, playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

const later = (ms = 3000) => vi.advanceTimersByTimeAsync(ms);
type Inn = Awaited<ReturnType<typeof playInn>>;
const texts = ({ story }: Inn) => story.branch.slice(1).map(({ text }) => text);

/** Sam writes twice, and Marta answers each time. */
async function evening(...more: Answer[]) {
  const inn = await playInn(["The soup is hot.", "The cellar is locked.", ...more]);
  const { playing, story, who } = inn;
  await story.trySave([], (now) => ({ ...now, turns: { ...now.turns, most: 1 } }));
  for (const text of ["Marta, what is for supper?", "Marta, where is the wine?"]) {
    playing.draft = text;
    const sent = playing.send(undefined);
    await later();
    await sent;
  }
  const [asks, soup, wine, cellar] = story.branch.slice(1) as [SavedMessage, SavedMessage, SavedMessage, SavedMessage];
  expect([soup.from, cellar.from]).toEqual([who.Marta, who.Marta]);
  return { ...inn, asks, soup, wine, cellar };
}
/** For anything that has to end a reply first. */
async function done<T>(work: Promise<T>): Promise<T> {
  await later();
  return work;
}

test("a reply is written again by the same one, and the old one stays as a version", async () => {
  const inn = await evening("The key is lost.");
  await done(inn.playing.rewrite(inn.cellar));
  expect(texts(inn).at(-1)).toBe("The key is lost.");
  expect(inn.story.branch.at(-1)?.from).toEqual(inn.who.Marta);
  expect(inn.asked.at(-1)).toContain("where is the wine?");
  expect(inn.asked.at(-1)).not.toContain("The cellar is locked.");
  await done(inn.playing.flip(inn.story.branch.at(-1)!, 1));
  expect(texts(inn).at(-1)).toBe("The cellar is locked.");
});

test("an earlier reply is written for those who were there, and nothing is lost", async () => {
  const inn = await evening("The soup is cold.");
  const { story, playing, who } = inn;
  await story.trySave([], (now) => ({
    ...now,
    cast: now.cast.map((one) => ({ ...one, place: one.piece === who.Pim.character ? "away" : one.place })),
  }));
  await done(playing.rewrite(inn.soup));
  expect(texts(inn)).toEqual(["Marta, what is for supper?", "The soup is cold."]);
  expect(story.branch.at(-1)?.present).toEqual(inn.soup.present);
  expect(story.stage).toContain(who.Pim.character);
  expect(inn.asked.at(-1)).not.toContain("wine");
  await done(playing.flip(story.branch.at(-1)!, 1));
  expect(texts(inn)).toHaveLength(4);
});

test("if writing it again fails, the story is as it was", async () => {
  const inn = await evening(new AiError("unreachable"), "The soup is cold.");
  await done(inn.playing.rewrite(inn.soup));
  expect(inn.playing.failure?.problem).toBe("unreachable");
  expect(texts(inn)).toHaveLength(4);
  inn.playing.retry();
  await later();
  expect(texts(inn)).toEqual(["Marta, what is for supper?", "The soup is cold."]);
});

test("shorter and longer ask for another length, once", async () => {
  const inn = await evening("Locked.", "The cellar has been locked for years.", "Locked!");
  await done(inn.playing.rewrite(inn.cellar, "shorter"));
  await done(inn.playing.rewrite(inn.cellar, "longer"));
  await done(inn.playing.rewrite(inn.cellar));
  const [shorter, longer, again] = inn.asked.slice(-3);
  const length = "The length of this one reply is";
  // The reply on screen was one sentence, and the one after it too.
  expect(shorter).toContain(`${length} a few words`);
  expect(longer).toContain(`${length} about 3 sentences`);
  expect(again).not.toContain(length);
  expect(inn.story.versions(inn.cellar)).toHaveLength(4);
});

test("what should be different goes along with that one request, and is never stored", async () => {
  const inn = await evening(new AiError("unreachable"), "“Take the key,” she says.", "Locked.", "Locked!", "It is late.");
  const { playing, story, asked, cellar } = inn;
  const wish = "She gives him the key";
  await done(playing.rewrite(cellar, undefined, ` ${wish} `));
  expect(playing.failure?.problem).toBe("unreachable");
  playing.retry();
  await later();
  expect(texts(inn).at(-1)).toBe("“Take the key,” she says.");
  await done(playing.rewrite(cellar, "shorter", wish));
  for (const one of asked.slice(-3)) expect(one).toContain(`[For this reply, the user asks: ${wish}]`);
  expect(asked.at(-1)).toContain("The length of this one reply is");

  await done(playing.rewrite(cellar));
  expect(asked.at(-1)).not.toContain(wish);
  playing.call(inn.who.Pim);
  await later();
  expect(texts(inn).at(-1)).toBe("It is late.");
  expect(asked.at(-1)).not.toContain(wish);
  expect(JSON.stringify([story.saved, story.versions(cellar), story.branch])).not.toContain(wish);
});

test("what should be different is not for another reply, if none came", async () => {
  const wish = "She gives him the key";
  const inn = await evening("", "It is late.");
  await done(inn.playing.rewrite(inn.soup, undefined, wish));
  await later();
  expect(texts(inn).at(-1)).toBe("It is late.");
  expect(inn.asked.slice(-2).map((one) => one.includes(wish))).toEqual([true, false]);
});

test("without anything to be different, the request is the same as before", async () => {
  const inn = await evening("Locked.", "Locked!");
  await done(inn.playing.rewrite(inn.cellar));
  await done(inn.playing.rewrite(inn.cellar, undefined, "  "));
  expect(inn.asked.at(-1)).toBe(inn.asked.at(-2));
  expect(inn.asked.at(-1)).not.toContain("the user asks");
});

test("an opening can be written again too", async () => {
  const inn = await evening("Snow presses on the door.");
  const opening = inn.story.branch[0]!;
  await done(inn.playing.rewrite(opening));
  expect(inn.story.branch.map(({ text }) => text)).toEqual(["Snow presses on the door."]);
  expect(inn.story.versions(opening)).toHaveLength(2);
});

/** Long enough to be shown at once: no time and place begins like this. */
const BEGUN = "She looks along the whole shelf and takes the";

test("a reply that was stopped is finished in its place", async () => {
  const inn = await evening({ begins: BEGUN }, `${BEGUN} key from its hook.`);
  const { playing, story } = inn;
  playing.call(inn.who.Marta);
  await later();
  await done(playing.stop());
  const id = story.branch.at(-1)!.id;
  expect(playing.unfinished?.id).toBe(id);
  playing.finishReply();
  await later();
  expect(inn.asked.at(-1)).toContain("Continue your last message");
  expect(story.branch.at(-1)).toMatchObject({
    id,
    text: `${BEGUN} key from its hook.`,
    ended: "complete",
    revision: 1,
  });
  expect(playing.unfinished).toBeUndefined();
  expect(texts(inn)).toHaveLength(5);
});

test("a reply that is deleted while it is being finished stays empty", async () => {
  const inn = await evening({ begins: BEGUN }, { begins: "key from its hook and weighs it." });
  const { playing, story } = inn;
  playing.call(inn.who.Marta);
  await later();
  await done(playing.stop());
  const { id } = story.branch.at(-1)!;
  playing.finishReply();
  await later();
  expect(playing.writing?.text).toContain("key");
  // As another device would, and not by way of `playing`.
  await done(story.delete(story.find(id)!));
  await done(playing.stop());
  expect(story.find(id)).toMatchObject({ text: "", hidden: true });
  expect(playing.unkept).toBeUndefined();
  expect(story.unsaved).toBeUndefined();
});

test("if finishing it fails or is stopped, no word is lost", async () => {
  const KEY = "key from its hook and weighs it";
  const inn = await evening({ begins: BEGUN }, new AiError("unreachable"), { begins: KEY });
  const { playing, story } = inn;
  playing.call(inn.who.Marta);
  await later();
  await done(playing.stop());
  playing.finishReply();
  await later();
  expect(playing.failure?.problem).toBe("unreachable");
  expect(story.branch.at(-1)?.text).toBe(BEGUN);
  playing.retry();
  await later();
  expect(playing.writing?.text).toBe(`${BEGUN} ${KEY}`);
  await done(playing.stop());
  expect(story.branch.at(-1)).toMatchObject({ text: `${BEGUN} ${KEY}`, ended: "interrupted" });
});

test("another version that is stopped before its first words are shown loses none of them", async () => {
  // So short a beginning could still become a time and place.
  const inn = await evening("Yes.", { begins: "She takes the" }, { begins: "key" });
  const { playing, story } = inn;
  playing.call(inn.who.Marta);
  await later();
  void playing.rewrite(story.branch.at(-1)!);
  await later();
  expect(playing.writing?.text).toBe("");
  await done(playing.stop());
  expect(story.branch.at(-1)).toMatchObject({ text: "She takes the", ended: "interrupted" });
  playing.finishReply();
  await later();
  expect(playing.writing?.text).not.toContain("key");
  await done(playing.stop());
  expect(story.branch.at(-1)).toMatchObject({ text: "She takes the key", ended: "interrupted" });
});

test("an edited message is told in its new words, and no longer marked", async () => {
  const inn = await evening("Yes.");
  await inn.story.mark(inn.soup.id, "promise");
  expect(inn.story.find(inn.soup.id)?.mark).toBe("promise");
  await inn.story.edit(inn.soup.id, "The stew is hot.");
  expect(inn.story.find(inn.soup.id)).toMatchObject({ revision: 1, mark: null });
  inn.playing.call(inn.who.Marta);
  await later();
  expect(inn.asked.at(-1)).toContain("The stew is hot.");
  expect(inn.asked.at(-1)).not.toContain("The soup is hot.");
});

test("no AI is sent a hidden message, until it is shown again", async () => {
  const inn = await evening("One.", "Two.");
  await inn.story.hide(inn.soup.id, true);
  const before = inn.read.length;
  inn.playing.call(inn.who.Marta);
  await later();
  await inn.playing.ledger.read(true);
  expect(inn.read.length).toBeGreaterThan(before);
  expect(inn.read.slice(before).join()).not.toContain("The soup is hot.");
  expect(inn.asked.at(-1)).not.toContain("The soup is hot.");
  await inn.story.hide(inn.soup.id, false);
  inn.playing.call(inn.who.Osric);
  await later();
  expect(inn.asked.at(-1)).toContain("The soup is hot.");
});

test("going back brings back who was there, and the way on is kept", async () => {
  const inn = await evening("Good night.");
  const { story, playing, who } = inn;
  await story.trySave([], (now) => ({
    ...now,
    cast: now.cast.map((one) => (one.piece === who.Osric.character ? { ...one, place: "away" } : one)),
  }));
  await done(playing.goBack(inn.soup));
  expect(texts(inn)).toHaveLength(2);
  expect(story.stage).toContain(who.Osric.character);
  expect(story.goesOn).toBe(true);
  await done(playing.goOn());
  expect(texts(inn)).toHaveLength(4);
  expect(story.goesOn).toBe(false);
});

test("deleting takes the words of every version, and what only followed the others", async () => {
  const inn = await evening("The soup is cold.", "Good night.");
  const { story, playing, store } = inn;
  await done(playing.rewrite(inn.soup));
  playing.call(inn.who.Osric);
  await later();
  const soup = story.branch[2]!;
  expect(story.besides(soup)).toHaveLength(2);
  expect(await done(playing.delete(soup))).toBe(true);
  const kept = JSON.stringify([...store.items.values()].filter(({ collection }) => collection === "message"));
  expect(kept).not.toMatch(/soup is|wine|cellar/);
  expect(kept).toContain("Good night.");
  expect(texts(inn)).toEqual(["Marta, what is for supper?", "", "Good night."]);
  expect(story.whole).toBe(true);
});

test("when the last reply is deleted, the message before it waits for an answer", async () => {
  const inn = await evening("In the attic.");
  await done(inn.playing.delete(inn.cellar));
  expect(inn.playing.unanswered).toBe(true);
  inn.playing.answer();
  await later();
  expect(texts(inn).at(-1)).toBe("In the attic.");
  expect(inn.asked.at(-1)).toContain("where is the wine?");
});

test("an edit made while the Ledger reads is not undone by it", async () => {
  const inn = await evening();
  const edited = inn.story.edit(inn.cellar.id, "The cellar is open.");
  const noted = inn.playing.ledger.read();
  await done(Promise.all([edited, noted]));
  expect(inn.story.find(inn.cellar.id)?.text).toBe("The cellar is open.");
});

test("a deletion that fails half way can be done again", async () => {
  const inn = await evening("The soup is cold.");
  const { story, playing, store } = inn;
  await done(playing.rewrite(inn.soup));
  const { remove } = store;
  let left = 1;
  store.remove = async (id) => {
    if (left-- === 0) throw new Error("the disk is full");
    return remove(id);
  };
  const soup = story.branch.at(-1)!;
  expect(await done(playing.delete(soup))).toBe(false);
  expect(story.unsaved).toBeDefined();
  // What is left still hangs together, and nothing is emptied yet.
  expect(story.besides(soup)).toHaveLength(1);
  expect(texts(inn).at(-1)).toBe("The soup is cold.");
  store.remove = remove;
  expect(await done(playing.delete(soup))).toBe(true);
  expect(JSON.stringify([...store.items.values()])).not.toMatch(/The soup is|the wine/);
});

test("nothing is noted on a message that was deleted or edited just before", async () => {
  const coat = { message: 1, who: "Marta Quill", line: "Clothing", piece: "wool coat", now: "worn" };
  for (const change of ["delete", "edit"] as const) {
    const inn = await evening("Good night.");
    const { story, playing, store } = inn;
    await playing.ledger.read(true);
    playing.call(inn.who.Marta);
    await later(10_000);
    // The rest comes while the Ledger's answer waits to be saved.
    const save = story.trySave.bind(story);
    let once = true;
    story.trySave = (messages, ...rest) => {
      if (once && typeof messages === "function") {
        once = false;
        const id = story.branch.at(-1)!.id;
        void (change === "delete" ? story.delete(story.find(id)!) : story.edit(id, "Good evening."));
      }
      return save(messages, ...rest);
    };
    inn.changes.push([coat]);
    await playing.ledger.read(true);
    await later(10_000);
    expect(once).toBe(false);
    expect(inn.read.length).toBeGreaterThan(0);
    const messages = [...store.items.values()].filter(({ collection }) => collection === "message");
    expect(JSON.stringify(messages)).not.toContain("wool coat");
  }
});
