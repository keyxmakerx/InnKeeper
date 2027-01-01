import { expect, test, type Page } from "@playwright/test";
import { button, join, signIn } from "./account/people";
import { expectAccessible } from "./gallery/checks";

const open = (page: Page) => page.getByRole("dialog").filter({ visible: true });
const shot = async (page: Page, name: string) => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.png`, fullPage: true });
};

/** Begins one of the stories that come with the app, as Sam. */
async function begin(page: Page, name: RegExp) {
  await page.goto("/#/");
  await page.getByRole("button", { name }).click();
  await button(page, "Add a persona").click();
  const adding = page.getByRole("dialog", { name: "Add a persona" });
  await adding.getByLabel("Name").fill("Sam");
  await adding.getByRole("button", { name: "Add", exact: true }).click();
  await button(page, "Begin the story").click();
  await expect(page).toHaveURL(/#\/story\//);
}

const NAME = "Snowed In at the Lantern";

for (const [size, viewport] of Object.entries({ phone: { width: 390, height: 800 }, computer: { width: 1280, height: 800 } })) {
  test(`what is deleted waits in the trash can, and comes back alone or together: ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await join(page);
    await begin(page, /Snowed In/);

    // One of the people. The scene stays, without them.
    await page.goto("/#/collection");
    await page.getByRole("radio", { name: "In your stories (3)" }).check();
    await page.getByRole("button", { name: /Osric Vane/ }).click();
    await button(page, "Share, save or delete").click();
    await button(page, "Delete").click();
    await expect(open(page)).toContainText("It goes into the trash can. For 30 days you can bring it back from there.");
    await shot(page, `window-${size}`);
    await button(page, "Delete it").click();
    await expect(open(page)).toHaveCount(0);

    // The scene with its story, and whoever is left in it.
    await page.getByRole("radio", { name: "Scenes" }).check();
    await page.getByRole("button", { name: new RegExp(NAME) }).click();
    await open(page).getByRole("button", { name: "Delete" }).click();
    await open(page).getByRole("checkbox", { name: NAME }).check();
    await open(page).getByText(/They go into the trash can/).scrollIntoViewIfNeeded();
    await shot(page, `window-many-${size}`);
    await open(page).getByRole("button", { name: /^Delete \d/ }).click();
    await expect(open(page)).toHaveCount(0);
    await expect(page.getByText("No scenes yet.")).toBeVisible();
    await page.goto("/#/");
    await expect(page.getByRole("link", { name: new RegExp(NAME) })).toHaveCount(0);

    await page.goto("/#/collection");
    await page.getByRole("link", { name: "Trash can" }).click();
    const group = page.getByRole("group", { name: NAME }).filter({ hasText: "Marta Quill" });
    await expect(group).toContainText("Deleted today, 30 days left");
    await expect(group).toContainText("Marta Quill");
    const alone = page.getByRole("group", { name: NAME }).filter({ hasText: "Osric Vane" });
    await expect(alone).toContainText("You deleted this scene later");
    for (const look of ["velvet", "block", "ink"]) {
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await page.evaluate((name) => (document.documentElement.dataset.look = name), look);
        await expectAccessible(page);
        await shot(page, `page-${size}-${look}-${theme}`);
      }
    }

    await group.getByRole("button", { name: "Bring back Pim Hallow" }).click();
    await expect(page.getByText("Pim Hallow is back in Yours.")).toBeVisible();
    await expect(group).not.toContainText("Pim Hallow");
    await group.getByRole("button", { name: /^Bring back all/ }).click();
    await expect(page.getByText(`“${NAME}” is back, with everything that belongs to it.`)).toBeVisible();
    await expect(group).toHaveCount(0);

    await alone.getByRole("button", { name: "Delete for good" }).click();
    await expect(open(page)).toContainText("Osric Vane");
    await open(page).getByRole("button", { name: "Delete for good" }).click();
    await expect(page.getByText("Nothing is in here.")).toBeVisible();
    await shot(page, `empty-${size}`);

    await page.goto("/#/");
    await page.getByRole("link", { name: new RegExp(NAME) }).first().click();
    await expect(page.getByRole("article").first()).toBeVisible();
    await page.goto("/#/collection");
    await page.getByRole("radio", { name: "In your stories (2)" }).check();
    await expect(page.getByRole("button", { name: /Pim Hallow/ })).toBeVisible();
  });
}

test("the open page of the trash can says what another device goes on changing", async ({ page, browser }) => {
  test.slow();
  const { email } = await join(page);
  await begin(page, /Snowed In/);
  const other = await (await browser.newContext()).newPage();
  await signIn(other, email);
  await other.getByRole("link", { name: "Yours" }).click();
  await other.getByRole("radio", { name: "In your stories (3)" }).check();
  await other.getByRole("button", { name: /Osric Vane/ }).click();
  await other.getByRole("dialog").getByRole("link", { name: "Change" }).click();
  await expect(other.getByRole("textbox", { name: "In one line" })).toBeVisible();
  // It does not hear of the deletion before it has changed something.
  await other.context().setOffline(true);

  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "In your stories (3)" }).check();
  await page.getByRole("button", { name: /Osric Vane/ }).click();
  await button(page, "Share, save or delete").click();
  await button(page, "Delete").click();
  await button(page, "Delete it").click();
  await expect(open(page)).toHaveCount(0);
  await page.getByRole("link", { name: "Trash can" }).click();
  const group = page.getByRole("group", { name: NAME });
  await expect(group).toContainText("Osric Vane");

  await other.getByRole("textbox", { name: "In one line" }).fill("Carries a map of the pass.");
  await other.keyboard.press("Tab");
  await other.context().setOffline(false);
  // The page is never left, and looks for news by itself.
  await expect(group).toContainText("Changed on another device after you deleted it", { timeout: 60_000 });
  await expect(group).toContainText("Carries a map of the pass.");
  await other.context().close();
});
