import { expect, type Locator, type Page, test } from "@playwright/test";
import { button, joinQuiet, QUIET } from "./account/people";
import { beginStory } from "./chat/play";
import { PretendService, say } from "./chat/service";

// What somebody writes on the way from an idea to the first reply has to reach the AI. Each
// box gets a word that stands nowhere else, and each word is then looked for in what is sent.
//
// The boxes are found on the page, so a new one is part of this by itself. One that no AI
// gets stands in a list with the reason. So this fails when a box loses its way to the AI, and
// also when one of a list is sent after all.
test.use({ baseURL: QUIET, contextOptions: { reducedMotion: "reduce" } });

let service: PretendService;
test.beforeEach(async () => void (service = await PretendService.start()));
test.afterEach(() => service.stop());

/** Why a box is not in the first requests, by where it stands. */
type Reasons = Record<string, string>;

const OUTFITS = "A wardrobe to pick from. The AI is told what somebody wears once it is put on.";
const TAGS = "To find it in one's collection, and the page says that no AI reads them.";
const TITLE = "The title alone is never sent.";
const LINE = "Says on the story's page what it is about, for whoever plays.";
const WAY = "To tell the ways to begin apart.";
const GROUP = "Whoever is not there is folded away under it.";
const CALLS = "Only what it brings in is sent.";
const WHOLE = "What is written below it is sent, and says more.";
const LATER = "An AI gets one at a time, after some messages.";
const DIRECTOR = "A question for the scene director, and there is none here.";
const LEVEL = "The story is SFW, so only the box for that counts.";
const MAP = "The AI hears of a place when the story is there, or somebody goes there.";

/** No part of a story: these look for something, or ask an AI. */
const TOOLS = /^(Search|Find|Goes with|What should change)/;

class Marks {
  private readonly words = new Map<string, string>();
  /** Boxes that add something and are empty again afterwards. */
  private readonly adders = new Set<string>();

  /** The word that was written there. */
  readonly of = (where: string): string => {
    const word = this.words.get(where);
    if (!word) throw new Error(`Nothing was written into “${where}”. There is: ${[...this.words.keys()].join(" | ")}`);
    return word;
  };

  /** A name as much as a word, and in no text of the app: "Zovabax", "Zovabex" and so on. */
  private next(): string {
    const at = this.words.size;
    const [a, b, c] = [at % 5, Math.floor(at / 5) % 12, Math.floor(at / 60)];
    if (c > 4) throw new Error("There are no words left");
    return `Zov${"aeiou"[c]}${"bdfgklmnprst"[b]}${"aeiou"[a]}x`;
  }

  /** Writes into every box in there that has none of the words yet, also into those that
   * come up on the way. */
  async fill(where: string, all: Locator, only = /./): Promise<void> {
    const before = this.words.size;
    while (await this.fillOne(where, all, only));
    if (this.words.size === before) throw new Error(`There is nothing to write into: ${where}`);
  }

  /** One at a time, because the page may draw the others anew. */
  private async fillOne(where: string, all: Locator, only: RegExp): Promise<boolean> {
    const boxes = all.locator("input:not([type]), input[type=text], textarea").filter({ visible: true });
    const found = await boxes.evaluateAll((every) =>
      (every as (HTMLInputElement | HTMLTextAreaElement)[]).map((one) => ({
        id: (one.dataset["word"] ??= crypto.randomUUID()),
        name: one.ariaLabel || one.labels?.[0]?.textContent?.trim() || one.placeholder,
        value: one.value,
        isNumber: one.inputMode === "numeric",
      })),
    );
    const mine = [...this.words.values()];
    for (const { id, name, value, isNumber } of found) {
      // The sections that somebody starts with keep their titles, so that a list can name them.
      if (TOOLS.test(name) || !only.test(name) || mine.includes(value) || (name === "Section name" && value)) continue;
      const named = `${where}: ${mine.reduce((left, word) => left.replaceAll(word, "…"), name)}`;
      if (this.adders.has(named)) continue;
      let key = named;
      for (let more = 2; this.words.has(key); more += 1) key = `${named} ${more}`;
      const word = isNumber ? String(41 + this.words.size) : this.next();
      this.words.set(key, word);

      const box = all.locator(`[data-word="${id}"]`);
      await box.fill(word);
      if (name.startsWith("Add ")) await box.press("Enter");
      if (await box.count()) await box.blur();
      if ((await box.count()) && (await box.inputValue()) === "") this.adders.add(named);
      return true;
    }
    return false;
  }

