import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { toasts } from "../../ui/toasts.svelte";
import { initSync } from "../../wasm/inn_wasm";
import MemoryScreen from "./MemoryScreen.svelte";
import { innRemembered } from "./testing.svelte";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: new Uint8Array(readFileSync(file)) });
});

// The test page has no dialogs of its own.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};

let stop = () => {};
afterEach(() => stop());

async function show() {
  const inn = await innRemembered();
  const { story, memory, people } = inn;
  const places = story.branch.length;
  memory.answers = [
    {
      scenes: [{ text: "Marta told Sam about the key." }],
      memories: [
        { title: "Tea", kind: "item", text: "Marta counts the cups.", messages: [places - 3] },
        { title: "Brass key", kind: "item", text: "It opens the cellar.", messages: [places - 1] },
      ],
    },
  ];
  await memory.remember();
  const onopen = vi.fn();
  const props = { memory, story, people, models: [], onopen, get saved() { return story.saved!; } };
  const page = mount(MemoryScreen, { target: document.body, props });
  stop = () => void unmount(page);
  await settle();
  return { ...inn, onopen };
}
const settle = async () => {
  await new Promise((done) => setTimeout(done));
  flushSync();
};
const text = () => document.body.textContent!.replace(/\s+/g, " ");
const find = (name: string, among: ParentNode = document) =>
  [...among.querySelectorAll("button")].find((one) => {
    const said = (one.getAttribute("aria-label") ?? one.textContent!).replace(/\s+/g, " ").trim();
    // A face without a picture shows a letter before the name.
    return said.startsWith(name) || said.endsWith(name);
  })!;
async function press(name: string, among?: ParentNode) {
  find(name, among).click();
  await settle();
}
const field = (label: string) => {
  const named = [...document.querySelectorAll("label")].find((one) => one.textContent!.includes(label))!;
  return document.getElementById(named.htmlFor) as HTMLTextAreaElement;
};
async function type(label: string, words: string) {
  const input = field(label);
  input.value = words;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
}

test("choosing a character shows only what they know", async () => {
  const { osric, people } = await show();
  expect(text()).toContain("Marta counts the cups.");
  expect(text()).toContain("It opens the cellar.");
  await press(people.find(({ id }) => id === osric)!.name);
  expect(text()).toContain("Marta counts the cups.");
  expect(text()).not.toContain("It opens the cellar.");
  expect(text()).not.toContain("about the key");
});

test("somebody taken off a memory is not told it, and it stays as it was", async () => {
  const { memory, osric, people } = await show();
  const { name } = people.find(({ id }) => id === osric)!;
  await press("Marta counts the cups.");
  const who = [...document.querySelectorAll("fieldset")].find((one) => one.textContent!.includes("Who knows it"))!;
  await press(name, who);
  const tea = memory.core.shown().find(({ versions }) => versions[0]!.wording.title === "Tea")!;
  expect(tea).toMatchObject({ locked: false, versions: [{ edited: false }] });
  await press(name);
  expect(text()).not.toContain("Marta counts the cups.");
});

test("a memory whose note cannot be read says so, and can only be deleted", async () => {
  const { memory } = await show();
  const tea = memory.core.shown().find(({ versions }) => versions[0]!.wording.title === "Tea")!;
  memory.core.setUnreadable(tea.id, true);
  await memory.act({ type: "pin", memory: tea.id, pinned: true });
  await settle();
  expect(text()).toContain("Told to no character for now");
  await press("Marta counts the cups.");
  expect(text()).toContain("What you changed about it cannot be read");
  expect(document.querySelector("textarea, .inside fieldset, .inside [role=switch]")).toBeNull();
  expect(find("Where it happened")).toBeDefined();
  await press("Delete");
  await press("Only the memory");
  expect(memory.core.shown().some(({ id }) => id === tea.id)).toBe(false);
});

test("what is damaged is deleted only after a question, and what is newer is not offered", async () => {
  const { memory } = await show();
  memory.unreadable = { damaged: 0, others: 1 };
  await settle();
  expect(text()).toContain("some characters may not be told new things");
  expect(text()).toContain("loading this page again may help");
  expect(find("Delete what cannot be read")).toBeUndefined();
  memory.unreadable = { damaged: 1, others: 0 };
  await settle();
  expect(text()).not.toContain("loading this page again may help");
  const drop = vi.spyOn(memory, "dropDamaged");
  await press("Delete what cannot be read");
  expect(text()).toContain("they may be told it again");
  await press("Cancel");
  expect(drop).not.toHaveBeenCalled();
  await press("Delete what cannot be read");
  await press("Delete for good");
  expect(drop).toHaveBeenCalledOnce();
  expect(text()).not.toContain("some characters may not be told new things");
});

