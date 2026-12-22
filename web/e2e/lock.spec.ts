import { expect, type Page, test } from "@playwright/test";
import {
  button,
  heading,
  inside,
  join,
  leave,
  openSecurity,
  password,
  PASSWORD,
  press,
  pretendDevice,
  shownCode,
  signIn,
} from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ actionTimeout: 10_000, contextOptions: { reducedMotion: "reduce" } });

const NEW = "eleven copper kettles behind the orchard";
const now = (page: Page) => page.getByLabel("Your password now", { exact: true });
const service = (page: Page) => page.getByRole("article", { name: "Ollama" });

async function openServices(page: Page) {
  const main = page.getByRole("navigation", { name: "Main" });
  await main.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("main").getByRole("link", { name: "AI services" }).click();
}

/** Something that has to open again afterwards. */
async function addService(page: Page) {
  await openServices(page);
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await page.getByLabel("Address").fill("http://127.0.0.1:9/v1");
  await button(page, "Connect").click();
  await button(page, "Save anyway").click();
  await expect(service(page)).toBeVisible();
}

async function toTheCode(page: Page) {
  await press(page, "Change your lock");
  await page.getByLabel("This is all mine").check();
  await button(page, "Change my lock").click();
  await now(page).fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEW);
  await button(page, "Next").click();
}

async function signedOut(page: Page) {
  await leave(page, "Sign out");
  await expect(heading(page, "Sign in")).toBeVisible();
}

test("after changing the lock, only the new password, code and passkey open it", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const page = await browser.newPage();
  await pretendDevice(page);
  const { email, code: before } = await join(page);
  await addService(page);
  const other = await browser.newPage();
  await signIn(other, email);
  await inside(other);
  await openSecurity(page);
  await button(page, "Add a passkey").click();
  await now(page).fill(PASSWORD);
  await button(page, "Make a passkey").click();
  await button(page, "Try the passkey").click();
  await expect(page.getByText("Three ways open your stories.")).toBeVisible();

  // They have to look at who reads their stories first.
  await press(page, "Change your lock");
  await expect(page.getByText("http://127.0.0.1:9/v1")).toBeVisible();
  await expect(button(page, "Change my lock")).toBeDisabled();
  await page.getByLabel("This is all mine").check();
  await button(page, "Change my lock").click();
  await now(page).fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEW);
  await button(page, "Next").click();
  await button(page, "Use a passkey").click();
  await expect(button(page, "Use a passkey")).toBeHidden();
  await button(page, "Next").click();
  const code = await shownCode(page);
  expect(code).not.toBe(before);
  await page.getByLabel("I have saved this code").check();
  await button(page, "Change my lock").click();
  await expect(page.getByText("The lock on your stories was changed")).toBeVisible();
  await openServices(page);
  await expect(service(page)).toBeVisible();
  await page.reload();
  await expect(service(page)).toBeVisible();

  // The passkey opens the new lock too.
  await signedOut(page);
  await button(page, "Use a passkey").click();
  await inside(page);
  await openServices(page);
  await expect(service(page)).toBeVisible();

  await other.reload();
  await expect(heading(other, "Sign in")).toBeVisible();
  await signIn(other, email);
  await expect(other.getByText("That email and password don't match")).toBeVisible();
  await signIn(other, email, NEW);
  await expect(heading(other, "Your account has changed")).toBeVisible();
  await button(other, "I did that").click();
  await password(other).fill(NEW);
  await button(other, "Unlock").click();
  await inside(other);
  await openServices(other);
  await expect(service(other)).toBeVisible();
});

test("when the answer gets lost, the page finds out which lock counts", async ({ page }) => {
  const { email } = await join(page);
  await openSecurity(page);
  await toTheCode(page);
  await page.getByLabel("I have saved this code").check();
  await page.route("**/api/auth/vault/change", async (route) => {
    await route.fetch();
    await page.route("**/api/auth/session", (ask) => ask.abort());
    await route.abort();
  });
  await button(page, "Change my lock").click();
  await expect(page.getByText("Your lock may already be changed")).toBeVisible();
  await page.unrouteAll();
  await button(page, "Change my lock").click();
  await expect(page.getByText("The lock on your stories was changed")).toBeVisible();
  await signedOut(page);
  await signIn(page, email, NEW);
  await inside(page);
});

test("a change that reaches the server after the page gave up counts, and all still opens", async ({
  page,
}) => {
  const { email } = await join(page);
  await addService(page);
  await openSecurity(page);
  await toTheCode(page);
  await page.getByLabel("I have saved this code").check();
  let arrives: (() => Promise<unknown>) | undefined;
  await page.route("**/api/auth/vault/change", async (route) => {
    const late = route.request();
    arrives = () => page.request.fetch(late);
    await route.abort();
  });
  await page.route("**/api/records/batch", async (route) => {
    const change = arrives;
    arrives = undefined;
    await change?.();
    await route.continue();
  });
  await button(page, "Change my lock").click();
  await expect(page.getByText("The lock on your stories was changed")).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
  await signedOut(page);
  await signIn(page, email, NEW);
  await inside(page);
  await openServices(page);
  await expect(service(page)).toBeVisible();
});

