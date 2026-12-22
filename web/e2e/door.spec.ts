import { expect, type Page, test } from "@playwright/test";
import { expectAccessible, open, settled, sizes } from "./gallery/checks";

test.use({
  baseURL: "http://localhost:8091",
  contextOptions: { reducedMotion: "no-preference" },
  // Draws without a graphics card, which test machines don't have.
  launchOptions: {
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

const pause = (page: Page) => page.getByRole("button", { name: "Pause the scenes" });
const door = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** Whether the picture changes within half a second. */
async function moves(page: Page) {
  const shot = () => page.locator("canvas").screenshot({ animations: "allow" });
  await settled(page); // the buttons on it
  const before = await shot();
  await page.waitForTimeout(500);
  return !before.equals(await shot());
}

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`the way in is readable, labelled and fits, ${size}, ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      const problems = await open(page, "/#door");
      await expect(page.locator("canvas")).toBeVisible();
      await expectAccessible(page);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(over).toBeLessThanOrEqual(0);
      expect(problems).toEqual([]);
    });
  }
}

test("the scenes move, stand still when paused, and one can be picked", async ({ page }) => {
  await open(page, "/#door");
  await expect(pause(page)).toBeVisible();
  expect(await moves(page)).toBe(true);
  await door(page, "Under the mountain").click();
  await expect(door(page, "Under the mountain")).toHaveAttribute("aria-pressed", "true");
  await pause(page).click();
  await expect(page.getByRole("button", { name: "Play the scenes" })).toBeVisible();
  expect(await moves(page)).toBe(false);
});

test("the scenes take turns, also where drawing is slow", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 500 });
  await page.addInitScript(() => {
    window.requestAnimationFrame = (draw) => window.setTimeout(() => draw(performance.now()), 800);
    window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  });
  await open(page, "/#door");
  await expect(door(page, "The inn in the snow")).toHaveAttribute("aria-pressed", "true");
  await expect(door(page, "By the fire")).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
});

test("nothing moves by itself for people who asked for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/#door");
  await expect(page.getByRole("button", { name: "Play the scenes" })).toBeVisible();
  expect(await moves(page)).toBe(false);
});

test("without WebGL there are still pictures to pick from", async ({ page }) => {
  await page.addInitScript(() => (HTMLCanvasElement.prototype.getContext = () => null));
  const problems = await open(page, "/#door");
  await door(page, "Snow on the balcony").click();
  await expect(door(page, "Snow on the balcony")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("canvas")).toBeHidden();
  await expect(pause(page)).toHaveCount(0);
  expect(problems).toEqual([]);
});