  /** What was written and is in no request. What was said in the story proves nothing, so
   * that is taken out first. */
  expectSent(said: string, leftOut: Reasons): void {
    const sent = service.asked.flatMap(({ messages }) => messages.map(({ content }) => content));
    const all = sent.join("\n");
    expect(all).toContain(said);
    const rest = all.replaceAll(said, "");
    // A number alone could stand there for something else.
    const isSent = (word: string) => rest.includes(/^\d/.test(word) ? `Age: ${word}` : word);
    const missing = [...this.words].filter(([, word]) => !isSent(word)).map(([where]) => where);
    expect(missing.sort()).toEqual(Object.keys(leftOut).sort());
  }
}

const main = (page: Page) => page.getByRole("main");
const dialog = (page: Page) => page.getByRole("dialog");
const saved = (page: Page) => expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

async function addService(page: Page) {
  await page.goto("/#/services");
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await page.getByLabel("Address").fill(`${service.address}/v1`);
  await button(page, "Connect").click();
  await page.getByRole("checkbox", { name: "small-lantern" }).check();
  await expect(page.getByRole("article", { name: "Ollama" })).toBeVisible();
}

/** Adds one thing to a story or a scene, and writes into all of its boxes, or only into some. */
async function add(page: Page, marks: Marks, what: string, where: string, only?: RegExp) {
  await button(page, what).click();
  await marks.fill(where, unfolded(page), only);
  await button(page, "Done").click();
}
const unfolded = (page: Page) => page.locator("li, section").filter({ has: button(page, "Done") }).last();

/** Its name gets the focus a moment later, and would take what is being typed elsewhere. */
async function addPiece(place: Locator) {
  await place.getByRole("button", { name: "Add a piece" }).click();
  await expect(place.getByLabel("What it is", { exact: true })).toBeFocused();
}

async function addPersona(page: Page, marks: Marks) {
  await button(page, "Add a persona").click();
  await marks.fill("Add a persona", dialog(page));
  await button(page, "Add").click();
  await expect(dialog(page)).toHaveCount(0);
}

async function pick(page: Page, from: string) {
  await button(page, from).click();
  await dialog(page).getByRole("checkbox").check();
  await dialog(page).getByRole("button", { name: /^Add 1/ }).click();
  await expect(dialog(page)).toHaveCount(0);
}

/** Names these in the story's first message. Two voices answer. */
async function speakOf(page: Page, names: readonly string[], next: string, place = "The quay"): Promise<string> {
  const said = `Hello there, ${names.join(", ")}.`;
  service.answers = [say(`[Now: Day 1 | ${place}]\nOne nods.\n[Next: ${next}]`), say(`[Now: Day 1 | ${place}]\nTwo nod.`)];
  await page.getByRole("textbox", { name: /^Your message/ }).fill(said);
  await button(page, "Send").click();
  await button(page, "Allow for this story").click();
  await expect.poll(() => service.asked.length).toBe(2);
  return said;
}

