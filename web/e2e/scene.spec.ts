import { type Browser, expect, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

// The server of the story tests.
test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const dialog = (page: Page) => page.getByRole("dialog");
const list = (page: Page, name: string) => page.getByRole("list", { name, exact: true });
const nameField = (page: Page) => page.getByRole("textbox", { name: "Name", exact: true });
/** The page says so only when the server has every change. */
const saved = (page: Page) => expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

async function lookAt(page: Page) {
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write a story").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  await page.getByRole("link", { name: "Yours" }).click();
  await page.getByRole("radio", { name: "Scenes" }).check();
  await list(page, "Scenes").getByRole("button", { name: /Snowed In/ }).click();
}
async function change(page: Page) {
  await lookAt(page);
  await dialog(page).getByRole("link", { name: "Change" }).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Snowed In at the Lantern");
}

test("a scene shows all of it, is changed, and the next story begins from that", async ({ page }) => {
  await lookAt(page);
  await expect(dialog(page)).toContainText("The Lantern is the last inn below Greywether Pass.");
  await expect(dialog(page)).toContainText("[your name] came in out of the storm an hour ago");
  await expect(dialog(page)).not.toContainText("{{");
  await expect(dialog(page)).toContainText("The wind slams the door behind you");
  await dialog(page).getByRole("link", { name: "Change" }).click();
  await page.getByRole("textbox", { name: "Title" }).fill("Snowed Out");

  await page.getByRole("button", { name: /^The door blows shut/ }).click();
  await page.getByRole("textbox", { name: "How it begins" }).fill("{{user}} knocks on a locked door.");
  await page.getByRole("textbox", { name: "Where it is" }).fill("The Lantern Inn, the porch");
  await page.getByRole("checkbox", { name: "Pim Hallow" }).uncheck();
  await button(page, "Done").click();
  await expect(page.getByText("[your name] knocks on a locked door.")).toBeVisible();

  const people = page.locator('[data-part="people"]');
  await people.getByRole("button", { name: "New character" }).click();
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type("Tobias Fenn");
  await button(page, "Done").click();
  await list(page, "People").getByRole("button", { name: /^Osric Vane/ }).click();
  await expect(page.getByText("Speaks through")).toHaveCount(0);
  await button(page, "Take out of this scene").click();
  await expect(people).not.toContainText("Osric Vane");
  await page.getByRole("combobox", { name: "Who speaks next" }).selectOption({ index: 1 });
  const note = page.getByRole("textbox", { name: "Author's note" });
  await note.fill("Slow, and with dry humour.");
  await expect(page.locator('[data-part="writes"]')).toContainText(/About \d+ tokens with each reply/);
  await saved(page);

  await page.reload();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Snowed Out");
  await expect(people).toContainText("Tobias Fenn");
  await expect(note).toHaveValue("Slow, and with dry humour.");
  await button(page, "Begin a story").click();
  await expect(page.getByRole("heading", { name: "Snowed Out" })).toBeVisible();
  await expect(page.getByText("Tobias Fenn")).toBeVisible();
  await expect(page.getByText("Osric Vane")).toHaveCount(0);
});

test("lore is added to a scene, and what was done is taken back", async ({ page }) => {
  await change(page);
  await button(page, "New place").click();
  await page.keyboard.type("The stable");
  await button(page, "Done").click();
  await expect(list(page, "World").getByRole("button", { name: /^The stable/ })).toBeVisible();
  await button(page, "Take out: Greywether Pass").click();
  await expect(list(page, "World").getByRole("button")).toHaveCount(0);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(list(page, "World").getByRole("button", { name: /^The stable/ })).toBeVisible();
  await saved(page);
  await page.getByRole("main").getByRole("link", { name: "Yours", exact: true }).click();
  await page.getByRole("radio", { name: "Lore" }).check();
  // It was made for the scene, and stands with it. The story of this page has the same name and
  // lorebook but no link to the scene, so it stands below by itself, with the same entries.
  await page.getByRole("radio", { name: /^In your stories/ }).check();
  await expect(list(page, "Snowed In at the Lantern").first().getByRole("button", { name: /^The stable/ })).toBeVisible();
});

test("a scene that is gone says so", async ({ page }) => {
  await change(page);
  const address = page.url();
  await page.getByRole("main").getByRole("link", { name: "Yours", exact: true }).click();
  await page.getByRole("radio", { name: "Scenes" }).check();
  await list(page, "Scenes").getByRole("button").first().click();
  await button(page, "Delete").click();
  await button(page, "Delete for good").click();
  await expect(dialog(page)).toHaveCount(0);
  await page.goto(address);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/gone|not here|Nothing/i);
});

async function look(browser: Browser, size: keyof typeof sizes, colorScheme: "light" | "dark") {
  const context = await browser.newContext({
    viewport: sizes[size],
    colorScheme,
    reducedMotion: "reduce",
    deviceScaleFactor: process.env.PICTURES ? 2 : 1,
  });
  const page = await context.newPage();
  const seen = async (name: string, fullPage = false) => {
    await expectAccessible(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    if (process.env.PICTURES) {
      await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png`, fullPage });
    }
  };
  await lookAt(page);
  await seen("scene-look");
  await dialog(page).getByRole("link", { name: "Change" }).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  await seen("scene-top");
  await page.getByRole("button", { name: /^The door blows shut/ }).click();
  await page.getByRole("textbox", { name: "Where it is" }).scrollIntoViewIfNeeded();
  await seen("scene-way");
  await button(page, "Done").click();
  await page.locator('[data-part="people"]').scrollIntoViewIfNeeded();
  await list(page, "People").getByRole("button", { name: /^Marta Quill/ }).click();
  await seen("scene-person");
  await button(page, "Done").click();
  for (const part of ["world", "narrator", "tags"]) {
    await page.locator(`[data-part="${part}"]`).evaluate((one) => one.scrollIntoView());
    await seen(`scene-${part}`);
  }
  await context.close();
}

for (const size of ["computer", "phone"] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test(`the page of a scene is easy to use: ${size}, ${scheme}`, async ({ browser }) => {
      await look(browser, size, scheme);
    });
  }
}
