import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import type { SignedIn } from "../src/protocol/SignedIn";
import { expectAccessible, sizes } from "./gallery/checks";

// Drawing the moving scenes takes most of the time on a computer without a
// graphics card. door.spec.ts tests them.
test.use({ contextOptions: { reducedMotion: "reduce" } });

const PASSWORD = "seven lanterns under the willow bridge";

/** Admins make these. Until they have a page for it, the test asks the database. */
function invite(): string {
  const token = randomBytes(32);
  const file = resolve(import.meta.dirname, "../../target/e2e-data/innkeeper.db");
  const database = new DatabaseSync(file, { timeout: 5000 });
  database
    .prepare("INSERT INTO invites (token_hash, expires_at) VALUES (?, ?)")
    .run(createHash("sha256").update(token).digest(), Math.floor(Date.now() / 1000) + 3600);
  database.close();
  return `/join#${token.toString("base64url")}`;
}

const someone = () => `sam-${randomBytes(6).toString("hex")}@inn.example`;
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const password = (page: Page) => page.getByLabel("Password", { exact: true });
const inside = (page: Page) => expect(heading(page, "You are in")).toBeVisible();

async function fillDetails(page: Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await password(page).fill(PASSWORD);
  await page.getByLabel("I am 18 or older").check();
  await button(page, "Next: your recovery code").click();
  await expect(heading(page, "Save your recovery code")).toBeFocused();
}

const shownCode = async (page: Page) =>
  (await page.getByRole("list", { name: "Recovery code" }).getByRole("listitem").allTextContents()).join("-");

async function finish(page: Page) {
  await page.getByLabel("I have saved this code").check();
  await button(page, "Make my account").click();
}

async function join(page: Page, email = someone()) {
  await page.goto(invite());
  await fillDetails(page, email);
  const code = await shownCode(page);
  await finish(page);
  await inside(page);
  return { email, code };
}

async function signIn(page: Page, email: string, secret = PASSWORD) {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await password(page).fill(secret);
  await button(page, "Sign in").click();
}

/** Changes what the server says about the account, as a broken or old one might. */
async function answerWith(context: BrowserContext, change: (body: SignedIn) => SignedIn) {
  await context.route(/\/api\/auth\/(session|password\/sign-in)$/, async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const body = await response.json();
    const changed = "keys" in body ? change(body) : change({ account: body, keys: [] }).account;
    await route.fulfill({ response, json: changed });
  });
}

test("someone joins, comes back after a reload, locks, unlocks and signs out", async ({
  page,
}) => {
  const problems: string[] = [];
  const sent: string[] = [];
  page.on("console", (message) => {
    // The browser reports every refused request, such as the first "who am I".
    if (message.type() === "error" && !message.text().includes("the server responded with")) {
      problems.push(message.text());
    }
  });
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("request", (request) => sent.push(`${request.url()} ${request.postData() ?? ""}`));

  const { email, code } = await join(page);
  expect(new URL(page.url()).pathname + new URL(page.url()).hash).toBe("/");
  await expect(page.getByText(email)).toBeVisible();
  await page.reload();
  await inside(page);

  await button(page, "Lock").click();
  await expect(heading(page, "Welcome back")).toBeFocused();
  await page.reload();
  await password(page).fill("not the right password at all");
  await button(page, "Unlock").click();
  await expect(page.getByRole("alert").getByText("That password isn't right")).toBeVisible();
  await password(page).fill(PASSWORD);
  await button(page, "Unlock").click();
  await inside(page);
  await page.reload();
  await inside(page);

  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.reload();
  await expect(heading(page, "Sign in")).toBeVisible();
  await signIn(page, email);
  await inside(page);

  expect(code).toMatch(/^([0-9A-Z]{4}-)+[0-9A-Z]+$/);
  expect(sent.length).toBeGreaterThan(8);
  for (const request of sent) {
    for (const secret of [PASSWORD, code, code.replaceAll("-", "")]) {
      expect(request).not.toContain(secret);
    }
  }
  expect(problems).toEqual([]);
});

