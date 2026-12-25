import { type BrowserContext, expect, type Page, type Route, test } from "@playwright/test";
import { button, heading, inside, join, leave, openSecurity, password, PASSWORD, press, shownCode, signIn } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ actionTimeout: 10_000, contextOptions: { reducedMotion: "reduce" } });

const NEW = "eleven copper kettles behind the orchard";

/** The copy that a password opens is left out, so that only the code can. */
const withoutPasswordCopy = (context: BrowserContext) =>
  context.route(/\/api\/auth\/password\/sign-in$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.keys = body.keys.filter(({ kind }: { kind: string }) => kind !== "password");
    await route.fulfill({ response, json: body });
  });

test("a new password works, the old one does not, and other devices are signed out", async ({
  browser,
}) => {
  const page = await browser.newPage();
  const { email } = await join(page);
  const other = await browser.newPage();
  await signIn(other, email);
  await inside(other);

  const sent: string[] = [];
  page.on("request", (request) => sent.push(`${request.url()} ${request.postData() ?? ""}`));
  await openSecurity(page);
  await press(page, "Password");
  await page.getByLabel("Your password now", { exact: true }).fill("not the right password at all");
  await page.getByLabel("New password", { exact: true }).fill(NEW);
  await button(page, "Change password").click();
  await expect(page.getByText("That password isn't right")).toBeVisible();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await button(page, "Change password").click();
  await expect(page.getByText("Your password is changed")).toBeVisible();
  await expect(page.getByLabel("New password", { exact: true })).toBeHidden();
  for (const request of sent) {
    expect(request).not.toContain(NEW);
    expect(request).not.toContain(PASSWORD);
  }

  // This device stays in, also after a reload.
  await page.reload();
  await expect(heading(page, "Security")).toBeVisible();
  await other.reload();
  await expect(heading(other, "Sign in")).toBeVisible();
  await signIn(other, email);
  await expect(other.getByText("That email and password don't match")).toBeVisible();
  await signIn(other, email, NEW);
  await inside(other);
});

test("a weak new password is refused before anything is sent", async ({ page }) => {
  await join(page);
  await openSecurity(page);
  await press(page, "Password");
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill("password password");
  let changed = false;
  await page.route("**/password/change", (route) => {
    changed = true;
    return route.continue();
  });
  await button(page, "Change password").click();
  await expect(page.getByText("This password is too easy to guess")).toBeVisible();
  expect(changed).toBe(false);
});

test("a new recovery code counts only once it is saved", async ({ context, page }) => {
  const { email, code: first } = await join(page);
  await openSecurity(page);
  const ask = async () => {
    await press(page, "Recovery code");
    await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
    await button(page, "Show me a new code").click();
    await expect(page.getByLabel("I have saved this code")).toBeVisible();
    return shownCode(page);
  };
  const dropped = await ask();
  await button(page, "Keep the old one").click();
  const useCode = async (code: string) => {
    await page.getByLabel("Recovery code").fill(code);
    await button(page, "Unlock").click();
  };
  const signInWithCode = async () => {
    await leave(page, "Sign out");
    await expect(heading(page, "Sign in")).toBeVisible();
    await signIn(page, email);
    await expect(heading(page, "Open your stories")).toBeVisible();
  };
  await withoutPasswordCopy(context);
  await signInWithCode();
  await useCode(dropped);
  await expect(page.getByText("This code does not open your stories")).toBeVisible();
  await useCode(first);
  await inside(page);

  await openSecurity(page);
  const second = await ask();
  expect(new Set([first, dropped, second]).size).toBe(3);
  await page.getByLabel("I have saved this code").check();
  await button(page, "Use the new code").click();
  await expect(page.getByText("The new recovery code works from now on")).toBeVisible();
  await signInWithCode();
  await useCode(first);
  await expect(page.getByText("This code does not open your stories")).toBeVisible();
  await useCode(second);
  await inside(page);
});

test("a proof that ran out asks again and shows another code", async ({ page }) => {
  await join(page);
  await openSecurity(page);
  await press(page, "Recovery code");
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await button(page, "Show me a new code").click();
  await page.getByLabel("I have saved this code").check();
  await page.route("**/recovery/change", (route) =>
    route.fulfill({ status: 403, json: { code: "confirm_needed" } }),
  );
  await button(page, "Use the new code").click();
  await expect(page.getByText("the code you just saw does not count")).toBeVisible();
  await expect(page.getByRole("list", { name: "Recovery code" })).toBeHidden();
  await expect(page.getByLabel("Your password now", { exact: true })).toBeVisible();
});

/** The server does what was asked, but its answer gets lost on the way. */
const LOST: Record<string, (route: Route) => Promise<void>> = {
  "gets lost": (route) => route.abort(),
  "becomes a proxy's own error": (route) =>
    route.fulfill({ status: 502, json: { error: "bad gateway" } }),
};
const loseAnswer = (page: Page, address: string, how: (route: Route) => Promise<void>) =>
  page.route(address, async (route) => {
    await route.fetch();
    await how(route);
  });

