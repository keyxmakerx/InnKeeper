import { type BrowserContext, expect, test } from "@playwright/test";
import type { SignedIn } from "../src/protocol/SignedIn";
import {
  agree,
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
  await agree(page);
  const email = someone();
  await page.getByLabel("Email").fill(email);
  await password(page).fill(email);
  await button(page, "Next: your recovery code").click();
  await expect(page.getByText("Choose a stronger password.")).toBeVisible();
  await fillDetails(page, email);
  await finish(page);
  await inside(page);

  const other = await browser.newPage();
  await other.goto(link);
  await expect(heading(other, "This invite no longer works")).toBeVisible();
  await other.goto(invite());
  await agree(other);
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
  // The tab behind may take its time.
  await expect(heading(there, "Sign in")).toBeVisible({ timeout: 15_000 });
});

test("when somebody else signs in, the other tabs close", async ({ context }) => {
  const here = await context.newPage();
  const { email } = await join(here);
  await leave(here, "Sign out");
  await expect(heading(here, "Sign in")).toBeVisible();
  const there = await context.newPage();
  await join(there);
  // This tab still shows the page for signing in.
  await here.bringToFront();
  await here.getByLabel("Email").fill(email);
  await password(here).fill(PASSWORD);
  await button(here, "Sign in").click();
  await inside(here);
  await expect(heading(there, "Welcome back")).toBeVisible();
  await expect(there.getByRole("navigation", { name: "Main" })).toBeHidden();
});

test("a late answer from before signing out does not open the next person's page", async ({ context }) => {
  const here = await context.newPage();
  await join(here);
  let release = () => {};
  const signedOut = new Promise<void>((resolve) => (release = resolve));
  await here.route("**/api/auth/passkeys", async (route) => {
    await signedOut;
    await route.continue();
  });
  const asked = here.waitForRequest("**/api/auth/passkeys");
  await here.goto("/#/settings/security");
  const late = (await asked).response();
  await here.goto("/#/settings");
  await button(here, "Sign out").click();
  await expect(heading(here, "Sign in")).toBeVisible();
  release();
  expect((await late)?.status()).toBe(401);
  // Somebody signed out here, so this tab stays, whoever comes in elsewhere.
  await join(await context.newPage());
  await expect(heading(here, "Sign in")).toBeVisible();
});

test("when somebody else joins, the other tabs close", async ({ context }) => {
  const here = await context.newPage();
  await here.goto(invite());
  await agree(here);
  await fillDetails(here, someone());
  const there = await context.newPage();
  await join(there);
  await here.bringToFront();
  await finish(here);
  await inside(here);
  await expect(heading(there, "Welcome back")).toBeVisible();
});

// The old session ends a moment before this browser has the new one. A tab that asks
// then is told that nobody is signed in, before or after the other tab is inside.
for (const when of ["before", "after"] as const) {
  test(`a tab that hears of no session ${when} the new one is here looks again`, async ({ context }) => {
    const here = await context.newPage();
    const { email } = await join(here);
    await leave(here, "Sign out");
    await expect(heading(here, "Sign in")).toBeVisible();
    const there = await context.newPage();
    await join(there);
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let told = 0;
    await there.route("**/api/auth/session", async (route) => {
      if (told++) return route.continue();
      if (when === "after") await released;
      await route.fulfill({ status: 401, json: { code: "unauthorized" } });
    });
    await here.bringToFront();
    await here.getByLabel("Email").fill(email);
    await password(here).fill(PASSWORD);
    await button(here, "Sign in").click();
    await inside(here);
    release();
    await expect(heading(there, "Welcome back")).toBeVisible();
    // Also a moment later.
    await there.waitForTimeout(500);
    await expect(heading(there, "Welcome back")).toBeVisible();
    expect(told).toBeGreaterThan(1);
  });
}

test("what somebody typed to unlock is gone when the next person signs in", async ({ context }) => {
  const here = await context.newPage();
  const { email } = await join(here);
  await leave(here, "Sign out");
  await expect(heading(here, "Sign in")).toBeVisible();
  await join(here);
  const there = await context.newPage();
  await there.goto("/");
  await leave(here, "Lock");
  await expect(heading(there, "Welcome back")).toBeVisible();
  await password(there).fill("half a pass");
  await button(here, "Sign out").click();
  await expect(heading(here, "Sign in")).toBeVisible();
  await here.getByLabel("Email").fill(email);
  await password(here).fill(PASSWORD);
  await button(here, "Sign in").click();
  await inside(here);
  await expect(there.getByLabel("Email")).toHaveValue(email);
  await expect(password(there)).toHaveValue("");
});

/** Holds back the answers to these requests until the returned function is called. */
async function holdBack(context: BrowserContext, addresses: RegExp) {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let answered = 0;
  await context.route(addresses, async (route) => {
    const response = await route.fetch();
    answered += 1;
    await released;
    await route.fulfill({ response });
  });
  return { release, answered: () => answered };
}

