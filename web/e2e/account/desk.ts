import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, type Page } from "@playwright/test";
import { agree, totp } from "./people";

// The admin's side, set up the way an owner does it.

export const DESK_PASSWORD = "a lantern in the window";
const root = resolve(import.meta.dirname, "../../..");

/** Where the link of `innkeeper admin-code` leads. Each run replaces the link before it. */
export function setupLink(data = "e2e-data"): string {
  const said = execFileSync(resolve(root, "target/debug/innkeeper"), ["admin-code"], {
    cwd: root,
    env: { INNKEEPER_DATA_DIR: `target/${data}` },
    encoding: "utf8",
  });
  const link = /\/admin#setup=[\w-]+/.exec(said)?.[0];
  if (!link) throw new Error("admin-code printed no link");
  return link;
}

const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });

/** The two steps of a new admin account. Returns the authenticator secret. */
export async function fillAccount(page: Page, email: string) {
  await agree(page, "Next");
  await expect(heading(page, "Make your admin account")).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(DESK_PASSWORD);
  await page.getByRole("button", { name: "Next" }).click();
  await expect(heading(page, "Add a second lock")).toBeFocused();
  const secret = (await page.locator("form code").innerText()).replaceAll(" ", "");
  await page.getByLabel("Code", { exact: true }).fill(totp(secret));
  await page.getByRole("button", { name: "Make the account" }).click();
  return secret;
}

export async function setUp(page: Page, data?: string) {
  const email = `keeper-${Date.now()}-${Math.floor(Math.random() * 1e6)}@desk.example`;
  await page.goto(setupLink(data));
  const secret = await fillAccount(page, email);
  await expect(heading(page, "People")).toBeVisible();
  return { email, secret };
}
