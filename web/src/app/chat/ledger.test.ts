import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { RoleplayLedger } from "../../engine/ledger";
import Ledger from "../../ui/Ledger.svelte";
import type { LedgerLine } from "../../ui/ledger";
import { AiError, askAgain } from "../ai";
import { failed } from "../ai/spent";
import { StoryLedger, YOU } from "./ledger.svelte";
import type { Story } from "./story.svelte";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

type Inn = Awaited<ReturnType<typeof playInn>>;
async function say({ playing }: Inn, text: string) {
  playing.draft = text;
  const sent = playing.send(undefined);
  await vi.advanceTimersByTimeAsync(2000);
  await sent;
}
const page = ({ playing }: Inn, who: string) =>
  playing.ledger
    .pages((id) => ({ id: id === playing.story.saved?.playing ? YOU : id, name: id }))
    .find((one) => one.who.id === who)!;
const line = (inn: Inn, who: string, name: string) =>
  page(inn, who).lines.find((one) => one.name === name)!;
const garments = (inn: Inn, who: string) => {
  const clothing = line(inn, who, "Clothing");
  return "pieces" in clothing ? clothing.pieces : [];
};

const apron = { message: 2, who: "Marta Quill", line: "Clothing", piece: "apron", now: "torn" };

const momentOf = (story: Story) => story.moment(story.branch.at(-1)!.id)!;

test("a round is read, kept with its messages, shown, and told to the next speaker", async () => {
  const inn = await playInn(["She tears her apron.\n[Next: Sam]"]);
  // The opening waits to be read as well, so the reply is the third message.
  inn.changes.push([{ ...apron, message: 3 }]);
  await say(inn, "Careful, the nail!");
  expect(inn.read.join()).toContain("Careful, the nail!");
  const marta = inn.who.Marta.character;
  expect(garments(inn, marta)).toMatchObject([{ name: "apron", state: "torn" }]);
  expect(inn.playing.ledger.news).toEqual([{ whose: marta, text: "Marta Quill’s apron is torn" }]);
  expect(inn.story.branch.at(-1)?.ledger.changes).toHaveLength(1);

  await say(inn, "Let me see.");
  expect(inn.asked.at(-1)).toContain("apron (torn)");
  // Taking the story back takes the change back too.
  await inn.story.rewind(inn.story.branch[0]!.id);
  expect(garments(inn, marta)).toEqual([]);
});

test("a few messages are read together, unless somebody comes or the user opens the Ledger", async () => {
  const inn = await playInn(["One.", "Two.", "Three.", "Four."].map((text) => `${text}\n[Next: Sam]`));
  await say(inn, "First.");
  expect(inn.read).toHaveLength(1);
  await say(inn, "Second.");
  expect(inn.read).toHaveLength(1);
  await say(inn, "Third.");
  expect(inn.read).toHaveLength(2);
  expect(inn.read[1]).toMatch(/Second\.[^]*Two\.[^]*Third\.[^]*Three\./);
  await say(inn, "Fourth.");
  expect(inn.read).toHaveLength(2);
  await inn.playing.ledger.read(true);
  expect(inn.read).toHaveLength(3);
});

test("a failure stops nothing, and switched off it asks nothing", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]", "Aye.\n[Next: Sam]"]);
  inn.changes.push(new AiError("unreachable"));
  await say(inn, "Hello.");
  expect(inn.playing.failure).toBeUndefined();
  await inn.story.trySave([], (now) => ({ ...now, ledger: { ...now.ledger, runs: "off" } }));
  const before = inn.read.length;
  await say(inn, "Anyone?");
  expect(inn.read).toHaveLength(before);
  expect(inn.playing.ledger.on).toBe(false);
});

test("the same messages are not paid for twice, also if an answer counted for nothing", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]"]);
  await say(inn, "Hello.");
  const before = inn.read.length;
  // Never more than ten times, or a fault would hang this test.
  let left = 10;
  const always = vi.spyOn(RoleplayLedger.prototype, "due");
  always.mockImplementation(() => ((left -= 1) > 0 ? { from: 0, to: 2 } : null));
  await inn.playing.ledger.read(true);
  always.mockRestore();
  expect(inn.read).toHaveLength(before + 1);
});