test("a change that is refused leaves everything as it was", async ({ page }) => {
  const { email } = await join(page);
  await addService(page);
  await openSecurity(page);
  await press(page, "Change your lock");
  await page.getByLabel("This is all mine").check();
  await press(page, "Change your lock");
  await press(page, "Change your lock");
  await page.getByLabel("This is all mine").check();
  await button(page, "Change my lock").click();
  await now(page).fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEW);
  await button(page, "Next").click();
  await page.getByLabel("I have saved this code").check();
  await page.route("**/api/auth/vault/change", (route) =>
    route.fulfill({ status: 403, json: { code: "confirm_needed" } }),
  );
  await button(page, "Change my lock").click();
  await expect(page.getByText("That took too long")).toBeVisible();
  await page.unrouteAll();
  await button(page, "Cancel").click();
  await signedOut(page);
  await signIn(page, email);
  await inside(page);
  await openServices(page);
  await expect(service(page)).toBeVisible();

  // And with a new proof it goes through.
  await openSecurity(page);
  await press(page, "Change your lock");
  await page.getByLabel("This is all mine").check();
  await button(page, "Change my lock").click();
  await now(page).fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEW);
  await button(page, "Next").click();
  await page.getByLabel("I have saved this code").check();
  let refused = false;
  await page.route("**/api/auth/vault/change", (route) => {
    if (refused) return route.continue();
    refused = true;
    return route.fulfill({ status: 403, json: { code: "confirm_needed" } });
  });
  await button(page, "Change my lock").click();
  await now(page).fill(PASSWORD);
  await button(page, "Change my lock").click();
  await expect(page.getByText("The lock on your stories was changed")).toBeVisible();
});

test("a service that somebody adds meanwhile stops it, and an unused passkey goes", async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await pretendDevice(page);
  const { email } = await join(page);
  await openSecurity(page);
  await button(page, "Add a passkey").click();
  await now(page).fill(PASSWORD);
  await button(page, "Make a passkey").click();
  await button(page, "Try the passkey").click();
  await expect(page.getByText("Three ways open your stories.")).toBeVisible();
  await toTheCode(page);
  await button(page, "Go on and remove the others").click();
  await page.getByLabel("I have saved this code").check();
  const other = await context.newPage();
  await other.goto("/");
  await addService(other);
  await button(page, "Change my lock").click();
  await expect(page.getByText("Something here has just changed")).toBeVisible();
  await expect(page.getByText("http://127.0.0.1:9/v1")).toBeVisible();
  await expect(page.getByText(email).last()).toBeVisible();
  await page.getByLabel("This is all mine").check();
  await button(page, "Change my lock").click();
  await now(page).fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEW);
  await button(page, "Next").click();
  await button(page, "Go on and remove the others").click();
  await page.getByLabel("I have saved this code").check();
  await button(page, "Change my lock").click();
  await expect(page.getByText("The lock on your stories was changed")).toBeVisible();
  await expect(page.getByText("Two ways open your stories.")).toBeVisible();
});

for (const [name, viewport] of Object.entries(sizes)) {
  test(`the steps fit and can be used by everyone, ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await join(page);
    await openSecurity(page);
    await press(page, "Change your lock");
    await expect(page.getByLabel("This is all mine")).toBeVisible();
    await expectAccessible(page);
    await press(page, "Change your lock");
    await toTheCode(page);
    await expect(page.getByLabel("I have saved this code")).toBeVisible();
    await expectAccessible(page);
  });
}

test("what a fresh start locked away opens with the old code or password", async ({ page }) => {
  test.setTimeout(90_000);
  const { code } = await join(page);
  await addService(page);
  await openSecurity(page);
  await press(page, "Start fresh");
  await expect(page.getByText("Open what is locked")).toHaveCount(0);
  await button(page, "Start fresh").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Type start fresh to go on").fill("start fresh");
  await dialog.getByRole("button", { name: "Start fresh" }).click();
  await now(page).fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEW);
  await button(page, "Next: your new recovery code").click();
  await page.getByLabel("I have saved this code").check();
  await button(page, "Lock everything and begin again").click();
  // The page from before still has the same links.
  await expect(page.getByLabel("I have saved this code")).toHaveCount(0);
  await inside(page);
  await openServices(page);
  await expect(service(page)).toHaveCount(0);

  const begin = async () => {
    await openSecurity(page);
    await press(page, "Open what is locked");
    await now(page).fill(NEW);
    await button(page, "Next").click();
  };
  await begin();
  const old = page.getByLabel("Your recovery code from then");
  await old.fill("ABCD");
  await button(page, "Open").click();
  await expect(page.getByText("This code has a typing mistake or a piece is missing.")).toBeVisible();
  // The old password does it too, but the one of today does not.
  await button(page, "Use the password from then").click();
  const before = page.getByLabel("Your password from then", { exact: true });
  await before.fill(NEW);
  await button(page, "Open").click();
  await expect(page.getByText("That is not the password from then.")).toBeVisible();
  await before.fill(PASSWORD);
  await button(page, "Open").click();
  await expect(page.getByText("It opens.")).toBeVisible();
  await button(page, "Cancel").click();

  await begin();
  await old.fill(code);
  await button(page, "Open").click();
  await expect(page.getByText("http://127.0.0.1:9/v1")).toBeVisible();
  for (const viewport of Object.values(sizes)) {
    await page.setViewportSize(viewport);
    await expectAccessible(page);
  }
  await page.getByLabel("These are all mine, take them along").check();
  await button(page, "Bring it back").click();
  await expect(page.getByText("Your old stories are back")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Open what is locked/ })).toHaveCount(0);
  await openServices(page);
  await expect(service(page)).toBeVisible();
});
