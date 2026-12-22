import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, type Page } from "@playwright/test";

export const PASSWORD = "seven lanterns under the willow bridge";

/** Admins make these. Until they have a page for it, the test asks the database. */
export function invite(data = "e2e-data"): string {
  const token = randomBytes(32);
  const file = resolve(import.meta.dirname, "../../../target", data, "innkeeper.db");
  const database = new DatabaseSync(file, { timeout: 5000 });
  database
    .prepare("INSERT INTO invites (token_hash, expires_at) VALUES (?, ?)")
    .run(createHash("sha256").update(token).digest(), Math.floor(Date.now() / 1000) + 3600);
  database.close();
  return `/join#${token.toString("base64url")}`;
}

export const someone = () => `sam-${randomBytes(6).toString("hex")}@inn.example`;
export const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
export const password = (page: Page) => page.getByLabel("Password", { exact: true });
export const inside = (page: Page) =>
  expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();

export async function fillDetails(page: Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await password(page).fill(PASSWORD);
  await page.getByLabel("I am 18 or older").check();
  await button(page, "Next: your recovery code").click();
  await expect(heading(page, "Save your recovery code")).toBeFocused();
}

export const shownCode = async (page: Page) =>
  (await page.getByRole("list", { name: "Recovery code" }).getByRole("listitem").allTextContents()).join("-");

export async function finish(page: Page) {
  await page.getByLabel("I have saved this code").check();
  await button(page, "Make my account").click();
}

export async function join(page: Page, email = someone(), folder?: string) {
  await page.goto(invite(folder));
  await fillDetails(page, email);
  const code = await shownCode(page);
  await finish(page);
  await inside(page);
  return { email, code };
}

/** Lock and sign out are in the settings. */
export async function leave(page: Page, how: "Lock" | "Sign out") {
  await page.getByRole("link", { name: "Settings" }).click();
  await button(page, how).click();
}

export async function signIn(page: Page, email: string, secret = PASSWORD) {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await password(page).fill(secret);
  await button(page, "Sign in").click();
}