test("a model that wants money is left alone until somebody writes", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]"]);
  const { ledger } = inn.playing;
  failed(inn.model.target, new AiError("out_of_credit"));
  await ledger.read();
  expect(inn.read).toEqual([]);
  await say(inn, "Hello.");
  expect(inn.read.length).toBeGreaterThan(0);
  askAgain();
});

test("a service that was not allowed is not sent the story", async () => {
  const inn = await playInn();
  await inn.story.trySave([], (now) => ({ ...now, readers: [] }));
  const { ledger } = inn.playing;
  await ledger.read();
  expect(inn.read).toEqual([]);
  expect(ledger.asking?.name).toBe("small");
  await ledger.allow();
  expect(inn.read.length).toBeGreaterThan(0);
  expect(ledger.asking).toBeUndefined();
});

test("the user adds, corrects, locks and removes lines", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]"]);
  await say(inn, "Hello.");
  const { ledger } = inn.playing;
  const marta = inn.who.Marta.character;

  // A new line is empty first, and stays open under the same id.
  const added: LedgerLine = { id: "new", name: "Carries", text: "" };
  await ledger.change(marta, added);
  expect(line(inn, marta, "Carries")).toMatchObject({ id: "new", text: "" });
  await ledger.change(marta, { ...added, text: "a lamp" });
  expect(line(inn, marta, "Carries")).toMatchObject({ id: "new", text: "a lamp" });
  await ledger.change(marta, { ...line(inn, marta, "Carries"), locked: true });
  expect(line(inn, marta, "Carries").locked).toBe(true);

  const clothing = () => line(inn, marta, "Clothing") as LedgerLine & { pieces: [] };
  const wear = (pieces: object[]) =>
    ledger.change(marta, { ...clothing(), pieces } as unknown as LedgerLine);
  await wear([{ id: "g", name: "", state: "worn" }]);
  expect(garments(inn, marta)).toEqual([{ id: "g", name: "", state: "worn" }]);
  await wear([{ id: "g", name: "shawl", state: "worn" }]);
  await wear([{ id: "g", name: "wool shawl", state: "off" }]);
  expect(garments(inn, marta)).toMatchObject([{ id: "g", name: "wool shawl", state: "off" }]);
  await wear([]);
  expect(garments(inn, marta)).toEqual([]);

  await ledger.remove(marta, line(inn, marta, "Carries"));
  expect(page(inn, marta).removed).toEqual(["Carries"]);
  expect(line(inn, marta, "Carries")).toBeUndefined();
  await ledger.restore(marta, "Carries");
  expect(line(inn, marta, "Carries")).toMatchObject({ text: "a lamp" });

  await ledger.change(YOU, { ...line(inn, YOU, "Doing"), text: "warming their hands" } as LedgerLine);
  expect(line(inn, YOU, "Doing")).toMatchObject({ text: "warming their hands" });
});

test("a feeling is told to nobody else, and correcting it keeps it so", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]"]);
  inn.changes.push([{ message: 3, who: "Marta Quill", line: "Feeling", now: "homesick" }]);
  await say(inn, "Hello.");
  const marta = inn.who.Marta.character;
  expect(line(inn, marta, "Feeling")).toMatchObject({ text: "homesick", secret: "always" });
  await inn.playing.ledger.change(marta, { ...line(inn, marta, "Feeling"), text: "wistful" } as LedgerLine);
  expect(line(inn, marta, "Feeling")).toMatchObject({ text: "wistful", secret: "always" });
  const { ledger } = inn.playing;
  expect(ledger.tell(inn.who.Osric, 500, momentOf(inn.story)).join()).not.toContain("wistful");
  expect(ledger.tell(inn.who.Marta, 500, momentOf(inn.story)).join()).toContain("wistful");
});

