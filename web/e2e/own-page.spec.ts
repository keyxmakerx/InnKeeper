import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { PretendService, say } from "./chat/service";
import { cutOff, expectAccessible, sizes } from "./gallery/checks";

// What is changed on a story's page stays in that story.
test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const row = (page: Page, name: string) =>
  page.locator("button[data-row]").filter({ hasText: name }).first();
const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const saved = (page: Page) => expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
const dialog = (page: Page) => page.getByRole("dialog");
const only = (page: Page) => page.getByText("Changes here count only in this story.");

async function twoStories(page: Page) {
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write two stories").click();
  await expect(field(page, "Title")).toHaveValue("Snowed In at the Lantern");
}

/** The page of the other story, or of what is in the collection. */
async function lookAt(page: Page, where: "The other one" | "the collection") {
  if (where === "the collection") return void (await page.goto("/#/collection"));
  await page.goto("/#/");
  const story = await page.getByRole("link", { name: where }).getAttribute("href");
  await page.goto(`/${story}/write`);
  await expect(field(page, "Title")).toHaveValue(where);
}

/** `open` opens a dialog anew in each size, because it looks at its height then. */
async function looksRight(page: Page, name: string, open?: string) {
  const before = page.viewportSize()!;
  for (const [size, viewport] of Object.entries(sizes)) {
    await page.setViewportSize(viewport);
    if (open) await button(page, open).click();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expectAccessible(page);
      if (process.env.PICTURES) {
        await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
      }
    }
    if (open) await button(page, "Leave it").click();
  }
  await page.setViewportSize(before);
}

test("a line changed in one story leaves the other story and the collection alone, and the AI reads it", async ({ page }) => {
  test.slow();
  const service = await PretendService.start();
  await join(page, someone(), "e2e-story-data");
  await page.getByLabel("Address of an AI").fill(`${service.address}/v1`);
  await button(page, "Add the AI").click();
  await button(page, "Write two stories").click();
  await expect(field(page, "Title")).toHaveValue("Snowed In at the Lantern");
  const here = page.url();
  await row(page, "Marta Quill").click();
  await expect(only(page)).toBeVisible();
  await expect(button(page, "Also change the original")).toHaveCount(0);
  await field(page, "In one line").fill("Keeps the inn, and a brass telescope.");
  await field(page, "Personality, text").fill("Polishes the brass telescope when she is worried.");
  await saved(page);
  await expect(button(page, "Also change the original")).toBeVisible();
  await looksRight(page, "own-changed");

  await lookAt(page, "The other one");
  await row(page, "Marta Quill").click();
  await expect(field(page, "In one line")).not.toHaveValue(/telescope/);
  await lookAt(page, "the collection");
  await page.getByRole("radio", { name: /^In your stories/ }).check();
  await expect(page.getByText("Marta Quill").first()).toBeVisible();
  await expect(page.getByText(/telescope/)).toHaveCount(0);

  await page.goto(here);
  await expect(row(page, "Marta Quill")).toContainText("telescope");
  await page.getByRole("link", { name: "Start the story" }).click();
  await button(page, "Begin like this").first().click();
  service.answers = [say("Boots off.")];
  await page.getByRole("textbox", { name: /^Your message/ }).fill("Marta, is there a room?");
  await button(page, "Send").click();
  await button(page, "Allow for this story").click();
  await expect.poll(() => JSON.stringify(service.asked)).toContain("brass telescope");
  await service.stop();
});

test("Undo back to nothing leaves no version behind, for a persona too", async ({ page }) => {
  await twoStories(page);
  await row(page, "Robin").click();
  await field(page, "Name").fill("Robin of the Pass");
  await saved(page);
  await expect(button(page, "Back to the original")).toBeVisible();
  await page.reload();
  await expect(row(page, "Robin of the Pass")).toBeVisible();
  await row(page, "Robin of the Pass").click();
  await field(page, "Name").fill("Somebody");
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(field(page, "Name")).toHaveValue("Robin of the Pass");
  // By hand. Then the story follows the original again.
  await field(page, "Name").fill("Robin");
  await expect(button(page, "Back to the original")).toHaveCount(0);
  await saved(page);
  await lookAt(page, "The other one");
  await expect(row(page, "Robin")).not.toContainText("of the Pass");
});

