import { expect, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { fail, PretendService, say } from "./chat/service";
import { expectAccessible, sizes } from "./gallery/checks";

// The server of the story tests.
test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const WISH = "Would like to be asked to dance";
const HINTS = ["Music comes from somewhere near.", "A foot taps along.", "Somebody asks for this dance."];

let ai: PretendService;
test.beforeEach(async () => void (ai = await PretendService.start()));
test.afterEach(() => ai.stop());

const dialog = (page: Page) => page.getByRole("dialog", { name: "Who may read this wish, once?" });
const row = (page: Page) => page.getByRole("button", { name: new RegExp(`^${WISH}`) });
const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
/** The page says so only when the server has every change. */
const saved = (page: Page) => expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

/** The page of somebody new whom the user plays. */
async function open(page: Page, withAi = false) {
  await join(page, someone(), "e2e-story-data");
  if (withAi) {
    const address = field(page, "Address of an AI");
    await address.fill(`${ai.address}/v1`);
    await button(page, "Add the AI").click();
    await expect(address).toHaveValue("");
  }
  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "You play", exact: true }).check();
  await button(page, "Somebody new").click();
  await page.getByRole("link", { name: "Open the page" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Likes and limits" })).toBeVisible();
}

test("limits and a wish written by hand stay, and Undo brings back what was removed", async ({ page }) => {
  await open(page);
  await button(page, "Add to “Never”").click();
  await expect(field(page, "Never, 1")).toBeFocused();
  await page.keyboard.type("Spiders, up close");
  await button(page, "Add to “Rather not”").click();
  await page.keyboard.type("Long fights");

  await button(page, "Add a wish").click();
  await field(page, "What do you wish for?").fill(WISH);
  await button(page, "Write them myself").click();
  for (const [at, hint] of HINTS.entries()) await field(page, `Hint ${at + 1}`).fill(hint);
  await expect(row(page)).toContainText("Now. 3 hints");
  await button(page, "Cover them").click();
  await expect(field(page, "Hint 1")).toHaveCount(0);
  await saved(page);

  await page.reload();
  await expect(field(page, "Never, 1")).toHaveValue("Spiders, up close");
  await expect(field(page, "Rather not, 1")).toHaveValue("Long fights");
  await expect(row(page)).toContainText("3 hints, covered");
  await row(page).click();
  await button(page, "Look at them").click();
  await expect(field(page, "Hint 3")).toHaveValue(HINTS[2]!);

  await button(page, "Delete this wish").click();
  await expect(row(page)).toHaveCount(0);
  await button(page, "Undo the change to your wishes").click();
  await expect(row(page)).toBeVisible();
  expect(ai.asked).toEqual([]);
});

test("an AI reads the wish once, after a yes, and its hints stay covered", async ({ page }) => {
  await open(page, true);
  await button(page, "Add to “Never”").click();
  await page.keyboard.type("Spiders, up close");
  await button(page, "Add a wish").click();
  await field(page, "What do you wish for?").fill(WISH);
  await button(page, "Have hints written").click();
  await expect(dialog(page)).toContainText("The Attic gets this wish one time, together with your limits");
  await button(page, "Not now").last().click();
  expect(ai.asked).toEqual([]);

  // Nothing is lost when it does not work.
  ai.answers = [fail, say("Sorry."), say(HINTS.map((hint, at) => `${at + 1}. ${hint}`).join("\n"))];
  await button(page, "Have hints written").click();
  await button(page, "Let it read the wish").click();
  await expect(dialog(page)).toContainText("Your wish is still there.");
  await button(page, "Try again").click();
  await expect(dialog(page)).toContainText("The AI sent back nothing to use.");
  await button(page, "Try again").click();
  await expect(dialog(page)).toBeHidden();
  await expect(row(page)).toContainText("Now. 3 hints, covered");
  await expect(page.getByText(HINTS[0]!)).toHaveCount(0);
  const sent = JSON.stringify(ai.asked.at(-1)!.messages);
  expect(sent).toContain(WISH);
  expect(sent).toContain("Spiders, up close");
  expect(sent).not.toContain("New person");

  await button(page, "Look at them").click();
  await expect(field(page, "Hint 1")).toHaveValue(HINTS[0]!);
});

test("somebody new stays between their two pages, and goes when nothing was written on either", async ({ page }) => {
  await open(page);
  await page.getByRole("link", { name: "New person" }).click();
  await page.getByRole("link", { name: "Open the page" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Likes and limits" })).toBeVisible();
  const people = page.getByRole("list", { name: "You play" });
  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "You play", exact: true }).check();
  await expect(button(page, "Somebody new")).toBeVisible();
  await expect(people.getByRole("button", { name: "New person" })).toHaveCount(0);

  await button(page, "Somebody new").click();
  await page.getByRole("link", { name: "Open the page" }).click();
  await button(page, "Add to “Never”").click();
  await page.keyboard.type("Spiders, up close");
  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "You play", exact: true }).check();
  await expect(people.getByRole("button", { name: "New person" })).toBeVisible();
});

for (const [size, viewport] of Object.entries(sizes)) {
  test(`the page is accessible on a ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await open(page);
    await expectAccessible(page);
    await button(page, "Add to “Never”").click();
    await button(page, "Add a wish").click();
    await field(page, "What do you wish for?").fill(WISH);
    await button(page, "Write them myself").click();
    await expectAccessible(page);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(wide).toBeLessThanOrEqual(0);
  });
}

test("before a persona is deleted it says what becomes of their limits and wishes", async ({ page }) => {
  await join(page, someone(), "e2e-story-data");
  await button(page, "Fill the collection").click();
  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "You play", exact: true }).check();
  const persona = page.getByRole("list", { name: "You play" }).getByRole("button").first();
  const asked = page.getByRole("dialog");
  await persona.click();
  await button(page, "Delete").click();
  await expect(asked).toContainText("One story uses it, and keeps a copy of its own. This cannot");
  await button(page, "Back").click();
  await page.getByRole("link", { name: "Change" }).click();
  await page.getByRole("link", { name: "Open the page" }).click();
  await button(page, "Add to “Never”").click();
  await page.keyboard.type("Spiders, up close");
  await button(page, "Add a wish").click();
  await field(page, "What do you wish for?").fill(WISH);
  await button(page, "Write them myself").click();
  await field(page, "Hint 1").fill(HINTS[0]!);
  await expect(row(page)).toContainText("1 hint");
  await saved(page);

  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "You play", exact: true }).check();
  await persona.click();
  await button(page, "Delete").click();
  await expect(asked).toContainText(
    "keeps a copy of its own. Its limits stay in that story, and its secret wishes are deleted.",
  );
});