test("the user decides what stays between a character and the narrator", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]"]);
  inn.changes.push([{ ...apron, message: 3 }]);
  await say(inn, "Hello.");
  const { ledger } = inn.playing;
  const marta = inn.who.Marta.character;
  const told = (who: typeof inn.who.Marta) => ledger.tell(who, 500, momentOf(inn.story)).join();
  const [worn] = garments(inn, marta) as unknown as [{ name: string; secret?: boolean }];
  const wear = (secret: boolean) => {
    const clothing = line(inn, marta, "Clothing");
    return ledger.change(marta, { ...clothing, pieces: [{ ...worn, secret }] } as unknown as LedgerLine);
  };
  expect(told(inn.who.Osric)).toContain(worn.name);
  await wear(true);
  expect(garments(inn, marta)).toMatchObject([{ secret: true }]);
  expect(told(inn.who.Osric)).not.toContain(worn.name);
  expect(told(inn.who.Marta)).toContain(worn.name);
  await wear(false);
  expect(told(inn.who.Osric)).toContain(worn.name);

  // Ticked while the line is still empty, it holds for what is written next.
  await ledger.change(marta, { ...line(inn, marta, "Doing"), secret: true });
  expect(line(inn, marta, "Doing")).toMatchObject({ text: "", secret: true });
  await ledger.change(marta, { ...line(inn, marta, "Doing"), text: "hiding a key" } as LedgerLine);
  expect(told(inn.who.Osric)).not.toContain("hiding a key");
  const added: LedgerLine = { id: "new", name: "Carries", text: "", secret: true };
  await ledger.change(marta, added);
  await ledger.change(marta, { ...line(inn, marta, "Carries"), text: "a lamp" } as LedgerLine);
  expect(told(inn.who.Osric)).not.toContain("a lamp");
  expect(told(inn.who.Marta)).toContain("a lamp");
});

test("no correction opens what is secret", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]"]);
  const secret = { message: 3, who: "Marta Quill", secret: true };
  inn.changes.push([
    { ...secret, line: "Clothing", piece: "dagger", now: "worn" },
    { ...secret, line: "Bite-mark", now: "small" },
  ]);
  await say(inn, "Hello.");
  const { ledger } = inn.playing;
  const marta = inn.who.Marta.character;
  const told = () => ledger.tell(inn.who.Osric, 900, momentOf(inn.story)).join();
  const wear = (pieces: object[]) =>
    ledger.change(marta, { ...line(inn, marta, "Clothing"), pieces } as unknown as LedgerLine);

  // Taken off and put on again, it is still hers alone.
  await wear([]);
  await wear([{ id: "h", name: "Dagger", state: "worn", secret: false }]);
  expect(garments(inn, marta)).toMatchObject([{ state: "worn", secret: true }]);
  await wear(garments(inn, marta).map((one) => ({ ...one, name: "bone dagger" })));
  await wear([]);
  await wear([{ id: "i", name: "Bone dagger", state: "worn", secret: false }]);
  expect(garments(inn, marta)).toMatchObject([{ secret: true }]);
  await wear(garments(inn, marta).map((one) => ({ ...one, name: "bone dagger" })));
  expect(garments(inn, marta)).toMatchObject([{ name: "bone dagger", secret: true }]);
  // The same words are the same line, so it is not added a second time.
  await wear([...garments(inn, marta), { id: "g", name: "Bone-dagger", state: "off" }]);
  expect(ledger.problem).toContain("already");
  // A name in use costs no piece its own.
  const named = garments(inn, marta).filter(({ name }) => name);
  await wear([...named, { id: "b", name: "boots", state: "worn" }]);
  await wear(garments(inn, marta).map((one) => ({ ...one, name: "Bone dagger" })));
  expect(ledger.problem).toContain("already");
  expect(garments(inn, marta).map(({ name }) => name).sort()).toEqual(["Bone dagger", "boots"]);
  await ledger.change(marta, { id: "x", name: "Bite mark", text: "" });
  await ledger.change(marta, { id: "x", name: "Bite mark", text: "deep" });
  expect(line(inn, marta, "Bite-mark")).toMatchObject({ text: "small", secret: true });
  await ledger.remove(marta, line(inn, marta, "Bite-mark"));
  await ledger.change(marta, { id: "x", name: "Bite mark", text: "deep" });
  expect(ledger.problem).toContain("removed");

  // Built-in lines keep their rules when somebody adds them by name.
  await ledger.change(marta, { id: "f", name: "Feeling", text: "" });
  expect(line(inn, marta, "Feeling")).toMatchObject({ secret: "always" });
  await ledger.change(marta, { ...line(inn, marta, "Feeling"), text: "in love" } as LedgerLine);
  expect(line(inn, marta, "Feeling")).toMatchObject({ id: "f", text: "in love", secret: "always" });
  expect(told()).not.toMatch(/dagger|deep|small|love/i);
});

