import { expect, test, type Page } from "@playwright/test";
import { button, join } from "./account/people";
import { expectAccessible } from "./gallery/checks";

const open = (page: Page) => page.getByRole("dialog").filter({ visible: true });
const characters = (page: Page) => page.getByRole("list", { name: "Characters" });

/** Begins one of the stories that come with the app, as Sam. */
async function begin(page: Page, name: RegExp, sam: "new" | "there") {
  await page.goto("/#/");
  await page.getByRole("button", { name }).click();
  if (sam === "new") {
    await button(page, "Add a persona").click();
    const adding = page.getByRole("dialog", { name: "Add a persona" });
    await adding.getByLabel("Name").fill("Sam");
    await adding.getByRole("button", { name: "Add", exact: true }).click();
  }
  await button(page, "Begin the story").click();
  await expect(page).toHaveURL(/#\/story\//);
}

test("those of a story stand with it, and are templates only if one wants", async ({ page }) => {
  await join(page);
  await begin(page, /Snowed In/, "new");
  await page.goto("/#/collection");
  await expect(page.getByText("No templates.")).toBeVisible();
  await page.getByRole("radio", { name: "In your stories (3)" }).check();
  const group = page.getByRole("list", { name: "Snowed In at the Lantern" });
  await expect(group.getByRole("listitem")).toHaveCount(3);

  await group.getByRole("button", { name: /Marta Quill/ }).click();
  await expect(open(page)).toContainText("In “Snowed In at the Lantern”. Not among your templates.");
  await open(page).getByRole("button", { name: "Keep in Yours" }).click();
  await page.getByRole("radio", { name: "Templates (1)" }).check();
  await expect(characters(page).getByRole("listitem")).toHaveText(/Marta Quill/);

  // Whoever looks for somebody finds them wherever they stand.
  await page.getByLabel("Search characters").fill("osric");
  await expect(characters(page).getByRole("listitem")).toHaveText(/Osric Vane.*In “Snowed In at the Lantern”/);
  await expect(page.getByText("1 of 3 found, 1 of them in your stories")).toBeVisible();
  await page.getByLabel("Search characters").fill("");

  await characters(page).getByRole("button", { name: /Marta Quill/ }).click();
  await open(page).getByRole("button", { name: "Share, save or delete" }).click();
  await open(page).getByRole("button", { name: "Only for its stories" }).click();
  await expect(page.getByText("No templates.")).toBeVisible();
});

test("a story and its scene go with those who are only in them", async ({ page }) => {
  await join(page);
  await begin(page, /Snowed In/, "new");
  await begin(page, /Dead Air/, "there");
  await page.goto("/#/");
  await button(page, "Choose several").click();
  await page.getByRole("checkbox", { name: "Snowed In at the Lantern" }).check();
  await button(page, "Delete 1").click();
  // Its scene has them too.
  await expect(open(page)).toContainText("Nobody goes with it");
  await open(page).getByRole("button", { name: "Delete the story" }).click();
  await expect(page.getByRole("link", { name: /Snowed In/ })).toHaveCount(0);

  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "Scenes" }).check();
  await page.getByRole("button", { name: /Snowed In/ }).click();
  await open(page).getByRole("button", { name: "Delete" }).click();
  await expect(open(page)).toContainText(/Also delete the 3 people and the lorebook only in it/);
  await open(page).getByRole("checkbox", { name: "Osric Vane" }).uncheck();
  await open(page).getByRole("button", { name: "Delete for good" }).click();
  await expect(open(page)).toHaveCount(0);

  await page.getByRole("radio", { name: "Characters" }).check();
  await page.getByRole("radio", { name: "In your stories (5)" }).check();
  const left = page.getByRole("list", { name: "In no story any more" });
  await expect(left.getByRole("listitem")).toHaveText(/Osric Vane/);

  // Several at once, in one window that names them.
  await button(page, "Choose several").click();
  for (const name of ["Osric Vane", "Tolly Reeve"]) await page.getByRole("checkbox", { name }).check();
  await button(page, "Delete 2").click();
  await expect(open(page)).toContainText(/Osric Vane\s*In no story/);
  await expect(open(page)).toContainText(/Tolly Reeve\s*One story and one scene use it/);
  await open(page).getByRole("button", { name: "Delete 2" }).click();
  await expect(open(page)).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "In your stories (3)" })).toBeVisible();
  // The story keeps a copy of its own.
  await page.goto("/#/");
  await page.getByRole("link", { name: /Dead Air/ }).first().click();
  await expect(page.getByText("Tolly Reeve").first()).toBeVisible();
});

test("a young age says at once what it means", async ({ page }) => {
  await join(page);
  await begin(page, /Snowed In/, "new");
  await page.goto(`${page.url()}/write`);
  await page.getByRole("button", { name: /Pim Hallow/ }).first().click();
  const age = page.getByRole("textbox", { name: "Age", exact: true });
  const told = page.getByText("Everybody in the scene is told, and the story counts as SFW.");
  await age.fill("30");
  await age.blur();
  await expect(told).toHaveCount(0);
  await age.fill("12");
  await age.blur();
  await expect(told).toBeVisible();
});

test("many go at once, after a look through the whole list", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 520 });
  await join(page);
  await begin(page, /Snowed In/, "new");
  await begin(page, /Dead Air/, "there");
  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "In your stories (7)" }).check();
  await button(page, "Choose several").click();
  await button(page, "All 3 of Snowed In at the Lantern").click();
  await expect(button(page, "Delete 3")).toBeVisible();
  await button(page, "All 7").click();
  await button(page, "Delete 7").click();

  const remove = open(page).getByRole("button", { name: /^Delete/ });
  await expect(open(page)).toContainText("Scroll to the end first, then you can delete.");
  await expect(remove).toBeDisabled();
  await expectAccessible(page);
  await open(page).getByRole("checkbox", { name: "Osric Vane" }).uncheck();
  await expect(remove).toHaveText("Delete 6");
  await expect(remove).toBeDisabled();
  // With the keyboard alone one gets to the end, and from there to the button.
  const last = open(page).getByText("This cannot be undone.");
  for (let n = 0; n < 12 && !(await last.evaluate((one) => one === document.activeElement)); n++) await page.keyboard.press("Tab");
  await expect(remove).toBeEnabled();
  await expect(last).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(open(page)).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Snowed In at the Lantern" }).getByRole("listitem")).toHaveText(/Osric Vane/);
});
