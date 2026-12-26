import { expect, test } from "@playwright/test";
import { agree, button, fillDetails, finish, heading, inside, invite, join, settings, someone } from "./account/people";
import { cutOff, expectAccessible, settled, sizes } from "./gallery/checks";

const looks = ["Velvet", "Block", "Ink"] as const;

test("how it looks and reads is chosen on two pages of the settings, and stays on the device", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await join(page);
  await settings(page).click();
  const list = page.getByRole("navigation", { name: "Settings" });
  await list.getByRole("link", { name: "How it looks" }).click();
  await expect(heading(page, "How it looks")).toBeVisible();
  await expect(heading(page, "Settings")).toBeHidden();
  const root = page.locator("html");

  // Each look brings its own way of setting a line, until somebody picks one.
  await page.getByRole("radio", { name: "Block" }).check();
  await expect(page.getByRole("radio", { name: "Cards" })).toBeChecked();
  await page.getByRole("radio", { name: "Bubbles" }).check();
  await page.getByRole("radio", { name: "Ink" }).check();
  await page.getByRole("radio", { name: "Light", exact: true }).check();
  await expect(page.getByRole("radio", { name: "Bubbles" })).toBeChecked();

  await page.getByRole("main").getByRole("link", { name: "Settings", exact: true }).click();
  await list.getByRole("link", { name: "Reading" }).click();
  await expect(heading(page, "Reading")).toBeVisible();
  const sample = page.getByText("Marta sets the lamp down");
  const high = (await sample.boundingBox())!.height;
  await page.getByRole("slider", { name: "Size of the text" }).press("End");
  expect((await sample.boundingBox())!.height).toBeGreaterThan(high);
  await page.getByRole("slider", { name: "How fast replies appear" }).press("Home");
  await page.getByRole("switch", { name: "Movement" }).uncheck();

  await page.reload();
  await expect(heading(page, "Reading")).toBeVisible();
  await expect(root).toHaveAttribute("data-look", "ink");
  await expect(root).toHaveAttribute("data-lines", "bubbles");
  await expect(root).toHaveAttribute("data-theme", "light");
  await expect(root).toHaveAttribute("data-still", "");
  await expect(page.getByRole("slider", { name: "Size of the text" })).toHaveAttribute("aria-valuetext", "150%");
  await expect(page.getByRole("slider", { name: "How fast replies appear" })).toHaveAttribute("aria-valuetext", "Slowly");
  await expect(page.getByRole("switch", { name: "Movement" })).not.toBeChecked();
});

test("on a phone Keeper's button stands in the line of the way back and lies on nothing", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await join(page);
  await page.goto("/#/settings/security");
  const back = page.getByRole("main").getByRole("link", { name: "Settings", exact: true });
  const keeper = button(page, "Ask Keeper");
  await expect(back).toBeVisible();
  const at = async () => ({ back: (await back.boundingBox())!, keeper: (await keeper.boundingBox())! });
  const middle = ({ y, height }: { y: number; height: number }) => y + height / 2;
  const before = await at();
  expect(Math.abs(middle(before.keeper) - middle(before.back))).toBeLessThan(3);
  expect(before.keeper.x).toBeGreaterThan(before.back.x + before.back.width);
  expect(before.keeper.y + before.keeper.height).toBeLessThanOrEqual((await page.getByRole("heading", { level: 1 }).boundingBox())!.y + 4);

  // It goes up with the page.
  await page.getByRole("main").evaluate((main) => (main.scrollTop = 200));
  await expect.poll(async () => (await at()).keeper.y).toBeLessThan(before.keeper.y - 100);
  // With the keyboard it is always in sight.
  await keeper.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(keeper).toBeFocused();
  await expect(keeper).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Keeper" })).toBeVisible();
});

test("on a computer the page stands beside the list", async ({ page }) => {
  await join(page);
  await settings(page).click();
  await expect(heading(page, "Settings")).toBeVisible();
  await expect(heading(page, "How it looks")).toBeVisible();
  const list = page.getByRole("navigation", { name: "Settings" });
  const reading = list.getByRole("link", { name: "Reading" });
  await expect(list.getByRole("link", { name: "How it looks" })).toHaveAttribute("aria-current", "page");
  await reading.click();
  await expect(heading(page, "Reading")).toBeVisible();
  await expect(heading(page, "Settings")).toBeVisible();
  await expect(reading).toHaveAttribute("aria-current", "page");
});

for (const look of looks) {
  for (const [size, viewport] of Object.entries(sizes)) {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`coming in and the settings are readable and whole: ${look}, ${size}, ${colorScheme}`, async ({ browser }) => {
        test.slow();
        const context = await browser.newContext({ viewport, colorScheme, reducedMotion: "reduce" });
        await context.addInitScript((look) => localStorage.setItem("innkeeper-look", look), look.toLowerCase());
        const page = await context.newPage();
        const whole = async (title: string) =>
          test.step(title, async () => {
            await expect(heading(page, title)).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            await settled(page);
            await expectAccessible(page);
            expect(await cutOff(page), "words that are cut off").toEqual([]);
            const wide = await page.evaluate(() => {
              const main = document.querySelector("main")!;
              return Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth);
            });
            expect(wide, "scrolls sideways").toBe(0);
          });
        await page.goto("/");
        await whole("Sign in");
        await button(page, "I forgot my password").click();
        await whole("Forgot your password?");
        await page.goto(invite());
        await whole("Before you come in");
        await agree(page);
        await whole("Make your account");
        await fillDetails(page, someone());
        await whole("Save your recovery code");
        await finish(page);
        await inside(page);
        for (const [at, title] of [["", "Settings"], ["/look", "How it looks"], ["/reading", "Reading"], ["/security", "Security"]]) {
          await page.goto(`/#/settings${at}`);
          await whole(title!);
        }
        await context.close();
      });
    }
  }
}