test("what somebody does while away is news, until the user opens it", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]", "Aye.\n[Next: Sam]"]);
  const marta = inn.who.Marta.character;
  inn.changes.push([{ message: 3, who: "Marta Quill", line: "Doing", now: "sweeping" }]);
  await say(inn, "Hello.");
  await inn.story.trySave([], (now) => ({
    ...now,
    cast: now.cast.map((one) => (one.piece === marta ? { ...one, place: "nearby" as const } : one)),
  }));
  await say(inn, "Where did Marta Quill go?");
  const { ledger } = inn.playing;
  const told = () => ledger.tell(inn.who.Osric, 900, momentOf(inn.story)).join();
  const doing = () => line(inn, marta, "Doing");
  expect(told()).toContain("sweeping");
  await ledger.change(marta, { ...doing(), text: "digging" } as LedgerLine);
  expect(doing()).toMatchObject({ text: "digging", secret: true });
  expect(told()).not.toContain("digging");
  await ledger.change(marta, { ...doing(), secret: false });
  expect(told()).toContain("digging");
  await ledger.change(marta, { ...doing(), text: "reading" } as LedgerLine);
  expect(doing()).toMatchObject({ text: "reading", secret: false });
});

test("closing lets go of the pages", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]"]);
  inn.changes.push([{ ...apron, message: 3 }]);
  await say(inn, "Hello.");
  inn.store.close();
  expect(inn.playing.ledger.pages(() => ({ id: "", name: "" }))).toEqual([]);
  expect(inn.playing.ledger.news).toEqual([]);
});

test("a number is the user's, and after that the AI only says how much more or less", async () => {
  const inn = await playInn(["A slate comes down on her.\n[Next: Sam]", "Ow.\n[Next: Sam]"]);
  await say(inn, "Careful!");
  const marta = inn.who.Marta.character;
  const { ledger } = inn.playing;
  await ledger.change(marta, { id: "new", name: "Health", now: 50, most: 50 });
  expect(line(inn, marta, "Health")).toMatchObject({ id: "new", now: 50, most: 50 });
  inn.changes.push([{ message: 2, who: "Marta Quill", line: "Health", now: -20 }]);
  await say(inn, "Marta!");
  await ledger.read(true);
  expect(line(inn, marta, "Health")).toMatchObject({ now: 30, most: 50 });
  expect(ledger.news).toEqual([{ whose: marta, text: "Marta Quill, health: 30 of 50" }]);
  await ledger.change(marta, { ...line(inn, marta, "Health"), now: 45, most: 50 } as LedgerLine);
  expect(line(inn, marta, "Health")).toMatchObject({ now: 45, most: 50 });
  // A line with rules of its own stays words.
  await ledger.change(marta, { id: "other", name: "Feeling", now: 5, most: 10 });
  expect(ledger.problem).toContain("holds words");
});

