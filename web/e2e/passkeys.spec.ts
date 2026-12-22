import { expect, type Page, test } from "@playwright/test";
import {
  button,
  heading,
  inside,
  invite,
  join,
  leave,
  openSecurity,
  password,
  PASSWORD,
  press,
  pretendDevice,
  shownCode,
  signIn,
  someone,
  totp,
} from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ actionTimeout: 10_000, contextOptions: { reducedMotion: "reduce" } });

const now = (page: Page) => page.getByLabel("Your password now", { exact: true });
const codes = (page: Page) =>
  page.getByRole("switch", { name: "Ask for a code from my phone too" });
const codeField = (page: Page) => page.getByLabel("Code", { exact: true });
const passkeys = (page: Page) => page.locator(".row", { hasText: "Passkey made with" });

/** Everything the page sends must be free of a passkey's private part. */
function watch(page: Page): () => void {
  const sent: string[] = [];
  page.on("request", (request) => sent.push(request.postData() ?? ""));
  return () => {
    expect(sent.some((body) => body.includes("clientDataJSON"))).toBe(true);
    for (const body of sent) expect(body).not.toMatch(/"(prf|clientExtensionResults|extensions)"/);
  };
}

async function addPasskey(page: Page) {
  await button(page, "Add a passkey").click();
  await now(page).fill(PASSWORD);
  await button(page, "Make a passkey").click();
  await button(page, "Try the passkey").click();
}

async function signedOut(page: Page) {
  await leave(page, "Sign out");
  await expect(heading(page, "Sign in")).toBeVisible();
}

test("codes: turned on, asked for, replaced by a backup code, turned off", async ({ page }) => {
  test.setTimeout(90_000);
  const { email } = await join(page);
  await openSecurity(page);
  await codes(page).click();
  await now(page).fill(PASSWORD);
  await button(page, "Next: scan a code").click();
  const secret = await page.locator("form code").innerText();
  await expect(page.getByRole("img", { name: "QR code" })).toBeVisible();
  await codeField(page).fill("000000");
  await button(page, "Turn codes on").click();
  await expect(page.getByText("That code isn't right.")).toBeVisible();
  await codeField(page).fill(totp(secret));
  await button(page, "Turn codes on").click();
  const list = page.getByRole("list", { name: "Backup codes" }).getByRole("listitem");
  await expect(list).toHaveCount(10);
  const [backup, second, third] = await list.allTextContents();
  await page.getByLabel("I have saved these codes").check();
  await button(page, "Done").click();
  await expect(codes(page)).toBeChecked();

  await signedOut(page);
  await signIn(page, email);
  await expect(heading(page, "Enter your code")).toBeVisible();
  await codeField(page).fill("000000");
  await button(page, "Sign in").click();
  await expect(page.getByText("That code isn't right.")).toBeVisible();
  await codeField(page).fill(totp(secret, 1));
  await button(page, "Sign in").click();
  await inside(page);

  // Unlocking gives out keys, so it takes a code as well. A backup code will do.
  await leave(page, "Lock");
  await password(page).fill(PASSWORD);
  await codeField(page).fill(backup!);
  await button(page, "Unlock").click();
  await inside(page);
  await leave(page, "Lock");
  await password(page).fill(PASSWORD);
  await codeField(page).fill(backup!);
  await button(page, "Unlock").click();
  await expect(page.getByText("That password or that code isn't right.")).toBeVisible();
  await codeField(page).fill(second!);
  await button(page, "Unlock").click();
  await inside(page);

  await openSecurity(page);
  await codes(page).click();
  await now(page).fill(PASSWORD);
  await codeField(page).fill("wrong");
  await button(page, "Turn codes off").click();
  await expect(page.getByText("That password or that code isn't right.")).toBeVisible();
  await codeField(page).fill(third!);
  await button(page, "Turn codes off").click();
  await expect(page.getByText("Codes are off")).toBeVisible();
  await signedOut(page);
  await signIn(page, email);
  await inside(page);
});

