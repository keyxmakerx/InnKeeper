import { expect, type Page, test } from "@playwright/test";
import type { SavedService } from "../src/app/ai/mine.svelte";
import type { Data } from "../src/app/data";
import { button, join, someone } from "./account/people";
import { begin, PretendService, say } from "./chat/service";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8095", contextOptions: { reducedMotion: "reduce" } });

let service: PretendService;
let said: string[];

test.beforeEach(async ({ page }) => {
  service = await PretendService.start();
  said = [];
  page.on("console", (message) => said.push(message.text()));
  page.on("pageerror", (error) => said.push(error.message));
});
test.afterEach(() => service.stop());

const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
const newest = (page: Page) => page.getByRole("article").last();
const YOURS = "\n[Next: Sam]";
const at = (place: string, words: string) => say(`[Now: First evening | ${place}]\n${words}`, YOURS);
const place = (page: Page, name: string) => page.getByRole("button", { name: `Place: ${name}` });
const last = () => service.asked.at(-1)!.messages.map(({ content }) => content).join("\n");

/** Begins the inn story as Sam, and writes once. */
async function play(page: Page, speaks = false) {
  await join(page, someone(), "e2e-chat-data");
  await page.waitForFunction(() => "data" in window);
  const own: SavedService = {
    name: "Lamp under the stairs",
    kind: "openai_compatible",
    base_url: `${service.address}/v1`,
    key: null,
    models: [
      { id: "small-lantern", name: "small-lantern", context_tokens: 8000 },
      ...(speaks
        ? [{ id: "small-voice", name: "small-voice", purpose: "speech" as const, context_tokens: null }]
        : []),
    ],
    no_retention: true,
  };
  await page.evaluate(
    (content) => (window as unknown as { data: Data }).data.save({ collection: "provider", parent: null, content }),
    own,
  );
  await page.getByRole("button", { name: /Snowed In at the Lantern/ }).click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Sam");
  await button(page, "Add").click();
  await button(page, "Begin the story").click();
  service.answers = [at("The common room", "Marta looks up.")];
  await write(page, "Good evening.");
  await button(page, "Allow for this story").click();
  await expect(newest(page)).toContainText("Marta looks up.");
}
async function write(page: Page, text: string) {
  await box(page).fill(text);
  await button(page, "Send").click();
}

/** Everybody goes up to the pass, and Sam stays at the inn. */
async function stayBehind(page: Page) {
  service.answers = [at("Greywether Pass", "They climb up to the old beacon.")];
  await write(page, "What is that light up there?");
  await expect(page.getByText(/^You are at Greywether Pass now/)).toBeVisible();
  await button(page, "Stay at the common room").click();
  const who = page.getByRole("dialog", { name: "Who stays behind?" });
  await who.getByRole("switch", { name: "Sam" }).check();
  await who.getByRole("button", { name: "Leave them" }).click();
  await expect(who).toHaveCount(0);
}

test("whoever stays here has what the others did covered, and can read it anyway", async ({ page }) => {
  await play(page);
  await stayBehind(page);
  await expect(page.getByText("Sam wasn’t there")).toBeVisible();
  await expect(page.getByText("old beacon")).toHaveCount(0);
  await expect(place(page, "The common room")).toBeVisible();
  await button(page, "Read it anyway").click();
  await expect(page.getByText("They climb up to the old beacon.")).toBeVisible();
  await button(page, "Cover it").click();
  await expect(page.getByText("old beacon")).toHaveCount(0);

  await button(page, "Read back").click();
  await expect(page.getByText("Sam wasn’t there")).toBeVisible();
  await expect(page.getByText("old beacon")).toHaveCount(0);
  await button(page, "Turns and settings").first().click();
  const always = page.getByRole("switch", { name: "Always show what happens elsewhere" });
  await always.check();
  await page.keyboard.press("Escape");
  await expect(page.getByText("They climb up to the old beacon.")).toBeVisible();
  await page.reload();
  await button(page, "Read back").click();
  await expect(page.getByText("They climb up to the old beacon.")).toBeVisible();

  // The story is where Sam is, for the AI too.
  service.answers = [say("Only the fire answers.", YOURS)];
  await write(page, "Hello?");
  await expect(newest(page)).toContainText("Only the fire answers.");
  expect(last()).toContain("Hello?");
  expect(last()).toContain("[Now: First evening | The common room]");
  expect(said.join("\n")).not.toMatch(/beacon|Greywether/i);
});