test("an outfit is saved with the character, and put on again without what is secret", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]"]);
  await say(inn, "Hello.");
  const marta = inn.who.Marta.character;
  const { ledger } = inn.playing;
  const clothing = () => line(inn, marta, "Clothing") as LedgerLine & { pieces: { name: string }[] };
  const wear = (pieces: object[]) =>
    ledger.change(marta, { ...clothing(), pieces } as LedgerLine);
  const worn = () => garments(inn, marta).map(({ name, state }) => `${name}, ${state}`);
  await wear([
    { id: "a", name: "Apron", state: "worn" },
    { id: "b", name: "Boots", state: "open" },
    { id: "c", name: "Knife", state: "worn", secret: true },
  ]);
  expect(worn()).toHaveLength(3);
  await ledger.saveOutfit(marta, { id: crypto.randomUUID(), name: "Kitchen", pieces: garments(inn, marta) });
  await vi.waitFor(() => expect(page(inn, marta).outfits).toHaveLength(1));
  const [outfit] = page(inn, marta).outfits!;
  expect(outfit!.pieces.map(({ name }) => name)).toEqual(["Apron", "Boots"]);
  expect(JSON.stringify(inn.store.items.get(marta))).not.toContain("Knife");

  // As the screen does it: everything from the outfit under new ids.
  const before = garments(inn, marta);
  const secret = before.filter((one) => one.secret);
  await wear([{ id: "x", name: "Coat", state: "worn" }, { id: "y", name: "boots", state: "worn" }, ...secret]);
  expect(worn().sort()).toEqual(["Coat, worn", "Knife, worn", "boots, worn"]);
  expect(garments(inn, marta).find(({ name }) => name === "Knife")?.secret).toBe(true);
  await wear(before);
  expect(worn().sort()).toEqual(["Apron, worn", "Boots, open", "Knife, worn"]);
  expect(ledger.problem).toBeUndefined();
});

test("a persona can have outfits too", async () => {
  const inn = await playInn();
  const { ledger } = inn.playing;
  await ledger.saveOutfit(YOU, { id: crypto.randomUUID(), name: "Road", pieces: [{ id: "a", name: "Cloak", state: "worn" }] });
  await vi.waitFor(() => expect(page(inn, YOU).outfits).toMatchObject([{ name: "Road" }]));
  expect(inn.playing.failure).toBeUndefined();
});

test("in a shared story a player cannot write lines for somebody else", async () => {
  const inn = await playInn();
  const { story, who } = inn;
  const osric = who.Osric.character;
  const text = "Hello.\nMarta Quill: I take off my apron.";
  const write = () => {
    const known = [osric, who.Marta.character, story.saved!.playing];
    const said = story.message({ from: { persona: osric }, name: "", text, present: { known } });
    return story.save([said], (now) => ({
      ...now,
      personas: [...now.personas, { id: osric, kind: "player" as const }],
      newest: said.id,
    }));
  };
  await write();
  await inn.playing.ledger.read();
  expect(inn.read.join()).toContain("Hello. Marta Quill - I take off my apron.");
});

test("what is being typed stays when the story is saved meanwhile", async () => {
  const inn = await playInn();
  const { ledger, story } = inn.playing;
  const marta = inn.who.Marta.character;
  const screen = mount(Ledger, {
    target: document.body,
    props: {
      get pages() {
        return ledger.pages((id) => ({ id, name: id }));
      },
      open: marta,
      onchange: (who: string, line: LedgerLine) => void ledger.change(who, line),
      onremove: () => {},
      onallow: () => {},
    },
  });
  flushSync();
  const named = (words: string) =>
    [...document.querySelectorAll("button")].find((one) => one.textContent?.trim() === words)!;
  named("Add a piece").click();
  await vi.waitFor(() => expect(document.querySelector("[data-name] input")).not.toBeNull());
  const field = document.querySelector<HTMLInputElement>("[data-name] input")!;
  field.value = "Apron";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await story.trySave([], (now) => ({ ...now, ledger: { ...now.ledger } }));
  flushSync();
  expect(document.querySelector<HTMLInputElement>("[data-name] input")!.value).toBe("Apron");
  field.dispatchEvent(new Event("change", { bubbles: true }));
  await vi.waitFor(() => expect(garments(inn, marta)).toMatchObject([{ name: "Apron" }]));
  await unmount(screen);
});

