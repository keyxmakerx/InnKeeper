import { expect, type Page, test } from "@playwright/test";
import {
  button,
  heading,
  join,
  openDatabase,
  openSecurity,
  PASSWORD,
  press,
  signIn,
} from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ actionTimeout: 10_000, contextOptions: { reducedMotion: "reduce" } });

const ROW = "Delete my account";
const now = (page: Page) => page.getByLabel("Your password now", { exact: true });

async function toTheEnd(page: Page) {
  await button(page, ROW).last().click();
  await now(page).fill(PASSWORD);
  await expect(button(page, "Delete it for good")).toBeDisabled();
  await page.getByLabel("Type delete my account").fill("Delete my account");
}

const stored = (page: Page) =>
  page.evaluate(async () =>
    (await indexedDB.databases()).filter(({ name }) => name?.startsWith("innkeeper-records")).length,
  );

test("an account goes for good, here and in every tab", async ({ context, page }) => {
  const { email } = await join(page);
  await openSecurity(page);
  const tab = await context.newPage();
  await tab.goto("/");
  await expect(heading(tab, "Your stories").or(tab.getByRole("navigation", { name: "Main" })).first()).toBeVisible();
  await press(page, ROW);
  for (const viewport of Object.values(sizes)) {
    await page.setViewportSize(viewport);
    await expectAccessible(page);
  }
  // The way to a copy first.
  await button(page, "Save everything to a file first").click();
  await expect(button(page, "Save a copy")).toBeVisible();
  await press(page, ROW);
  await toTheEnd(page);
  await now(page).fill("not my password at all");
  await button(page, "Delete it for good").click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await now(page).fill(PASSWORD);
  await button(page, "Delete it for good").click();

  await expect(page.getByText("Your account is deleted")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await expect(heading(tab, "Sign in")).toBeVisible();
  await expect.poll(() => stored(page)).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem("innkeeper-vaults"))).toBe("{}");
  await signIn(page, email);
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(heading(page, "Sign in")).toBeVisible();
});

test("a lost answer counts, and after an emailed reset it has to wait", async ({ page }) => {
  const { email } = await join(page);
  await openSecurity(page);
  const reset = (at: number | null) => {
    const database = openDatabase();
    database.prepare("UPDATE users SET reset_at = ? WHERE email = ?").run(at, email);
    database.close();
  };
  reset(Math.floor(Date.now() / 1000) - 60);
  await press(page, ROW);
  await toTheEnd(page);
  await button(page, "Delete it for good").click();
  await expect(page.getByText("reset by email less than 30 days ago")).toBeVisible();

  reset(null);
  await page.route("**/api/auth/account/delete", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await now(page).fill(PASSWORD);
  await button(page, "Delete it for good").click();
  await expect(page.getByText("Your account is deleted")).toBeVisible();
});