test("the original gets the text of the story, or the story goes back to it", async ({ page }) => {
  test.slow();
  await twoStories(page);
  const here = page.url();
  await row(page, "Marta Quill").click();
  await field(page, "Name").fill("Marta the Bold");
  await field(page, "Personality, text").fill("Counts everything twice, and says so.");
  await saved(page);
  const asked = page.waitForEvent("filechooser");
  await button(page, "Choose a picture").click();
  await dialog(page).getByText("Use a picture of your own").click();
  await (await asked).setFiles(resolve(import.meta.dirname, "gallery/art/wren.webp"));
  await expect(dialog(page)).toHaveCount(0);

  await looksRight(page, "own-back", "Back to the original");
  await button(page, "Back to the original").click();
  await expect(dialog(page)).toContainText("Marta Quill");
  await expect(dialog(page)).toContainText("Counts everything twice");
  await dialog(page).getByRole("button", { name: "Back to the original" }).click();
  await expect(field(page, "Name")).toHaveValue("Marta Quill");
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(field(page, "Name")).toHaveValue("Marta the Bold");
  await expect(page.locator("[data-open] img").first()).toHaveAttribute("src", /^blob:/);

  await looksRight(page, "own-take", "Also change the original");
  await button(page, "Also change the original").click();
  await dialog(page).getByRole("button", { name: "Change the original" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page, "Also change the original")).toHaveCount(0);
  await saved(page);
  await lookAt(page, "The other one");
  await row(page, "Marta the Bold").click();
  await expect(field(page, "Personality, text")).toHaveValue("Counts everything twice, and says so.");
  await expect(page.locator("[data-open] img").first()).toHaveAttribute("src", /^blob:/);
  await page.goto(here);
  await expect(row(page, "Marta the Bold")).toBeVisible();
});

test("what the Scribe changed is marked and taken back, and what it asks waits", async ({ page }) => {
  await twoStories(page);
  await page.goto("/#/");
  await button(page, "Let the Scribe write").click();
  await page.getByRole("button", { name: /The Scribe wasn’t sure/ }).click();
  await expect(page.getByText("Change “Profile” of Osric Vane in this story?")).toBeVisible();
  await expect(page.getByText("Osric Vane does not know this yet, and will with your yes.")).toBeVisible();
  await looksRight(page, "own-asks");
  await button(page, "Take it").click();
  await expect(page.getByText("Nothing is open with the Scribe any more.")).toBeVisible();
  await row(page, "Osric Vane").click();
  await page.getByRole("button", { name: /What the Scribe changed/ }).click();
  await expect(page.getByText("Since then: he has a scar on his left hand.").first()).toBeVisible();
  await looksRight(page, "own-written");
  await page.getByRole("button", { name: /^Undo: Brought up to date/ }).click();
  await expect(page.getByText("Taken back. It is as it was before.")).toBeVisible();
  await expect(button(page, "Back to the original")).toHaveCount(0);
  await page.getByRole("button", { name: /^Bring back: / }).click();
  await expect(button(page, "Back to the original")).toBeVisible();
});

test("a soft dot leads from the story to what the Scribe asks, and goes once it was seen", async ({ page }) => {
  await twoStories(page);
  await page.goto("/#/");
  await button(page, "Let the Scribe write").click();
  await expect(page.getByRole("button", { name: /The Scribe wasn’t sure/ })).toBeVisible();
  await page.goto(page.url().replace(/\/write.*$/, ""));
  await expect(page.getByRole("link", { name: "Your stories. Something is worth a look" })).toBeVisible();
  await button(page, "Turns and settings").click();
  await dialog(page).getByRole("link", { name: "Worth a look" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Worth a look" })).toBeVisible();
  await expect(page.getByText("Osric Vane does not know this yet, and will with your yes.")).toBeVisible();
  for (const look of ["block", "ink", "velvet"]) {
    await page.evaluate((look) => {
      document.documentElement.dataset.look = look;
      return document.fonts.ready;
    }, look);
    expect(await cutOff(page), "words that are cut off").toEqual([]);
    await looksRight(page, `worth-a-look-${look}`);
  }
  const back = page.getByRole("link", { name: "Back to the story" });
  await back.click();
  // It still waits, but it is not new any more.
  await expect(page.getByRole("link", { name: "Your stories", exact: true })).toBeVisible();
  await button(page, "Turns and settings").click();
  await dialog(page).getByRole("link", { name: "Worth a look" }).click();
  await button(page, "Take it").click();
  await expect(page.getByText("Nothing is open with the Scribe any more.")).toBeVisible();
  await expect(page.getByText("Nothing waits for you here.")).toHaveCount(0);
  await back.click();
  await button(page, "Turns and settings").click();
  await expect(dialog(page).getByRole("link", { name: "Worth a look" })).toHaveCount(0);

  // Whoever comes by an old address is told what the page is for.
  await page.goto("/#/worth");
  await expect(page.getByText("Nothing waits for you here.")).toBeVisible();
  await expect(page.getByText("A soft dot then leads you here.")).toBeVisible();
  await looksRight(page, "worth-nothing");
});