test("a correction made while the one before is being saved is not put back", async () => {
  const inn = await playInn();
  const { ledger } = inn.playing;
  const marta = inn.who.Marta.character;
  const clothing = (part: object) => ({
    ...line(inn, marta, "Clothing")!,
    pieces: [{ id: "apron", name: "apron", state: "worn", ...part }],
  });
  await ledger.change(marta, clothing({}) as LedgerLine);
  const [first, second] = [{ state: "off" }, { state: "off", secret: true }].map((part) =>
    ledger.change(marta, clothing(part) as LedgerLine),
  );
  await first;
  expect(garments(inn, marta)).toMatchObject([{ name: "apron", state: "off", secret: true }]);
  await second;
  expect(garments(inn, marta)).toMatchObject([{ name: "apron", state: "off", secret: true }]);
});

test("the list says where somebody is, and beside it where they are heading", async () => {
  const inn = await playInn();
  const { ledger } = inn.playing;
  const marta = inn.who.Marta.character;
  await ledger.change(marta, { id: "new", name: "Heading to", text: "The mill" });
  // Whoever sets out leaves the scene, until the user puts them back.
  const list = () => ledger.pages((id) => ({ id, name: id })).find(({ who }) => who.id === marta);
  expect(list()?.seen).toBe("just now");
  await inn.playing.story.trySave([], (now) => ({
    ...now,
    cast: now.cast.map((one) => (one.piece === marta ? { ...one, place: "stage" } : one)),
  }));
  const { place } = page(inn, marta);
  const nothing = () => {};
  const pages = ledger.pages((id) => ({ id, name: id }));
  const screen = mount(Ledger, { target: document.body, props: { pages, onchange: nothing, onremove: nothing, onallow: nothing } });
  flushSync();
  const told = [...document.querySelectorAll(`[data-who="${marta}"] .gist`)].map((one) => one.textContent);
  expect(told).toEqual([place, "Heading to The mill"]);
  await unmount(screen);
});

test("messages are given up after three answers that make no sense, and later ones are read", async () => {
  const inn = await playInn(Array.from({ length: 12 }, (_, at) => `Reply ${at}.\n[Next: Sam]`));
  const { ledger } = inn.playing;
  inn.changes.push("Hm.", "", "I can't say.");
  await say(inn, "First.");
  // Once with the user's message, and once with the reply.
  expect([inn.read.length, ledger.hasGivenUp]).toEqual([2, false]);
  await say(inn, "Second.");
  expect([inn.read.length, ledger.hasGivenUp]).toEqual([3, true]);
  // Nothing new, so nothing is asked.
  await ledger.read(true);
  expect(inn.read).toHaveLength(3);

  // One try for what comes then, as long as nothing makes sense.
  inn.changes.push("Hm.");
  await say(inn, "Third.");
  await say(inn, "Fourth.");
  expect(inn.read).toHaveLength(4);
  expect(inn.read[3]).toContain("Third.");
  await ledger.read(true);
  expect(inn.read).toHaveLength(4);

  inn.changes.push([{ ...apron, message: 2 }]);
  await say(inn, "Fifth.");
  await ledger.read(true);
  expect(inn.read).toHaveLength(5);
  expect(garments(inn, inn.who.Marta.character)).toMatchObject([{ name: "apron", state: "torn" }]);
  expect(ledger.isBehind).toBe(false);

  // Opening the story anew does not pay for the others again.
  const again = new StoryLedger(ledger["options"]);
  await again.read(true);
  expect([inn.read.length, again.hasGivenUp]).toEqual([5, true]);
  again.close();

  // The user can have the others read again.
  await ledger.lookOver();
  expect(inn.read[5]).toContain("First.");
  expect(ledger.hasGivenUp).toBe(false);
});

