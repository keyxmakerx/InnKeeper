import { expect, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

// The server of the story tests.
test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const mark = (page: Page, name: string) => page.locator("[data-mark]").filter({ hasText: name });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const saved = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true }))))
    .toBe(true);

/** The page of the inn as a scene. */
async function openScene(page: Page) {
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write a story").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  await page.getByRole("link", { name: "Yours" }).click();
  await page.getByRole("radio", { name: "Scenes" }).check();
  await page.getByRole("list", { name: "Scenes", exact: true }).getByRole("button", { name: /Snowed In/ }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Change" }).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Snowed In at the Lantern");
}
const toMap = (page: Page) => page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();

test("a scene gets a map, and a story that begins from it has a copy", async ({ page }) => {
  test.slow();
  await openScene(page);
  const scene = page.url();
  await toMap(page);
  await expect(heading(page, "Map")).toBeVisible();
  await expect(mark(page, "The Lantern Inn")).toBeVisible();
  // Nobody is on it, and nobody walks there.
  await expect(button(page, "Who is where")).toHaveCount(0);
  await mark(page, "The Lantern Inn").click();
  await expect(button(page, "Go there")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await button(page, "Add").click();
  await button(page, "Place").click();
  await page.getByRole("group", { name: "New place", exact: true }).getByRole("button", { name: "Name" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Old Mill");
  await page.keyboard.press("Enter");
  await expect(mark(page, "Old Mill")).toBeVisible();
  await button(page, "Done").click();
  await saved(page);
  await page.reload();
  await expect(mark(page, "Old Mill")).toBeVisible();

  await button(page, "Settings of the map").click();
  const settings = page.getByRole("dialog");
  await expect(settings).toContainText("If you share or publish the scene, the map stays with you.");
  await expect(settings).not.toContainText("Show everyone");
  await expect(settings).not.toContainText("Beyond this story");
  await page.keyboard.press("Escape");
  await page.getByRole("main").getByRole("link", { name: "Snowed In at the Lantern" }).click();
  await expect(page).toHaveURL(scene);

  await button(page, "Begin a story").click();
  await button(page, "Begin the story").click();
  await expect(page).toHaveURL(/#\/story\/[\da-f-]+$/);
  await page.goto(`${page.url()}/map`);
  await expect(mark(page, "Old Mill")).toBeVisible();
  await expect(button(page, "Who is where")).toBeVisible();
  // What the story does to it stays in the story.
  await button(page, "Draw").click();
  await mark(page, "Old Mill").click();
  await page.getByRole("group", { name: "Old Mill", exact: true }).getByRole("button", { name: "Take off" }).click();
  await expect(mark(page, "Old Mill")).toHaveCount(0);
  await button(page, "Done").click();
  await saved(page);
  await page.goto(scene);
  await toMap(page);
  await expect(mark(page, "Old Mill")).toBeVisible();
});

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`the map of a scene is easy to use: ${size}, ${colorScheme}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, colorScheme, reducedMotion: "reduce" });
      const page = await context.newPage();
      await openScene(page);
      const shot = async (name: string) => {
        const to = process.env.SCENE_MAP_SHOTS;
        if (to) await page.screenshot({ path: `${to}/${name}-${size}-${colorScheme}.png` });
      };
      await page.locator('[data-part="world"]').scrollIntoViewIfNeeded();
      await shot("1-scene");
      await toMap(page);
      await expect(mark(page, "The Lantern Inn")).toBeVisible();
      await expectAccessible(page);
      await shot("2-map");
      await button(page, "Settings of the map").click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectAccessible(page);
      await shot("3-settings");
      await context.close();
    });
  }
}
