import { type BrowserContext, expect, test } from "@playwright/test";
import type { SignedIn } from "../src/protocol/SignedIn";
import {
  button,
  fillDetails,
  finish,
  heading,
  inside,
  invite,
  join,
  leave,
  PASSWORD,
  password,
  shownCode,
  signIn,
  someone,
} from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

// Drawing the moving scenes takes most of the time on a computer without a
// graphics card. door.spec.ts tests them.
test.use({ contextOptions: { reducedMotion: "reduce" } });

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
  await page.reload();
  await inside(page);

  await leave(page, "Lock");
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

  await leave(page, "Sign out");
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
  await leave(here, "Lock");
  await expect(heading(there, "Welcome back")).toBeVisible();
  await password(here).fill(PASSWORD);
  await button(here, "Unlock").click();
  await inside(here);
  // Shown again, the other tab finds the vault open.
  await there.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await inside(there);
  await leave(here, "Sign out");
  await expect(heading(there, "Sign in")).toBeVisible();
});

test("the recovery code opens the vault when the password's copy does not", async ({
  context,
  page,
}) => {
  const { email, code } = await join(page);
  await leave(page, "Sign out");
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
  await leave(page, "Sign out");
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
  await leave(page, "Sign out");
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
      await leave(page, "Lock");
      await expect(heading(page, "Welcome back")).toBeVisible();
      await check("unlock");
      await context.close();
    });
  }
}