test("what one model could not read, another one tries by itself", async () => {
  const inn = await playInn(Array.from({ length: 12 }, (_, at) => `Reply ${at}.\n[Next: Sam]`));
  const { ledger } = inn.playing;
  const { options } = ledger as unknown as { options: ConstructorParameters<typeof StoryLedger>[0] };
  inn.changes.push("Hm.", "Hm.", "Hm.");
  await say(inn, "First.");
  await ledger.read(true);
  expect([inn.read.length, ledger.hasGivenUp]).toEqual([3, true]);
  const [model] = options.models();
  const another = { ...model!, ref: { ...model!.ref, model: "another" } };
  await inn.story.allow(another.ref);
  await inn.story.trySave([], (now) => ({ ...now, background_model: another.ref }));
  options.models = () => [model!, another];
  await ledger.read(true);
  expect(inn.read[3]).toContain("First.");
  expect(ledger.hasGivenUp).toBe(false);
});

test("whoever edits a message has it read again, also beside those that were given up", async () => {
  const inn = await playInn(Array.from({ length: 12 }, (_, at) => `Reply ${at}.\n[Next: Sam]`));
  const { story, playing } = inn;
  const { ledger } = playing;
  await say(inn, "First.");
  await ledger.read(true);
  const read = story.branch.at(-1)!;
  inn.changes.push("Hm.", "Hm.", "Hm.", "Hm.");
  await say(inn, "Second.");
  for (let at = 0; at < 3; at += 1) await ledger.read(true);
  expect(ledger.hasGivenUp).toBe(true);
  inn.changes.length = 0;
  const before = inn.read.length;
  await ledger.read(true);
  expect(inn.read).toHaveLength(before);

  // It was read before them, and what was noted in it no longer counts.
  await story.edit(read.id, "She sweeps the floor.");
  await ledger.read(true);
  expect(inn.read).toHaveLength(before + 1);
  expect(inn.read.at(-1)).toContain("sweeps the floor");
  // One of those that were given up.
  await story.edit(story.branch.at(-1)!.id, "She sits down.");
  await ledger.read(true);
  expect(inn.read).toHaveLength(before + 2);
  expect(inn.read.at(-1)).toContain("She sits down.");
});

test("only messages as they were asked about are given up, not what an edit made of them meanwhile", async () => {
  const inn = await playInn(["Reply.\n[Next: Sam]"]);
  const { story, playing } = inn;
  const { ledger } = playing;
  inn.changes.push("Hm.", "Hm.", async () => {
    await story.edit(story.branch.at(-1)!.id, "She sits down.");
    // The page looks at it, which brings it up to the story as it stands.
    void ledger.isBehind;
    return "Hm.";
  });
  await say(inn, "First.");
  while (inn.changes.length) await ledger.read(true);
  expect(ledger.hasGivenUp).toBe(true);
  const before = inn.read.length;
  await ledger.read(true);
  expect(inn.read).toHaveLength(before + 1);
  expect(inn.read.at(-1)).toContain("She sits down.");
});

test("a nickname tells nobody who somebody is whose name is a spoiler", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]"]);
  const { story, playing } = inn;
  const marta = inn.who.Marta.character;
  await story.trySave([], (now) => ({
    ...now,
    cast: now.cast.map((one) => (one.piece === marta ? { ...one, place: "away" as const } : one)),
  }));
  const as = (spoiler: boolean) =>
    story.changeHere(marta, (now) => ({ ...now, name: "Alda Venn", nicknames: ["Fox"], spoiler }));
  await as(true);
  await say(inn, "The Fox mends nets at the mill.");
  const told = () => playing.ledger.tell(inn.who.Osric, 900, momentOf(story)).join();
  await playing.ledger.change(marta, { ...line(inn, marta, "Doing"), text: "mending nets", secret: false } as LedgerLine);
  expect(told()).not.toContain("Alda");
  await as(false);
  expect(told()).toContain("Alda Venn");
});