for (const how of ["password", "recovery code"] as const) {
  test(`signing out while the ${how} is being checked keeps the vault closed`, async ({
    context,
    page,
  }) => {
    const { email, code } = await join(page);
    if (how === "password") {
      await leave(page, "Lock");
      await password(page).fill(PASSWORD);
    } else {
      await leave(page, "Sign out");
      await expect(heading(page, "Sign in")).toBeVisible();
      await answerWith(context, (body) => ({
        ...body,
        keys: body.keys.filter(({ kind }) => kind !== "password"),
      }));
      await signIn(page, email);
      await page.getByLabel("Recovery code").fill(code);
    }
    const held = await holdBack(context, /\/api\/auth\/(confirm\/password|sessions)$/);
    await button(page, "Unlock").click();
    await expect.poll(held.answered).toBe(how === "password" ? 2 : 1);
    await button(page, "Sign out").click();
    await expect(heading(page, "Sign in")).toBeVisible();

    // Not even for a moment, so the page itself keeps watch.
    await page.evaluate(() => {
      const watch = { left: false };
      Object.assign(window, { watch });
      new MutationObserver(() => {
        if (document.querySelector("h1")?.textContent !== "Sign in") watch.left = true;
      }).observe(document.body, { childList: true, subtree: true });
    });
    const answers = page.waitForResponse(/\/api\/auth\/sessions$/);
    held.release();
    await answers;
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => Reflect.get(window, "watch"))).toEqual({ left: false });
  });
}

test("locking works when the browser has no room left", async ({ page }) => {
  await join(page);
  await page.reload();
  await inside(page);
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await leave(page, "Lock");
  await expect(heading(page, "Welcome back")).toBeVisible();
  await page.reload();
  await expect(heading(page, "Welcome back")).toBeVisible();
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
  await expect(heading(page, "Open your stories")).toBeVisible();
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

for (const lie of [{}, { user: "dddddddd-0000-4000-8000-000000000004" }]) {
  test(`another vault than before is not opened without asking${"user" in lie ? ", under another id either" : ""}`, async ({ context, page }) => {
    const { email } = await join(page);
    await leave(page, "Sign out");
    await expect(heading(page, "Sign in")).toBeVisible();
    const other = "cccccccc-0000-4000-8000-000000000003";
    await answerWith(context, ({ account, keys }) => ({
      account: { ...account, ...lie, vault: other },
      keys,
    }));
    await signIn(page, email);
    await expect(heading(page, "Your account has changed")).toBeVisible();
    await page.reload();
    await expect(heading(page, "Your account has changed")).toBeVisible();
    await button(page, "I did that").click();
    await expect(heading(page, "Welcome back")).toBeVisible();
  });
}

test("signing out without a connection locks and says so on every page", async ({
  context,
  page,
}) => {
  const { email } = await join(page);
  const stillIn = page.getByText("You are still signed in");
  const signOut = /\/api\/auth\/sign-out$/;
  await context.route(signOut, (route) => route.abort());
  await leave(page, "Sign out");
  await expect(heading(page, "Welcome back")).toBeVisible();
  await expect(stillIn).toBeVisible();
  await context.unroute(signOut);
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible();

  await answerWith(context, (body) => ({ ...body, keys: [] }));
  await signIn(page, email);
  await expect(heading(page, "Open your stories")).toBeVisible();
  await context.route(signOut, (route) => route.abort());
  await button(page, "Sign out").click();
  await expect(stillIn).toBeVisible();

  await answerWith(context, ({ account, keys }) => ({
    account: { ...account, vault: "cccccccc-0000-4000-8000-000000000003" },
    keys,
  }));
  await page.reload();
  await expect(heading(page, "Your account has changed")).toBeVisible();
  await button(page, "Sign out").click();
  await expect(stillIn).toBeVisible();
});

test("an invite leaves the address at once, and survives a reload", async ({ page }) => {
  const link = invite();
  const token = link.split("#")[1]!;
  const remembered = () => page.evaluate(() => JSON.stringify({ ...sessionStorage }));
  await page.goto(link);
  await agree(page);
  await expect(heading(page, "Make your account")).toBeFocused();
  expect(page.url()).not.toContain(token);
  await fillDetails(page, someone());
  await expect(page.getByText("This is a new code")).toBeHidden();
  const code = await shownCode(page);
  expect(await remembered()).not.toContain(code.slice(0, 9));

  await page.reload();
  await agree(page);
  await fillDetails(page, someone());
  expect(await shownCode(page)).not.toBe(code);
  await expect(page.getByText("This is a new code")).toBeVisible();
  await finish(page);
  await inside(page);
  expect(await remembered()).toBe("{}");
});

test("someone with an invite can sign in instead", async ({ page }) => {
  await page.goto(invite());
  await button(page, "I already have an account").click();
  await expect(heading(page, "Sign in")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  await page.reload();
  await expect(heading(page, "Sign in")).toBeVisible();

  await page.goto("/join#made-up");
  await expect(heading(page, "This invite no longer works")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  await button(page, "Sign in").click();
  await expect(heading(page, "Sign in")).toBeVisible();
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
      await check("terms");
      await agree(page);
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