test("a reply says where it is being written, while the other place is on screen", async ({ page }) => {
  await play(page);
  await page.getByRole("button", { name: "You play Sam" }).click();
  await button(page, "Bring in another of yours").click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Lena");
  await button(page, "Add").click();
  await expect(button(page, "You play Lena. Change")).toBeVisible();
  // Lena goes up alone, and Sam is played while the reply up there arrives.
  await place(page, "The common room").click();
  await expect(page.getByText("The map begins with Lena’s first message.")).toBeVisible();
  await page.keyboard.press("Escape");
  service.answers = [say("Osric nods.", "\n[Next: Lena]")];
  await write(page, "I need some air.");
  await expect(newest(page)).toContainText("Osric nods.");
  await place(page, "The common room").click();
  await page.getByRole("dialog", { name: "Here" }).getByRole("button", { name: /^Greywether Pass/ }).click();
  const along = page.getByRole("button", { name: /comes along$/, pressed: true });
  while ((await along.count()) > 0) await along.first().click();
  service.answers = [begin("The path is steep and full of loose")];
  await button(page, "Send").click();
  await expect(newest(page)).toContainText("The path is steep and full of loose");
  await expect(newest(page).getByRole("paragraph").filter({ hasText: "Greywether Pass" })).toHaveCount(0);
  await button(page, "You play Lena. Change").click();
  await page.getByRole("dialog", { name: "Who you play" }).getByRole("button", { name: /^(. )?Sam/ }).click();
  await expect(place(page, "The common room")).toBeVisible();
  await expect(newest(page)).toContainText("The path is steep and full of loose");
  await expect(newest(page).getByText("Greywether Pass", { exact: true })).toBeVisible();
});

test("on a phone the row above the message box fades where it goes on", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await play(page);
  const order = page.getByRole("button", { name: /^Order:/ });
  const row = page.locator("[data-more]").filter({ has: order });
  await expect(row).toHaveCount(1);
  await order.focus();
  await order.scrollIntoViewIfNeeded();
  await expect(order).toBeInViewport({ ratio: 0.98 });
  await expect(row).toHaveCount(0);
});

test("what is covered is not read aloud, also when it is covered meanwhile", async ({ page }) => {
  service.seconds = 20;
  await play(page, true);
  await stayBehind(page);
  await expect(page.getByText("Sam wasn’t there")).toBeVisible();
  await expect(button(page, "Read aloud")).toHaveCount(0);
  await button(page, "Read it anyway").click();
  await button(page, "Read aloud").last().click();
  await expect.poll(() => service.spoken.length).toBeGreaterThan(0);
  await expect(button(page, "Stop reading aloud")).toBeVisible();
  await button(page, "Cover it").click();
  await expect(page.getByText(/ is heard\.$/)).toHaveCount(0);
  await expect(button(page, "Stop reading aloud")).toHaveCount(0);
  expect(service.spoken.map(({ input }) => input).join("\n")).toContain("old beacon");
});

