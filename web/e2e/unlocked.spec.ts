import { expect, type Page, test } from "@playwright/test";
import {
  button,
  heading,
  inside,
  join,
  leave,
  openDatabase,
  openSecurity,
  PASSWORD,
  password,
  pretendDevice,
  signIn,
} from "./account/people";

// The server tells what belongs to a person only to a session that has shown the key
// of their stories. The page does that by itself, and nobody should ever notice.

test.use({ actionTimeout: 10_000 });

/** What the page asks for and the server answers, apart from signing in. */
function watch(page: Page) {
  const refused: string[] = [];
  const served: string[] = [];
  page.on("response", (response) => {
    const { pathname } = new URL(response.url());
    if (!pathname.startsWith("/api/") || pathname.startsWith("/api/auth/")) return;
    (response.status() === 403 ? refused : served).push(pathname);
  });
  return { refused, served };
}

const SHOW = "**/api/auth/vault/show";
const title = (page: Page) => page.getByRole("textbox", { name: "Title" });

async function writeStory(page: Page, name: string) {
  await page.goto("/#/");
  await page.getByRole("link", { name: "Write my own" }).click();
  await page.getByLabel("What it is called").fill(name);
  await page.getByRole("button", { name: "Add a persona" }).click();
  const adding = page.getByRole("dialog", { name: "Add a persona" });
  await adding.getByLabel("Name").fill("Sam");
  await adding.getByRole("button", { name: "Add", exact: true }).click();
  await expect(adding).toHaveCount(0);
  await button(page, "Set it up first").click();
  await expect(title(page)).toHaveValue(name);
}

/** What somebody else's browser finds, once they have signed in and unlocked. */
async function findsElsewhere(page: Page, email: string, name: string) {
  const context = await page.context().browser()!.newContext();
  const other = await context.newPage();
  await signIn(other, email);
  await inside(other);
  await expect(other.getByText(name).first()).toBeVisible();
  await context.close();
}

test("the server refuses nothing after joining, nor after a reload", async ({ page }) => {
  const seen = watch(page);
  const { email } = await join(page);
  await writeStory(page, "The Long Ferry");
  await page.goto("/#/");
  await page.reload();
  await inside(page);
  await expect(page.getByText("The Long Ferry").first()).toBeVisible();
  await page.goto("/#/library/publish");
  await expect.poll(() => seen.served).toContain("/api/library/mine");
  expect(seen.served).toContain("/api/relay/models");
  expect(seen.served).toContain("/api/records/changes");
  expect(seen.refused).toEqual([]);
  await findsElsewhere(page, email, "The Long Ferry");
});

test("a passkey that opens nothing and then the password", async ({ page }) => {
  await pretendDevice(page, { opens: false });
  await join(page);
  await openSecurity(page);
  await button(page, "Add a passkey").click();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await button(page, "Make a passkey").click();
  await button(page, "Try the passkey").click();
  await button(page, "Done").click();
  await leave(page, "Sign out");
  await expect(heading(page, "Sign in")).toBeVisible();
  const seen = watch(page);
  await button(page, "Use a passkey").click();
  await expect(page.getByText("Your passkey signed you in, but it can't open")).toBeVisible();
  // Nothing of theirs is asked for before their stories are open.
  expect([...seen.served, ...seen.refused]).toEqual([]);
  await password(page).fill(PASSWORD);
  await button(page, "Unlock").click();
  await inside(page);
  await expect.poll(() => seen.served).toContain("/api/relay/models");
  await expect.poll(() => seen.served).toContain("/api/records/changes");
  expect(seen.refused).toEqual([]);
});

test("after a time without a connection everything is sent, and nothing refused", async ({ page }) => {
  test.slow();
  const { email } = await join(page);
  await writeStory(page, "The Late Ferry");
  const seen = watch(page);
  await page.context().setOffline(true);
  await title(page).fill("The Very Late Ferry");
  await title(page).blur();
  await page.goto("/#/");
  await expect(page.getByText("The Very Late Ferry").first()).toBeVisible();
  await expect(page.getByText("No connection.", { exact: false }).first()).toBeVisible();
  // Left before the connection is back. Otherwise this page could still send the change,
  // and be gone before the answer.
  await page.goto("about:blank");
  await page.context().setOffline(false);
  await page.goto("/#/");
  await inside(page);
  await expect(page.getByText("The Very Late Ferry").first()).toBeVisible();
  await expect.poll(() => seen.served).toContain("/api/records/batch");
  expect(seen.refused).toEqual([]);
  await findsElsewhere(page, email, "The Very Late Ferry");
});

test("a page from before the server asked for this goes on, also after a reload", async ({ page }) => {
  const { email } = await join(page);
  await writeStory(page, "The Old Ferry");
  const account = (await (await page.request.get("/api/auth/session")).json()) as { user: string };
  // As in a session whose browser has never shown a key.
  const forget = () => {
    const database = openDatabase();
    const user = Buffer.from(account.user.replaceAll("-", ""), "hex");
    const { changes } = database
      .prepare("DELETE FROM shown_vaults WHERE session_id IN (SELECT id FROM sessions WHERE user_id = ?)")
      .run(user);
    database.close();
    expect(Number(changes)).toBeGreaterThan(0);
  };
  forget();
  const shown = page.waitForResponse(SHOW);
  await title(page).fill("The Older Ferry");
  await title(page).blur();
  expect((await shown).status()).toBe(204);
  await findsElsewhere(page, email, "The Older Ferry");

  forget();
  // A reload has nothing left that could show the key, so it asks once.
  await page.reload();
  await expect(heading(page, "Welcome back")).toBeVisible();
  const seen = watch(page);
  await password(page).fill(PASSWORD);
  await button(page, "Unlock").click();
  await inside(page);
  await page.goto("/#/library/publish");
  await expect.poll(() => seen.served).toContain("/api/library/mine");
  expect(seen.refused).toEqual([]);
  await page.goto("/#/");
  await expect(page.getByText("The Older Ferry").first()).toBeVisible();
});
