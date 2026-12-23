import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  button,
  fillDetails,
  finish,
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
  pretendManager,
  signIn,
  someone,
} from "./account/people";

test.use({ actionTimeout: 10_000, contextOptions: { reducedMotion: "reduce" } });

/** What a password manager goes by, in the order of the page. */
const marks = (form: Locator) =>
  form.locator("input:not([type=checkbox], [type=radio])").evaluateAll((all) =>
    all.map((one) => (one as HTMLInputElement).autocomplete),
  );
const form = (page: Page) => page.locator("form").first();

test("each form names the account and says which password it wants", async ({ page }) => {
  await page.goto(invite());
  await expect(heading(page, "Make your account")).toBeVisible();
  expect(await marks(form(page))).toEqual(["username", "new-password"]);
  const email = someone();
  await fillDetails(page, email);
  await finish(page);
  await inside(page);

  await openSecurity(page);
  await press(page, "Password");
  await button(page, "Change password").waitFor();
  const change = page.locator("form", { has: button(page, "Change password") });
  expect(await marks(change)).toEqual(["username", "current-password", "new-password"]);
  await expect(change.locator("[autocomplete=username]")).toHaveValue(email);

  await leave(page, "Lock");
  await expect(password(page)).toBeVisible();
  expect(await marks(form(page))).toEqual(["username", "current-password"]);
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible();
  expect(await marks(form(page))).toEqual(["username", "current-password"]);
});

test("a password that is shown is a password again when it is sent", async ({ page }) => {
  const { email } = await join(page);
  await leave(page, "Sign out");
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await password(page).fill(`${PASSWORD}?`);
  await button(page, "Show password").click();
  await expect(password(page)).toHaveAttribute("type", "text");
  await button(page, "Sign in").click();
  await expect(password(page)).toHaveAttribute("type", "password");
  await expect(page.getByText("That email and password don't match.")).toBeVisible();
});

test("a passkey kept by a password manager joins, signs in and unlocks", async ({ page }) => {
  await pretendDevice(page);
  await pretendManager(page);
  await page.goto(invite());
  await page.getByLabel("Email").fill(someone());
  await page.getByRole("radio", { name: "A passkey" }).check();
  await page.getByLabel("I am 18 or older").check();
  await button(page, "Next: make a passkey").click();
  await button(page, "Use my passkey").click();
  await expect(heading(page, "Save your recovery code")).toBeVisible();
  await finish(page);
  await inside(page);
  await leave(page, "Lock");
  await button(page, "Use a passkey").click();
  await inside(page);
  await leave(page, "Sign out");
  await button(page, "Use a passkey").click();
  await inside(page);
});

test("a manager's passkey that opens nothing, as Bitwarden's, works beside a password", async ({
  page,
}) => {
  await pretendDevice(page, { opens: false });
  await pretendManager(page);
  const email = someone();
  await page.goto(invite());
  await page.getByLabel("Email").fill(email);
  await page.getByRole("radio", { name: "A passkey" }).check();
  await page.getByLabel("I am 18 or older").check();
  await button(page, "Next: make a passkey").click();
  await button(page, "Use my passkey").click();
  await expect(page.getByText("This passkey needs a password beside it")).toBeVisible();
  await password(page).fill(PASSWORD);
  await button(page, "Next: your recovery code").click();
  await finish(page);
  await inside(page);
  await leave(page, "Sign out");
  await button(page, "Use a passkey").click();
  await expect(page.getByText("Your passkey signed you in, but it can't open")).toBeVisible();
  await password(page).fill(PASSWORD);
  await button(page, "Unlock").click();
  await inside(page);
  await leave(page, "Sign out");
  await expect(heading(page, "Sign in")).toBeVisible();
  await signIn(page, email);
  await inside(page);
});