test("what somebody says is coloured too when nobody chose a colour for them", async ({ page }) => {
  await play(page);
  service.answers = [say("Marta nods.", YOURS), say("Marta nods again.", "\n[Next: Lena]")];
  await write(page, "“Good evening.” *I sit down.*");
  await expect(newest(page)).toContainText("Marta nods.");
  await page.getByRole("button", { name: "You play Sam" }).click();
  await button(page, "Bring in another of yours").click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Lena");
  await button(page, "Add").click();
  await expect(button(page, "You play Lena. Change")).toBeVisible();
  await write(page, "* shuts the door * “What a night.”");
  await expect(newest(page)).toContainText("Marta nods again.");
  await button(page, "You play Lena. Change").click();
  await page.getByRole("dialog", { name: "Who you play" }).getByRole("button", { name: /^(. )?Sam/ }).click();

  const inkOf = async (words: string) => {
    const speech = page.getByRole("article").getByText(words, { exact: true });
    return speech.evaluate((one) => [getComputedStyle(one).color, getComputedStyle(one.parentElement!).color]);
  };
  const seen = async () => {
    const [hers, around] = await inkOf("“What a night.”");
    expect(hers).not.toBe(around);
    await expect(page.locator("em").filter({ hasText: "shuts the door" })).toBeVisible();
    return hers;
  };
  await button(page, "Earlier").click();
  const onStage = await seen();
  await button(page, "Read back").click();
  expect(await seen()).toBe(onStage);
  expect((await inkOf("“Good evening.”"))[0]).toBe(onStage);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/speech.png` });
});

test("two of one's own are in two places, and meet again", async ({ page }) => {
  await play(page);
  await button(page, "You play Sam").click();
  const people = page.getByRole("dialog", { name: "Who you play" });
  await button(page, "Bring in another of yours").click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Lena");
  await button(page, "Add").click();
  await expect(button(page, "You play Lena. Change")).toBeVisible();

  const playing = async (from: string, to: string) => {
    await button(page, `You play ${from}. Change`).click();
    await people.getByRole("button", { name: new RegExp(`^(. )?${to}`) }).click();
    await expect(button(page, `You play ${to}. Change`)).toBeVisible();
  };
  // She has heard nothing yet, so there is no map to show.
  const here = page.getByRole("dialog", { name: "Here" });
  await place(page, "The common room").click();
  await expect(here.getByRole("heading", { name: "The common room" })).toBeVisible();
  await expect(here.getByText("The map begins with Lena’s first message.")).toBeVisible();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/here-begins.png` });
  await button(page, "We are somewhere else").click();
  await expect(here.getByLabel("Where the story is")).toHaveValue("The common room");
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await playing("Lena", "Sam");

  // Sam goes up alone.
  const goAlone = async (from: string, to: RegExp) => {
    await place(page, from).click();
    await here.getByRole("button", { name: to }).click();
    const along = page.getByRole("button", { name: /comes along$/, pressed: true });
    while ((await along.count()) > 0) await along.first().click();
    await button(page, "Send").click();
  };
  service.answers = [say("The wind howls.", YOURS)];
  await goAlone("The common room", /^Greywether Pass/);
  await expect(newest(page)).toContainText("The wind howls.");
  await expect(page.getByText(/^Your AI plays one place after the other now/)).toBeVisible();
  await expect(place(page, "Greywether Pass")).toBeVisible();

  await button(page, "You play Sam. Change").click();
  await expect(people.getByText("At the common room")).toBeVisible();
  await expect(people.getByText("Stays there and says nothing.")).toBeVisible();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/two-places.png` });
  await page.keyboard.press("Escape");
  await playing("Sam", "Lena");
  await expect(place(page, "The common room")).toBeVisible();
  service.answers = [say("Marta shrugs.", "\n[Next: Lena]")];
  await write(page, "Where is Sam?");
  await expect(newest(page)).toContainText("Marta shrugs.");
  expect(last()).toContain("Where is Sam?");
  expect(last()).not.toMatch(/The wind howls|I go to Greywether/);
  await expect(page.getByText(/wasn’t there|Elsewhere,/)).toHaveCount(0);

  // What is read back says where it was said.
  await button(page, "Read back").click();
  const log = page.getByRole("paragraph").filter({ hasText: /^First evening, / });
  await expect(log.last()).toHaveText("First evening, The common room");
  await expect(log.nth(-2)).toHaveText("First evening, Greywether Pass");
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/read-back-places.png` });
  await button(page, "Back to the scene").click();

  // Sam comes back. The newest reply is still from the inn, and says so.
  const where = (name: string) => newest(page).getByRole("paragraph").filter({ hasText: name });
  await expect(where("Greywether Pass")).toHaveCount(0);
  await expect(where("The common room")).toHaveCount(0);
  await playing("Lena", "Sam");
  await expect(place(page, "Greywether Pass")).toBeVisible();
  await expect(newest(page)).toContainText("Marta shrugs.");
  await expect(where("The common room")).toHaveText("The common room");
  await expectAccessible(page);
  if (process.env.PICTURES) {
    await expect(page.getByText("You play Sam now")).toHaveCount(0, { timeout: 15_000 });
    await page.screenshot({ path: `${process.env.PICTURES}/said-elsewhere.png` });
    await page.setViewportSize(sizes.phone);
    await page.screenshot({ path: `${process.env.PICTURES}/said-elsewhere-phone.png` });
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  // It goes by the message that is shown.
  for (let turns = 0; turns < 2; turns++) await button(page, "Earlier").click();
  await expect(newest(page)).toContainText("The wind howls.");
  await expect(where("The common room")).toHaveCount(0);
  for (let turns = 0; turns < 2; turns++) await button(page, "Later").click();
  service.answers = [say("Snow falls off the coat.", YOURS)];
  await goAlone("Greywether Pass", /^The Lantern Inn/);
  await expect(newest(page)).toContainText("Snow falls off the coat.");
  await expect(page.getByText(/Lena.* (is|are) here\./)).toBeVisible();
  await button(page, "You play Sam. Change").click();
  await expect(people.getByText("At the common room")).toHaveCount(0);
  await expect(people.getByText("Is there, sees everything and says nothing.")).toBeVisible();
  expect(said.join("\n")).not.toMatch(/Lena|Greywether|snow/i);

  // Both play, and neither counts as one of the cast.
  await page.goto("/#/");
  const faces = page.getByRole("list", { name: "Your people" });
  await expect(faces).toContainText("Marta Quill");
  await expect(faces).not.toContainText(/Sam|Lena/);
  await button(page, "Change Snowed In at the Lantern").click();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/change-story.png` });
  await button(page, "Save as text").click();
  const text = page.getByRole("dialog", { name: "Save as text" });
  await expect(text.getByRole("button", { name: "Save the file" })).toBeInViewport();
  await expect(button(page, "Save")).toHaveCount(0);
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/save-as-text.png` });
  await text.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("dialog", { name: "Change this story" })).toBeVisible();
});

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`easy to read and use: ${size}, ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme });
      const look = async (name: string) => {
        await expectAccessible(page);
        if (process.env.PICTURES) {
          await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
        }
      };
      await play(page);
      await stayBehind(page);
      await look("covered");
      await button(page, "Read it anyway").click();
      await look("uncovered");
      await button(page, "Read back").click();
      await look("read-back-covered");
      await button(page, "Turns and settings").first().click();
      await page.getByRole("switch", { name: "The group may split up" }).scrollIntoViewIfNeeded();
      await look("split-settings");
    });
  }
}