test("typing is saved once they pause, and an empty field is left alone", async () => {
  const { memory } = await show();
  await press("Marta counts the cups.");
  const act = vi.spyOn(memory, "act");
  await type("What is remembered", "");
  await type("What is remembered", "Marta counts the spoons.");
  expect(act).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(act).toHaveBeenCalledTimes(1), 2000);
  await settle();
  expect(text()).toContain("Marta counts the spoons.");
  expect(field("What is remembered").value).toBe("Marta counts the spoons.");

  await type("What is remembered", "");
  await new Promise((done) => setTimeout(done, 1000));
  expect(act).toHaveBeenCalledTimes(1);
  expect(field("What is remembered").value).toBe("");
});

test("typing that is not saved yet is saved before anything else, and on leaving", async () => {
  const { memory } = await show();
  await press("Marta counts the cups.");
  await type("What is remembered", "Marta counts the spoons.");
  field("Always tell them").click();
  await settle();
  const texts = () => JSON.stringify(memory.core.shown());
  expect(texts()).toContain("spoons");
  expect(memory.core.shown().some(({ pinned }) => pinned)).toBe(true);
  await type("What is remembered", "Marta counts the forks.");
  stop();
  stop = () => {};
  await settle();
  expect(texts()).toContain("forks");
});

test("what cannot be saved stays in the field", async () => {
  const { memory } = await show();
  await press("Marta counts the cups.");
  memory.saves = false;
  await type("What is remembered", "Marta counts the spoons.");
  await new Promise((done) => setTimeout(done, 1000));
  await settle();
  expect(field("What is remembered").value).toBe("Marta counts the spoons.");
});

test("deleting can hide the message too", async () => {
  const { story, memory } = await show();
  await press("It opens the cellar.");
  await press("Delete");
  await press("Hide the message too");
  await vi.waitFor(() => expect(toasts.now?.text).toBe("Memory deleted, message hidden"));
  expect(text()).not.toContain("It opens the cellar.");
  expect(story.branch.filter(({ hidden }) => hidden).map((one) => one.text).join()).toContain("cellar");
  expect(JSON.stringify(memory.core.shown())).not.toContain("cellar");
});

test("a pinned memory of a hidden message is pointed out", async () => {
  const { story } = await show();
  await press("It opens the cellar.");
  field("Always tell them").click();
  await settle();
  expect(text()).not.toContain("Kept, although");
  await story.hide(story.branch.at(-2)!.id, true);
  await settle();
  expect(text()).toContain("Kept, although a message is hidden");
  await press("Delete: It opens the cellar.");
  expect(text()).not.toContain("It opens the cellar.");
});

test("the user's own words are known to those they chose", async () => {
  const { osric, sam, memory, people } = await show();
  await press("Write one yourself");
  await type("What should be remembered", "Osric hates tea.");
  const dialog = document.querySelector("dialog[open]")!;
  await press(people.find(({ id }) => id === osric)!.name, dialog);
  await press("Remember it");
  const own = memory.core.shown().find(({ versions }) => versions[0]!.run === null)!;
  expect(own.versions[0]!.wording).toMatchObject({
    text: "Osric hates tea.",
    known_by: { only: [osric, sam] },
  });
});

test("while the group is at several places, the page says what counts where", async () => {
  const { story, osric } = await show();
  expect(text()).not.toContain("at several places");
  const [lena, inn] = [crypto.randomUUID(), crypto.randomUUID()];
  const saved = await story.trySave([], (now) => ({
    ...now,
    personas: [...now.personas, { id: lena, kind: "player" }],
    elsewhere: [{ id: inn, people: [lena, osric] }],
  }));
  expect(saved).toBe(true);
  await vi.waitFor(() => expect(text()).toContain("What you write yourself counts at every one"));
});

test("the first look marks nothing, and later rounds are news until looked at", async () => {
  const { story, memory, marta, sam } = await show();
  await vi.waitFor(() => expect(story.saved!.memory.seen).toBe(story.branch.at(-1)!.id));
  const present = { known: [marta, sam] };
  const next = story.message({ from: "narrator", name: "", text: "The key is gone.", present });
  await story.save([next], (now) => ({ ...now, newest: next.id }));
  memory.answers = [
    { scenes: [{ text: "It vanished." }], memories: [{ title: "Clock", kind: "item", text: "Nothing hangs behind it.", messages: [1] }] },
  ];
  await press("Have the Scribe look it over");
  await vi.waitFor(() => expect(text()).toContain("New since last time"));
  expect(toasts.now?.text).toBe("2 new memories");
  await press("All fine");
  await vi.waitFor(() => expect(text()).not.toContain("New since last time"));
  expect(story.saved!.memory.seen).toBe(next.id);
});