test("somebody new, and a new story with them", async ({ page }) => {
  test.slow();
  const marks = new Marks();
  await joinQuiet(page);
  await addService(page);

  await page.goto("/#/collection/new");
  await button(page, "Go on").click();
  await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
  await marks.fill("Somebody new", main(page));
  await button(page, "Go on").click();
  await expect(page.getByLabel("How they talk")).toBeVisible();
  await marks.fill("Somebody new", main(page));
  await button(page, "Save").click();
  await expect(page).toHaveURL(/change$/);

  await page.goto("/#/collection/new");
  await expect(page.getByLabel("Who is it?")).toBeVisible();
  await marks.fill("Somebody new", main(page));
  await button(page, "Write it all myself").click();
  await expect(page.getByLabel("In one line", { exact: true })).toBeVisible();
  await button(page, "Add a section").click();
  await marks.fill("A character", main(page));
  const outfits = page.locator("section").filter({ has: page.getByRole("heading", { name: "Outfits" }) });
  await addPiece(outfits);
  await marks.fill("In an outfit", outfits, /^(What it is|Or in your own words)$/);
  const begins = page.getByRole("article", { name: /begins a story$/ });
  await addPiece(begins);
  await marks.fill("When they begin", begins, /^(What it is|Or in your own words)$/);
  await begins.getByRole("button", { name: /^Feeling/ }).click();
  await marks.fill("When they begin", begins, /^Feeling$/);
  await saved(page);

  await button(page, "Begin a story").click();
  await pick(page, "Add your people");
  await addPersona(page, marks);
  // As long as nobody has written in it, it takes over the title.
  await page.getByLabel("What it is about").fill("Something else.");
  await marks.fill("A new story", main(page));
  await beginStory(page, "Begin");

  const said = await speakOf(page, [marks.of("Somebody new: Name")], marks.of("A character: Name"));
  marks.expectSent(said, {
    "Somebody new: What they say first": "The story began with the narrator's first line.",
    "A character: Add an outfit": OUTFITS,
    "In an outfit: What it is": OUTFITS,
    "In an outfit: Or in your own words": OUTFITS,
    "A character: Tags": TAGS,
    "A new story: What it is called": TITLE,
  });
});

