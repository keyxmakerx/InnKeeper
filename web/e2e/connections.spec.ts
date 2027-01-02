import { expect, type Locator, type Page, test } from "@playwright/test";
import { join, someone } from "./account/people";
import { cutOff, expectAccessible, sizes } from "./gallery/checks";

// The server of the story tests.
test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const button = (within: Page | Locator, name: string) => within.getByRole("button", { name, exact: true });
const row = (page: Page, name: string) => page.locator("button[data-row]").filter({ hasText: name }).first();
const ties = (page: Page) => page.getByRole("region", { name: "Connections" });
const box = (page: Page, name: string) => ties(page).getByRole("textbox", { name, exact: true });
const LONG = "a guest who asks far too much about the old mill at night";
const saved = (page: Page) => expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

/** The page of Marta, in a story that is ready to play as Robin. */
async function marta(page: Page) {
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write a story").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Snowed In at the Lantern");
  await row(page, "Marta Quill").click();
  await expect(ties(page)).toBeVisible();
}

test("a sister, a home and whoever is played are written, and both sides show it", async ({ page }) => {
  await marta(page);
  const mine = ties(page);
  await button(mine, "Person").click();
  await button(mine, "Pim Hallow").click();
  await button(mine, "sister").click();
  // What is sure for the other side is there at once, and can be put better.
  await expect(box(page, "What Marta Quill is to Pim Hallow")).toHaveValue("sibling");
  await box(page, "What Marta Quill is to Pim Hallow").fill("older sister");
  // The box keeps the cursor while one types.
  await box(page, "In one line").pressSequentially("Marta raised Pim.");
  await expect(box(page, "In one line")).toHaveValue("Marta raised Pim.");
  await button(mine, "Done").click();

  // The inn was only linked to her, and gets its word.
  await mine.getByRole("button", { name: /The Lantern Inn/ }).click();
  await button(mine, "lives here").click();
  await expect(box(page, "What it is to Marta Quill")).toHaveValue("lives here");
  await button(mine, "Done").click();

  await button(mine, "Person").click();
  await button(mine, "Robin (you)").click();
  await box(page, "What Robin is to Marta Quill").fill("a guest");
  await mine.getByRole("combobox", { name: "Who may know", exact: true }).selectOption({ label: "Only the narrator" });
  await expectAccessible(page);
  await button(mine, "Done").click();
  await saved(page);

  await page.reload();
  await row(page, "Pim Hallow").click();
  await expect(ties(page).getByRole("button", { name: /Marta Quill older sister/ })).toBeVisible();
  await row(page, "Marta Quill").click();
  // What only the narrator knows is covered again.
  await expect(ties(page)).toContainText("A secret");
  await expect(ties(page)).not.toContainText("a guest");
  await button(ties(page), "Look").click();
  await expect(ties(page).getByRole("button", { name: /Robin You a guest/ })).toBeVisible();

  // Taken off, it is gone on both pages, and one press brings it back.
  await ties(page).getByRole("button", { name: /Pim Hallow/ }).click();
  await button(ties(page), "Take off both pages").click();
  await expect(ties(page)).not.toContainText("Pim Hallow");
  await ties(page).getByRole("button", { name: /^Undo/ }).click();
  await expect(ties(page)).toContainText("Pim Hallow");
});

test("the mind map shows them on both sizes, with the keyboard too, and leads to the pages", async ({ page }) => {
  await marta(page);
  await button(ties(page), "Person").click();
  await button(ties(page), "Osric Vane").click();
  await box(page, "What Osric Vane is to Marta Quill").fill("old friend");
  await box(page, "In one line").fill("Osric owes Marta a boat.");
  await button(ties(page), "Done").click();
  await button(ties(page), "Person").click();
  await button(ties(page), "Robin (you)").click();
  await box(page, "What Robin is to Marta Quill").fill(LONG);
  await saved(page);
  await ties(page).getByRole("link", { name: "Mind map" }).click();
  const card = page.locator(".card");
  await expect(card.getByRole("heading")).toHaveText("Marta Quill");
  for (const size of [sizes.computer, sizes.phone]) {
    await page.setViewportSize(size);
    const osric = page.getByRole("button", { name: "Osric Vane old friend" });
    await osric.press("Enter");
    await expect(card).toContainText("Osric owes Marta a boat.");
    await expectAccessible(page);
    expect(await cutOff(page)).toEqual([]);
    await osric.press("Enter");
    // Pressed once more, he stands in the middle.
    await expect(page.getByRole("radio", { name: "Osric Vane" })).toBeChecked();
    await page.getByRole("button", { name: /^Marta Quill/ }).click();
    await page.getByRole("button", { name: "Marta Quill in the middle" }).click();
  }
  // A word too long for the map stands whole in the card.
  await page.getByRole("button", { name: /^Robin/ }).click();
  await expect(card).toContainText(LONG);
  await page.getByRole("radio", { name: "Everybody" }).check();
  await expect(card.getByRole("heading")).toHaveText("Everybody in “Snowed In at the Lantern”");
  await page.getByRole("radio", { name: "List" }).check();
  await expect(page.getByRole("listitem").filter({ hasText: "Osric Vane, old friend. Osric owes Marta a boat." })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("radio", { name: "Marta Quill" }).check();
  await page.getByRole("link", { name: "Open page" }).click();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Marta Quill");
});

test("while playing, one press says who they are to each other", async ({ page }) => {
  await marta(page);
  await button(ties(page), "Person").click();
  await button(ties(page), "Pim Hallow").click();
  await button(ties(page), "sister").click();
  await ties(page).getByRole("combobox", { name: "Who may know", exact: true }).selectOption({ label: "Only this character and the narrator" });
  await button(ties(page), "Done").click();
  await button(ties(page), "Person").click();
  await ties(page).getByRole("searchbox").fill("Hild");
  await button(ties(page), "“Hild”, without a page").click();
  await box(page, "What Hild is to Marta Quill").fill("aunt");
  await saved(page);
  await page.evaluate(() => (location.hash = location.hash.replace(/\/write.*/, "")));
  await button(page, "Who they are to each other").click();
  const dialog = page.getByRole("dialog", { name: "Who they are to each other" });
  await expect(dialog).toContainText("Here now");
  await expect(dialog.getByRole("listitem").filter({ hasText: "Pim Hallow, sister" })).toContainText("Only this character and the narrator");
  await dialog.getByRole("button", { name: /^Not here/ }).click();
  await expect(dialog).toContainText("Hild, aunt");
  await expectAccessible(page);
  await dialog.getByRole("link", { name: "See the mind map" }).click();
  await expect(page.getByRole("button", { name: "Pim Hallow sister" })).toBeVisible();
  await page.getByRole("link", { name: "The story" }).click();
  await expect(button(page, "Who they are to each other")).toBeVisible();
});

test("whoever does not come along is named in a copy only if the person says so", async ({ page }) => {
  await marta(page);
  await button(ties(page), "Person").click();
  await ties(page).getByRole("searchbox").fill("Hild");
  await button(ties(page), "“Hild”, without a page").click();
  await box(page, "What Hild is to Marta Quill").fill("aunt");
  await box(page, "In one line").fill("Hild writes twice a year.");
  await saved(page);
  await button(page, "Share privately").click();
  await page.getByText("1 connection leads to somebody who doesn’t come along").click();
  const tick = page.getByRole("checkbox", { name: "Marta Quill: Hild, aunt" });
  await expect(tick).not.toBeChecked();
  await tick.check();
  await expectAccessible(page);
});
