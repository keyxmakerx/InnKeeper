import { expect, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

// The server of the story tests.
test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const dialog = (page: Page) => page.getByRole("dialog");
const kindName = (page: Page) => page.getByRole("textbox", { name: "What you call one of them" });

async function write(page: Page) {
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write a story").click();
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
}

async function picture(page: Page, name: string) {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.png` });
}

test("a kind of one's own is made in a story, used, changed and deleted", async ({ page }) => {
  await write(page);
  await button(page, "Something else").click();
  await expectAccessible(page);
  await button(page, "Make your own kind").click();
  await expect(kindName(page)).toBeFocused();
  await button(page, "Save").click();
  await expect(dialog(page)).toContainText("It needs a name.");
  await expect(kindName(page)).toBeFocused();
  await kindName(page).fill("Spell");
  await button(page, "Save").click();
  await expect(dialog(page)).toContainText("Please answer this one.");
  await page.getByRole("radio", { name: "No", exact: true }).check();
  await page.getByRole("radio", { name: "moon" }).check();
  await page.getByRole("radio", { name: "Dusk" }).check();
  await dialog(page).getByRole("button", { name: "Add a section" }).click();
  await expect(page.getByRole("textbox", { name: "Name of section 2" })).toBeFocused();
  await page.keyboard.type("Cost");
  await page.getByRole("combobox", { name: "Who reads section 2" }).selectOption("Only the narrator");
  await expectAccessible(page);
  await picture(page, "kind-computer");
  await button(page, "Save").click();

  // The first one of it is there at once.
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await expect(name).toHaveValue("New Spell");
  await name.fill("Lantern Charm");
  await expect(page.getByRole("group", { name: "Cost", exact: true })).toContainText("Only the narrator");
  const kind = page.getByRole("combobox", { name: "Kind" });
  await expect(kind.locator("option:checked")).toHaveText("Spell");
  await kind.selectOption("Thing");
  await button(page, "Undo the change to the kind").click();
  await expect(kind.locator("option:checked")).toHaveText("Spell");
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "Kinds" }).check();
  await page.getByRole("list", { name: "Your kinds" }).getByRole("button", { name: /Spell/ }).click();
  await kindName(page).fill("Charm");
  await button(page, "Save").click();
  const row = page.getByRole("list", { name: "Your kinds" }).getByRole("button", { name: /Charm/ });
  await expect(row).toBeFocused();
  await expect(row).toContainText("Starts with Description, Cost");
  await row.click();
  await button(page, "Delete").click();
  await expect(dialog(page)).toContainText("One thing is of this kind. It stays as it is");
  await button(page, "Delete it").click();
  await expect(page.getByText("No kinds of your own yet.")).toBeVisible();
  await page.getByRole("radio", { name: "Lore" }).check();
  await page.getByRole("radio", { name: /^In your stories/ }).check();
  await expect(page.getByRole("button", { name: /Lantern Charm/ }).first()).toContainText("Other");
});

test("one that speaks joins the people of the story", async ({ page }) => {
  await write(page);
  await button(page, "Something else").click();
  await button(page, "Make your own kind").click();
  await kindName(page).fill("Robot");
  await page.getByRole("radio", { name: "They speak" }).check();
  await page.getByRole("radio", { name: "Yes", exact: true }).check();
  await button(page, "Save").click();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("New Robot");
  await expect(page.locator('[data-part="people"]').getByText("Lines that show how they talk")).toBeVisible();
  await button(page, "Something else").click();
  await page.getByRole("list", { name: "Your own kinds" }).getByRole("button", { name: "Robot" }).click();
  await expect(page.locator('[data-part="people"] button[data-row]').filter({ hasText: "New Robot" })).toHaveCount(1);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the form fits a phone: ${colorScheme}`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: sizes.phone,
      colorScheme,
      reducedMotion: "reduce",
      deviceScaleFactor: process.env.PICTURES ? 2 : 1,
    });
    const page = await context.newPage();
    await write(page);
    await button(page, "Something else").click();
    await picture(page, `chooser-phone-${colorScheme}`);
    await button(page, "Make your own kind").click();
    await kindName(page).fill("Spell");
    await expectAccessible(page);
    await picture(page, `kind-phone-${colorScheme}`);
    await dialog(page).getByRole("button", { name: "Add a section" }).scrollIntoViewIfNeeded();
    await picture(page, `kind-end-phone-${colorScheme}`);
    const wide = await page.evaluate(() => {
      const it = document.querySelector("dialog[open] .body")!;
      return it.scrollWidth - it.clientWidth;
    });
    expect(wide).toBeLessThanOrEqual(0);
    await context.close();
  });
}
