import { type Browser, expect, type Page, test } from "@playwright/test";
import { button, heading, inside, join, leave, password, PASSWORD, signIn } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ contextOptions: { reducedMotion: "reduce" } });

const link = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("link", { name });

test("each screen has an address that the server never sees", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  const { email } = await join(page);
  await expect(heading(page, "Your stories")).toBeVisible();
  await expect(page.getByText("This is a first try")).toBeVisible();

  await link(page, "Settings").click();
  await expect(heading(page, "Settings")).toBeVisible();
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page).toHaveTitle("Settings · InnKeeper");
  await expect(page.getByText(email)).toBeVisible();
  await expect(link(page, "Settings")).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(heading(page, "Your stories")).toBeVisible();

  await page.goto("/#/story/aaaaaaaa-0000-4000-8000-000000000001/write/more");
  await expect(heading(page, "Nothing here")).toBeVisible();
  await page.reload();
  await expect(heading(page, "Nothing here")).toBeVisible();
  await page.getByRole("link", { name: "Your stories" }).click();
  await expect(heading(page, "Your stories")).toBeVisible();
  expect(asked.filter((url) => url.includes("story"))).toEqual([]);
});

test("unlocking leads back to the same screen, signing out to the start", async ({ page }) => {
  const { email } = await join(page);
  await leave(page, "Lock");
  await password(page).fill(PASSWORD);
  await button(page, "Unlock").click();
  await expect(heading(page, "Settings")).toBeVisible();
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await signIn(page, email);
  await expect(heading(page, "Your stories")).toBeVisible();
});

test("light or dark is kept on the device, also before signing in", async ({ page }) => {
  await join(page);
  await link(page, "Settings").click();
  await page.getByRole("radio", { name: "Dark" }).check();
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  expect(await theme()).toBe("dark");
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.reload();
  await expect(heading(page, "Sign in")).toBeVisible();
  expect(await theme()).toBe("dark");
});

async function lookAt(browser: Browser, size: keyof typeof sizes, colorScheme: "light" | "dark") {
  const context = await browser.newContext({ viewport: sizes[size], colorScheme });
  const page = await context.newPage();
  await join(page);
  for (const [name, title] of [
    ["Stories", "Your stories"],
    ["Settings", "Settings"],
  ] as const) {
    await link(page, name).click();
    await expect(heading(page, title)).toBeVisible();
    await expectAccessible(page);
    if (process.env.PICTURES) {
      await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
    }
  }
  await inside(page);
  await context.close();
}

for (const size of ["computer", "phone"] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`the start page and settings are easy to use: ${size}, ${colorScheme}`, async ({ browser }) =>
      lookAt(browser, size, colorScheme));
  }
}