test("a passkey signs in, unlocks, confirms changes and can be removed", async ({ page }) => {
  await pretendDevice(page);
  const clean = watch(page);
  await join(page);
  await openSecurity(page);
  await addPasskey(page);
  await expect(page.getByText("Your passkey is ready")).toBeVisible();
  await expect(passkeys(page)).toContainText("Last used just now");
  await expect(page.getByText("Three ways open your stories.")).toBeVisible();

  await signedOut(page);
  await button(page, "Use a passkey").click();
  await inside(page);
  await leave(page, "Lock");
  await button(page, "Use a passkey").click();
  await inside(page);
  await page.reload();
  await inside(page);

  await openSecurity(page);
  await press(page, "Recovery code");
  await button(page, "Use a passkey instead").click();
  await button(page, "Show me a new code").click();
  await expect(page.getByLabel("I have saved this code")).toBeVisible();
  await button(page, "Keep the old one").click();

  // The device knows it already.
  await button(page, "Add a passkey").click();
  await now(page).fill(PASSWORD);
  await button(page, "Make a passkey").click();
  await expect(page.getByText("This device already has a passkey")).toBeVisible();
  await button(page, "Cancel").click();

  await press(page, "Passkey made with");
  await page.getByLabel("Name", { exact: true }).fill("Passkey made with love");
  await button(page, "Save name").click();
  await expect(passkeys(page)).toContainText("Passkey made with love");
  await button(page, "Remove this passkey").click();
  await now(page).fill(PASSWORD);
  await button(page, "Remove passkey").click();
  await expect(passkeys(page)).toHaveCount(0);
  await signedOut(page);
  await button(page, "Use a passkey").click();
  await expect(page.getByText("This passkey does not belong to an account here.")).toBeVisible();
  clean();
});

test("a passkey that cannot unlock leaves the password and the recovery code", async ({ page }) => {
  await pretendDevice(page, { opens: false });
  const { code } = await join(page);
  await openSecurity(page);
  await addPasskey(page);
  await expect(page.getByText("This passkey signs you in, but it can't open your stories.")).toBeVisible();
  await button(page, "Done").click();
  await expect(passkeys(page)).toContainText("does not open your stories");
  await signedOut(page);
  await button(page, "Use a passkey").click();
  await expect(page.getByText("Your passkey signed you in, but it can't open")).toBeVisible();
  // Looking at another tab must not lose the way to the recovery code.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await button(page, "Use your recovery code").click();
  await page.getByLabel("Recovery code").fill(code);
  await button(page, "Unlock").click();
  await inside(page);
});

test("a passkey that was not tried can be tried later", async ({ page }) => {
  await pretendDevice(page);
  await join(page);
  await openSecurity(page);
  await button(page, "Add a passkey").click();
  await now(page).fill(PASSWORD);
  await button(page, "Make a passkey").click();
  await button(page, "Later").click();
  await expect(page.getByText("One more has not been tried yet.")).toBeVisible();
  await page.reload();
  await press(page, "Not tried yet");
  await now(page).fill(PASSWORD);
  await button(page, "Try the passkey").click();
  await expect(page.getByText("Your passkey is ready")).toBeVisible();
  await expect(page.getByText("Three ways open your stories.")).toBeVisible();
});

test("closing the browser's question changes nothing", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.credentials.get = () => Promise.reject(new DOMException("", "NotAllowedError"));
  });
  await page.goto("/");
  await button(page, "Use a passkey").click();
  await expect(page.getByText("No passkey was used.")).toBeVisible();
  await expect(button(page, "Sign in")).toBeEnabled();
});

async function joinWithPasskey(page: Page, email = someone()) {
  await page.goto(invite());
  await page.getByLabel("Email").fill(email);
  await page.getByRole("radio", { name: "A passkey" }).check();
  await page.getByLabel("I am 18 or older").check();
  await button(page, "Next: make a passkey").click();
  await button(page, "Use my passkey").click();
  return email;
}

async function saveCode(page: Page) {
  await expect(heading(page, "Save your recovery code")).toBeVisible();
  const code = await shownCode(page);
  await page.getByLabel("I have saved this code").check();
  await button(page, "Make my account").click();
  return code;
}