for (const [what, how] of Object.entries(LOST)) {
  test(`when the answer to a new code ${what}, neither code is given up`, async ({
    context,
    page,
  }) => {
    const { email } = await join(page);
    await openSecurity(page);
    await press(page, "Recovery code");
    await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
    await button(page, "Show me a new code").click();
    await page.getByLabel("I have saved this code").check();
    const code = await shownCode(page);
    await loseAnswer(page, "**/recovery/change", how);
    await button(page, "Use the new code").click();
    await expect(page.getByText("Keep both codes for now")).toBeVisible();
    await expect(button(page, "Keep the old one")).toBeHidden();
    await expect(page.getByText("Your old one works")).toBeHidden();

    // Time runs out before the next try. Even then the same code is sent again.
    await page.unroute("**/recovery/change");
    await page.route("**/recovery/change", (route: Route) =>
      route.fulfill({ status: 403, json: { code: "confirm_needed" } }),
    );
    await button(page, "Try again").click();
    await expect(page.getByText("Show again that it is you.")).toBeVisible();
    await expect(button(page, "Keep the old one")).toBeHidden();
    await page.unroute("**/recovery/change");
    await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
    await button(page, "Try again").click();
    await expect(page.getByText("The new recovery code works from now on")).toBeVisible();

    await withoutPasswordCopy(context);
    await leave(page, "Sign out");
    await expect(heading(page, "Sign in")).toBeVisible();
    await signIn(page, email);
    await page.getByLabel("Recovery code").fill(code);
    await button(page, "Unlock").click();
    await inside(page);
  });
}

for (const [what, how] of Object.entries(LOST)) {
  test(`when the answer to a new password ${what}, the page says so`, async ({ page }) => {
    const { email } = await join(page);
    await openSecurity(page);
    await press(page, "Password");
    await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill(NEW);
    await loseAnswer(page, "**/password/change", how);
    await button(page, "Change password").click();
    await expect(page.getByText("Your password may already be changed")).toBeVisible();
    await leave(page, "Sign out");
    await expect(heading(page, "Sign in")).toBeVisible();
    await signIn(page, email, NEW);
    await inside(page);
  });
}

test("other devices are listed and can be signed out", async ({ browser }) => {
  const page = await browser.newPage();
  const { email } = await join(page);
  const others = [await browser.newPage(), await browser.newPage(), await browser.newPage()];
  for (const other of others) {
    // The security page asks for the names once as it opens, and next after 20
    // seconds. So each device has to have sent its own before that.
    const named = other.waitForResponse("**/api/records/batch");
    await signIn(other, email);
    await inside(other);
    expect((await named).ok()).toBe(true);
  }
  await openSecurity(page);
  await press(page, "Where you are signed in");
  const devices = page.locator(".row", { hasText: "Where you are signed in" });
  await expect(devices.getByRole("listitem")).toHaveCount(4);
  await expect(devices.getByRole("listitem").first()).toContainText("This one.");
  await expect(devices.getByText("Chrome on Linux")).toHaveCount(4);
  await devices.getByRole("listitem").nth(1).getByRole("button", { name: "Sign out" }).click();
  await expect(devices.getByRole("listitem")).toHaveCount(3);
  await button(page, "Sign out everywhere else").click();
  await expect(devices.getByRole("listitem")).toHaveCount(1);
  for (const other of others) {
    await other.reload();
    await expect(heading(other, "Sign in")).toBeVisible();
  }
  await page.reload();
  await expect(heading(page, "Security")).toBeVisible();
});

test("a session that ended elsewhere closes the page", async ({ context, page }) => {
  await join(page);
  await openSecurity(page);
  await press(page, "Password");
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEW);
  // A sync in the background would notice as well and close the page before the
  // click. Here the change of the password has to.
  await page.route("**/api/records/**", (route) => route.abort());
  await context.clearCookies();
  await button(page, "Change password").click();
  await expect(heading(page, "Sign in")).toBeVisible();
});

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`the security settings are easy to use: ${size}, ${colorScheme}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, colorScheme });
      const page = await context.newPage();
      const check = async (name: string) => {
        await expectAccessible(page);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(wide).toBeLessThanOrEqual(0);
        if (process.env.PICTURES) {
          await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
        }
      };
      await join(page);
      await openSecurity(page);
      await expect(page.getByText("Only here")).toBeVisible();
      await check("security");
      await press(page, "Password");
      await page.getByLabel("New password", { exact: true }).fill("lanterns on the");
      await check("new-password");
      await press(page, "Recovery code");
      await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
      await button(page, "Show me a new code").click();
      await expect(page.getByLabel("I have saved this code")).toBeVisible();
      await check("new-code");
      await context.close();
    });
  }
}

test("the stories open only after the server has seen that this browser holds the key", async ({
  page,
}) => {
  const { email } = await join(page);
  await leave(page, "Sign out");
  await expect(heading(page, "Sign in")).toBeVisible();
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  const show = "**/api/auth/vault/show";
  await page.route(show, (route) => route.abort());
  await signIn(page, email);
  // The app tries three times, with pauses of 2.5 seconds in all.
  const patient = { timeout: 15_000 };
  await expect(page.getByText("the server stopped answering")).toBeVisible(patient);
  await password(page).fill(PASSWORD);
  await button(page, "Unlock").click();
  await expect(page.getByText("The server did not answer.")).toBeVisible(patient);
  await page.reload();
  await expect(password(page)).toBeVisible();
  expect(asked.filter((path) => path.startsWith("/api/") && !path.startsWith("/api/auth/"))).toEqual([]);

  // Once is no reason to stop.
  await page.unrouteAll();
  await page.route(show, (route) => route.abort(), { times: 1 });
  await password(page).fill(PASSWORD);
  await button(page, "Unlock").click();
  await inside(page);
  await page.reload();
  await inside(page);
});