test("a story that is set up by hand", async ({ page }) => {
  test.slow();
  const marks = new Marks();
  await joinQuiet(page);
  await addService(page);

  await page.goto("/#/settings/taste");
  for (const more of ["Add something you enjoy", "Add something you are tired of"]) {
    await button(page, more).click();
    await page.getByLabel("What is it?").selectOption("Something else, in my own words");
    await marks.fill("Your taste", main(page));
    await button(page, "Add it").click();
  }
  await page.getByRole("switch", { name: "Ollama" }).click();

  await page.goto("/#/settings/levels");
  await expect(page.getByLabel("In all your SFW stories")).toBeVisible();
  await marks.fill("At a level", main(page));
  for (const level of ["NSFW", "Edge"]) {
    await page.goto(`/#/settings/${level.toLowerCase()}`);
    await expect(page.getByLabel(`In all your ${level} stories`)).toBeVisible();
    await marks.fill(level, main(page));
  }

  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "Lore" }).check();
  await button(page, "New lorebook").click();
  await expect(page.getByLabel("Name of the lorebook")).toBeVisible();
  await marks.fill("A lorebook", main(page));
  await button(page, "New place").click();
  await marks.fill("In a lorebook", main(page));
  await saved(page);

  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "You play", exact: true }).check();
  await button(page, "Somebody new").click();
  await button(page, "Add a section").click();
  await marks.fill("Whom you play", main(page));
  await page.getByRole("link", { name: "Open the page" }).click();
  for (const more of ["Add to “Never”", "Add to “Rather not”", "Add a wish"]) await button(page, more).click();
  await marks.fill("Likes and limits", main(page));
  await button(page, "Write them myself").click();
  await marks.fill("Likes and limits", main(page));
  await saved(page);

  await page.goto("/#/");
  await page.getByRole("link", { name: "Write my own" }).click();
  await button(page, "Set it up first").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  await marks.fill("The story", main(page));
  await add(page, marks, "Add a way in", "A way in");
  await add(page, marks, "New character", "A character");
  await add(page, marks, "New place", "A place");
  await add(page, marks, "New rule", "A rule");
  await button(page, "New event").click();
  for (const more of ["Something happens", "Someone says", "Add an ending"]) await button(page, more).click();
  await marks.fill("An event", unfolded(page));
  await button(page, "Done").click();
  // Not everybody writes more than a name and a line.
  await add(page, marks, "New place", "A short place", /^(Name|In one line)$/);
  await add(page, marks, "New rule", "A short rule", /^(Name|In one line)$/);
  const situation = page.locator('[data-part="situation"]');
  await situation.getByRole("button", { name: "Add a section" }).click();
  await marks.fill("The situation", situation);
  await pick(page, "Add a lorebook");
  await page.getByRole("button", { name: /^How open it is/ }).click();
  await dialog(page).getByRole("radio", { name: "SFW", exact: true }).check();
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await saved(page);

  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await button(page, "Add").click();
  await button(page, "Place").click();
  const place = page.getByRole("group", { name: "New place", exact: true });
  await place.getByRole("button", { name: "Name" }).click();
  await marks.fill("The map", dialog(page));
  await button(page, "Call it that").click();
  const named = page.getByRole("group", { name: marks.of("The map: Name"), exact: true });
  await named.getByRole("button", { name: "Join" }).click();
  await page.locator("[data-mark]").filter({ hasText: marks.of("A place: Name") }).click();
  await button(page, "Done").click();
  await button(page, "Settings of the map").click();
  await marks.fill("The map", dialog(page));
  await page.keyboard.press("Escape");
  await main(page).getByRole("link").first().click();

  await page.getByRole("link", { name: "Start the story" }).click();
  await button(page, "Begin like this").click();
  const names = ["A character: Name", "A short place: Name", "A short rule: Name"];
  const calls = ["A place", "A rule", "In a lorebook"].map((one) => `${one}: When someone says`);
  const all = [...names, ...calls, "An event: Someone says"].map(marks.of);
  const said = await speakOf(page, all, "narrator", marks.of("A place: Name"));
  marks.expectSent(said, {
    "Your taste: In your words": LATER,
    "Your taste: In your words 2": LATER,
    "NSFW: A word of your own that ends it too": "Only the app looks for it. No AI is told.",
    "NSFW: In all your NSFW stories": LEVEL,
    "Edge: Another one": LEVEL,
    "Edge: In all your Edge stories": LEVEL,
    "A lorebook: Name of the lorebook": "To find it in one's collection.",
    "A lorebook: In one line": "To find it in one's collection.",
    "In a lorebook: In one line": WHOLE,
    "In a lorebook: When someone says": CALLS,
    "Whom you play: Add an outfit": OUTFITS,
    "Likes and limits: What do you wish for?": "Only the AI that writes the hints is told, after a yes.",
    "Likes and limits: Hint 1": LATER,
    "Likes and limits: Hint 2": LATER,
    "Likes and limits: Hint 3": LATER,
    "The story: Title": TITLE,
    "The story: In a few words": LINE,
    "A way in: Name": WAY,
    "A character: Add an outfit": OUTFITS,
    "A character: Group": GROUP,
    "A place: In one line": WHOLE,
    "A place: When someone says": CALLS,
    "A rule: In one line": WHOLE,
    "A rule: When someone says": CALLS,
    "An event: In one line": WHOLE,
    "An event: Someone says": CALLS,
    "An event: What has to happen": DIRECTOR,
    "An event: What happens": DIRECTOR,
    "An event: What is remembered": "For the memory, once the event is over.",
    "The map: Name of this map": MAP,
    "The map: A larger map around this one": MAP,
  });
});

test("a scene that is changed first", async ({ page }) => {
  test.slow();
  const marks = new Marks();
  await joinQuiet(page);
  await addService(page);
  await page.goto("/#/");
  await page.getByRole("button", { name: /Snowed In at the Lantern/ }).click();
  await page.getByRole("link", { name: "Change it first" }).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  await marks.fill("The scene", main(page));
  await add(page, marks, "New character", "A character");
  await add(page, marks, "Add a way in", "A way in");
  await saved(page);

  await button(page, "Begin a story").click();
  await addPersona(page, marks);
  await page.getByRole("radio", { name: new RegExp(marks.of("A way in: Name")) }).check();
  await beginStory(page, "Begin");
  const said = await speakOf(page, [marks.of("A character: Name")], "narrator");
  marks.expectSent(said, {
    "The scene: Title": TITLE,
    "The scene: In a few words": LINE,
    "The scene: Tags": TAGS,
    "A character: Add an outfit": OUTFITS,
    "A character: Group": GROUP,
    "A way in: Name": WAY,
  });
});