test("what is missing is said beside the button, with what it takes only if that is a lot", async () => {
  const { memory, story } = await show();
  expect(text()).not.toContain("Not remembered yet");
  memory.skipped = () => [{ run: crypto.randomUUID(), messages: [story.branch[0]!.id] }];
  memory.act({ type: "pin", memory: memory.shown()[0]!.id, pinned: true });
  memory.costs = 4_300;
  await settle();
  expect(text()).toContain("Not remembered yet: Message 1");
  expect(text()).not.toContain("tokens.");
  memory.costs = 41_300;
  await settle();
  expect(text()).toContain("about 42,000 tokens");
});

test("beside the button it says that what was deleted can come back, only if that can be", async () => {
  const { memory } = await show();
  expect(text()).not.toContain("What you deleted there can come back");
  const [one, ...others] = memory.shown();
  memory.shown = () => [{ ...one!, versions: one!.versions.map((version) => ({ ...version, doubtful: true })) }, ...others];
  await memory.act({ type: "pin", memory: one!.id, pinned: true });
  await settle();
  expect(text()).toContain("What you deleted there can come back");
});

test("nothing is read before the service is allowed", async () => {
  const { memory } = await show();
  memory.asking = { name: "Lantern", service: "Attic" } as typeof memory.asking;
  await settle();
  expect(text()).toContain("May this AI service read the story?");
  await press("Allow for this story");
  expect(text()).not.toContain("May this AI service");
});

test("a chat from a file is read once the user says so, and they see what it takes", async () => {
  const { story, memory } = await show();
  expect(text()).not.toContain("the chat you brought in");
  memory.old = { messages: 1200, requests: 40, tokens: 90_000 };
  await story.trySave([], (now) => ({ ...now, memory: { ...now.memory, skips_imported: true } }));
  await settle();
  expect(text()).toMatch(/1.?200 messages too takes about 40 requests and 90.?000 tokens/);
  const remember = vi.spyOn(memory, "remember");
  await press("Read the old part too");
  expect(remember).toHaveBeenCalledOnce();
  expect(story.saved!.memory.skips_imported).toBe(false);
  expect(text()).not.toContain("the chat you brought in");
});

test("a long list begins with the newest and what is pinned, and a search finds the rest", async () => {
  const { memory, story } = await show();
  const wording = { about: [], pieces: [], keywords: [], known_by: "everyone", text: "It was lit." };
  const lit = (from: number, { id, revision }: { id: string; revision: number }) => {
    const changes = Array.from({ length: 125 }, (_, at) => ({
      memory: `many-${from + at}`,
      kind: "event",
      wording: { ...wording, title: `Lantern ${from + at}.` },
      sources: [0],
    }));
    const messages = [{ id, revision }];
    return JSON.stringify({ type: "run", id: `run-${from}`, outcome: true, changes, messages });
  };
  // The later ones in the list are from the oldest message.
  memory.core.put([lit(0, story.branch.at(-1)!), lit(125, story.branch[0]!)]);
  await memory.act({ type: "pin", memory: "many-249", pinned: true });
  await settle();
  const lanterns = () => text().match(/Lantern \d+\./g)!.length;
  expect(lanterns()).toBeLessThanOrEqual(101);
  expect(text()).toContain("Lantern 124.");
  expect(text()).toContain("Lantern 249.");
  expect(text()).not.toContain("Lantern 200.");
  expect(text()).toContain("of 252");

  await press("Show more");
  expect(lanterns()).toBeGreaterThan(190);
  await press("Show more");
  expect(lanterns()).toBe(250);
  expect(find("Show more")).toBeUndefined();
  expect(document.activeElement!.textContent).toBe("That is all of them.");

  const search = document.querySelector<HTMLInputElement>("[aria-label='Search memories']")!;
  search.value = "lantern 200";
  search.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  expect(text()).toContain("Lantern 200.");
});

test("what the AI wrote is listed by date, and can be taken back and brought back", async () => {
  await show();
  await press("Everything the Scribe changed");
  const list = document.querySelector("section[aria-label='Today']")!;
  expect(list.querySelectorAll("li")).toHaveLength(3);
  await press("Undo: Memory: Tea", list);
  expect(list.textContent).toContain("Taken back.");
  await press("Bring back: Memory: Tea", list);
  expect(list.textContent).not.toContain("Taken back.");
});