test("someone joins with only a passkey, sets a password and removes it", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await browser.newPage();
  const device = await pretendDevice(page);
  const clean = watch(page);
  const email = await joinWithPasskey(page);
  const code = await saveCode(page);
  await inside(page);
  await leave(page, "Lock");
  await expect(password(page)).toBeHidden();
  await button(page, "Use a passkey").click();
  await inside(page);

  await openSecurity(page);
  await expect(page.getByText("You have one passkey and no password.")).toBeVisible();
  await expect(codes(page)).toBeHidden();
  await press(page, "Passkey");
  await button(page, "Remove this passkey").click();
  await button(page, "Remove passkey").click();
  await expect(page.getByText("This is the last way to open your stories")).toBeVisible();
  await button(page, "Cancel").click();

  await press(page, "Password");
  await page.getByLabel("New password", { exact: true }).fill(PASSWORD);
  await button(page, "Set password").click();
  await expect(page.getByText("Your password is set")).toBeVisible();
  const other = await (await browser.newContext()).newPage();
  await signIn(other, email);
  await inside(other);

  await press(page, "Password");
  await button(page, "Go on without a password").click();
  await button(page, "Use a passkey instead").click();
  await button(page, "Remove password").click();
  await expect(page.getByText("Your password is removed")).toBeVisible();
  await other.reload();
  await signIn(other, email);
  await expect(other.getByText("That email and password don't match.")).toBeVisible();

  // The recovery code opens the stories where the passkey cannot.
  await signedOut(page);
  await page.route("**/passkey/sign-in", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.keys = body.keys.filter(({ kind }: { kind: string }) => kind !== "passkey");
    await route.fulfill({ response, json: body });
  });
  await button(page, "Use a passkey").click();
  await expect(heading(page, "Use your recovery code")).toBeVisible();
  await page.getByLabel("Recovery code").fill(code);
  await button(page, "Unlock").click();
  await inside(page);
  clean();
  await device.throwAway();
});

test("joining: a passkey that cannot unlock gets a password beside it", async ({ page }) => {
  await pretendDevice(page, { opens: false });
  const email = await joinWithPasskey(page);
  await expect(page.getByText("This passkey needs a password beside it")).toBeVisible();
  await password(page).fill(PASSWORD);
  await button(page, "Next: your recovery code").click();
  await saveCode(page);
  await inside(page);
  await openSecurity(page);
  await expect(page.locator(".row", { hasText: "Not tried yet" })).toBeVisible();
  await signedOut(page);
  await signIn(page, email);
  await inside(page);
});

test("joining with a passkey: a taken email keeps the passkey and the code", async ({ browser }) => {
  const { email } = await join(await browser.newPage());
  const page = await browser.newPage();
  await pretendDevice(page);
  await joinWithPasskey(page, email);
  const code = await saveCode(page);
  await expect(page.getByText("There is already an account with this email.")).toBeVisible();
  await page.getByLabel("Email").fill(someone());
  await button(page, "Next: your recovery code").click();
  expect(await saveCode(page)).toBe(code);
  await inside(page);
});

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`codes and passkeys are easy to use: ${size}, ${colorScheme}`, async ({ browser }) => {
      test.setTimeout(90_000);
      const context = await browser.newContext({ viewport, colorScheme, reducedMotion: "reduce" });
      const page = await context.newPage();
      await pretendDevice(page);
      const check = async (name: string) => {
        await expectAccessible(page);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(wide).toBeLessThanOrEqual(0);
        if (process.env.PICTURES) {
          const path = `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png`;
          await page.screenshot({ path, fullPage: true });
        }
      };
      await page.goto(invite());
      await page.getByRole("radio", { name: "A passkey" }).check();
      await check("join-passkey");
      await join(page);
      await openSecurity(page);
      await addPasskey(page);
      await expect(passkeys(page)).toContainText("Last used just now");
      await check("passkeys");
      await codes(page).click();
      await now(page).fill(PASSWORD);
      await button(page, "Next: scan a code").click();
      const secret = await page.locator("form code").innerText();
      await check("scan");
      await codeField(page).fill(totp(secret));
      await button(page, "Turn codes on").click();
      await expect(page.getByLabel("I have saved these codes")).toBeVisible();
      await check("backup-codes");
      await context.close();
    });
  }
}