test("a used or made-up invite, a taken email and a weak password are explained", async ({
  browser,
}) => {
  const page = await browser.newPage();
  const link = invite();
  await page.goto(link);
  const email = someone();
  await page.getByLabel("Email").fill(email);
  await password(page).fill(email);
  await page.getByLabel("I am 18 or older").check();
  await button(page, "Next: your recovery code").click();
  await expect(page.getByText("Choose a stronger password.")).toBeVisible();
  await fillDetails(page, email);
  await finish(page);
  await inside(page);

  const other = await browser.newPage();
  await other.goto(link);
  await expect(heading(other, "This invite no longer works")).toBeVisible();
  await other.goto(invite());
  await fillDetails(other, email);
  const code = await shownCode(other);
  await finish(other);
  await expect(other.getByText("There is already an account with this email.")).toBeVisible();
  // The code may be saved already, so it must stay the right one.
  await fillDetails(other, someone());
  expect(await shownCode(other)).toBe(code);
  await finish(other);
  await inside(other);

  const third = await browser.newPage();
  await signIn(third, email, "the wrong words for this door");
  await expect(third.getByText("That email and password don't match.")).toBeVisible();
});

test("locking and signing out reach the other tabs", async ({ context }) => {
  const here = await context.newPage();
  await join(here);
  const there = await context.newPage();
  await there.goto("/");
  await inside(there);
  await here.bringToFront(); // Browsers slow down the tabs behind.
  await button(here, "Lock").click();
  await expect(heading(there, "Welcome back")).toBeVisible();
  await password(here).fill(PASSWORD);
  await button(here, "Unlock").click();
  await inside(here);
  // Shown again, the other tab finds the vault open.
  await there.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await inside(there);
  await button(here, "Sign out").click();
  await expect(heading(there, "Sign in")).toBeVisible();
});

test("the recovery code opens the vault when the password's copy does not", async ({
  context,
  page,
}) => {
  const { email, code } = await join(page);
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await answerWith(context, (body) => ({
    ...body,
    keys: body.keys.filter(({ kind }) => kind !== "password"),
  }));
  await signIn(page, email);
  await expect(heading(page, "Use your recovery code")).toBeVisible();
  const last = code.at(-1) === "A" ? "B" : "A";
  await page.getByLabel("Recovery code").fill(code.slice(0, -1) + last);
  await button(page, "Unlock").click();
  await expect(page.getByText("This code has a typing mistake")).toBeVisible();
  await page.getByLabel("Recovery code").fill(code.toLowerCase());
  await button(page, "Unlock").click();
  await inside(page);
  await page.reload();
  await inside(page);
});

test("another vault than before is not opened without asking", async ({ context, page }) => {
  const { email } = await join(page);
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible();
  const other = "cccccccc-0000-4000-8000-000000000003";
  await answerWith(context, ({ account, keys }) => ({
    account: { ...account, vault: other },
    keys,
  }));
  await signIn(page, email);
  await expect(heading(page, "Your account has changed")).toBeVisible();
  await page.reload();
  await expect(heading(page, "Your account has changed")).toBeVisible();
  await button(page, "I started fresh").click();
  await expect(heading(page, "Welcome back")).toBeVisible();
});

test("signing out without a connection locks and says so", async ({ context, page }) => {
  await join(page);
  await context.route("**/api/auth/sign-out", (route) => route.abort());
  await button(page, "Sign out").click();
  await expect(heading(page, "Welcome back")).toBeVisible();
  await expect(page.getByText("You are still signed in")).toBeVisible();
});

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`every page before the app is easy to use: ${size}, ${colorScheme}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, colorScheme });
      const page = await context.newPage();
      const check = async (name: string) => {
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expectAccessible(page);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(wide).toBeLessThanOrEqual(0);
        if (process.env.PICTURES) {
          await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
        }
      };
      await page.goto("/");
      await expect(heading(page, "Sign in")).not.toBeFocused();
      await check("sign-in");
      await page.goto(invite());
      await page.getByLabel("Email").fill("sam@inn.example");
      await password(page).fill("lanterns on the");
      await expect(page.getByRole("status")).not.toBeEmpty();
      await check("join");
      await fillDetails(page, someone());
      await check("code");
      await finish(page);
      await inside(page);
      await button(page, "Lock").click();
      await expect(heading(page, "Welcome back")).toBeVisible();
      await check("unlock");
      await context.close();
    });
  }
}
