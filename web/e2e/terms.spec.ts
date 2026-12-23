import { expect, type Page, test } from "@playwright/test";
import {
  agree,
  button,
  fillDetails,
  finish,
  heading,
  inside,
  invite,
  join,
  openDatabase,
  PASSWORD,
  settings,
  signIn,
  someone,
} from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

const adult = (page: Page) => page.getByLabel("I am 18 or older, and of age where I live");
const read = (page: Page) => page.getByLabel("I have read the terms and agree");
const asked = (page: Page) => expect(heading(page, "Before you go on")).toBeVisible();

/** As if the account were from before there were terms. */
function neverAsked(email: string) {
  const database = openDatabase();
  database
    .prepare("DELETE FROM agreements WHERE user_id = (SELECT id FROM users WHERE email = ?)")
    .run(email);
  database.close();
}

const agreements = (email: string) => {
  const database = openDatabase();
  const rows = database
    .prepare(
      "SELECT version, agreed_at FROM agreements JOIN users ON users.id = user_id WHERE email = ?",
    )
    .all(email);
  database.close();
  return rows;
};

test("nobody joins without both boxes", async ({ page }) => {
  await page.goto(invite());
  await expect(heading(page, "Before you come in")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Adults only" })).toBeVisible();
  const next = button(page, "Next: your account");
  await expect(adult(page)).not.toBeChecked();
  await expect(read(page)).not.toBeChecked();
  await next.click();
  await expect(adult(page)).toBeFocused();
  await adult(page).check();
  await next.click();
  await expect(read(page)).toBeFocused();
  await read(page).check();
  await next.click();
  await expect(heading(page, "Make your account")).toBeFocused();
  const email = someone();
  await fillDetails(page, email);
  await finish(page);
  await inside(page);
  expect(agreements(email)).toHaveLength(1);
  // It was asked once.
  await page.reload();
  await inside(page);
});

test("an account from before is asked once, before anything else opens", async ({ page }) => {
  const { email } = await join(page);
  neverAsked(email);
  await page.reload();
  await asked(page);
  // Only from here on: the page before the reload may still have been asking.
  const refused: string[] = [];
  page.on("response", (response) => {
    if (response.status() === 403) refused.push(response.url());
  });
  await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
  for (const viewport of Object.values(sizes)) {
    await page.setViewportSize(viewport);
    await expectAccessible(page);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(wide).toBeLessThanOrEqual(0);
  }
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await signIn(page, email);
  await asked(page);
  await agree(page, "Agree and go on");
  await inside(page);
  expect(agreements(email)).toHaveLength(1);
  await page.reload();
  await inside(page);
  // The app asked the server for nothing that it could not have yet.
  expect(refused).toEqual([]);
});

test("whoever does not agree can delete their account", async ({ page }) => {
  const { email } = await join(page);
  neverAsked(email);
  await page.reload();
  await asked(page);
  await button(page, "Delete my account").click();
  await expect(button(page, "Save everything to a file first")).toBeHidden();
  await button(page, "Delete my account").click();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Type delete my account").fill("delete my account");
  await button(page, "Delete it for good").click();
  await expect(page.getByText("Your account is deleted")).toBeVisible();
  const left = await page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name));
  expect(left.filter((name) => name?.startsWith("innkeeper-records"))).toEqual([]);
});

test("the terms can be read before joining and in the settings", async ({ page }) => {
  const terms = page.getByRole("dialog", { name: "Terms" });
  await page.goto("/");
  await button(page, "Terms").click();
  await expect(terms.getByRole("heading", { name: "Never with minors" })).toBeVisible();
  await expectAccessible(page);
  await terms.getByRole("button", { name: "Close" }).click();
  await join(page);
  await settings(page).click();
  await button(page, "Terms").click();
  await expect(terms).toBeVisible();
});
