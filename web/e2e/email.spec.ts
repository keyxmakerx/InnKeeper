import { expect, type Page, test } from "@playwright/test";
import {
  agree as agreeToTerms,
  button,
  finish,
  heading,
  inside,
  join,
  leave,
  openDatabase,
  openSecurity,
  PASSWORD,
  password,
  pretendDevice,
  press,
  shownCode,
  signIn,
  someone,
  totp,
} from "./account/people";
import { setUp } from "./account/desk";
import { Post } from "./account/post";
import { expectAccessible, sizes } from "./gallery/checks";

// A server of its own, because an inn has only one mail server.
const DATA = "e2e-email-data";
test.use({
  baseURL: "http://localhost:8097",
  actionTimeout: 10_000,
  contextOptions: { reducedMotion: "reduce" },
});

const NEW = "eleven copper kettles behind the orchard";

/** Playwright runs one file in order, so the tests can share it. */
let post: Post;
test.beforeAll(async () => {
  post = await Post.open(DATA);
});
test.afterAll(() => post.close());

/** The page shows the address and changes nothing before they agree. */
async function agree(page: Page, email: string) {
  await expect(heading(page, "Is this your email address?")).toBeVisible();
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  await button(page, "Yes, it is mine").click();
  await expect(heading(page, "Your email address is confirmed")).toBeVisible();
}

/** Joins, and opens the link that comes on its own. */
async function joinConfirmed(page: Page) {
  const person = await join(page, undefined, DATA);
  await page.goto(await post.link(person.email, "confirm-email"));
  await agree(page, person.email);
  expect(new URL(page.url()).hash).toBe("");
  await button(page, "Go on").click();
  await inside(page);
  return person;
}

/** From the sign-in page to a new password. */
async function reset(page: Page, email: string) {
  await expect(heading(page, "Sign in")).toBeVisible();
  await button(page, "I forgot my password").click();
  await page.getByLabel("Email").fill(email);
  await button(page, "Send me a link").click();
  await expect(heading(page, "Look in your mailbox")).toBeVisible();
  await page.goto(await post.link(email, "reset"));
  await expect(heading(page, "Choose a new password")).toBeVisible();
  // So that a password manager saves it for the right account.
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await page.getByLabel("New password", { exact: true }).fill(NEW);
}

const codeField = (page: Page) => page.getByLabel("Code", { exact: true });
const setPassword = (page: Page) => button(page, "Set password").click();
const locked = (page: Page) => expect(heading(page, "Open your stories")).toBeVisible();
const told = (page: Page) => page.getByText("Your password was reset with a link");

test("after a reset, the recovery code opens the stories and the new password does from then on", async ({
  page,
}) => {
  const { email, code } = await joinConfirmed(page);
  await leave(page, "Sign out");
  await reset(page, email);
  const sent: string[] = [];
  page.on("request", (request) => sent.push(request.postData() ?? ""));
  await setPassword(page);
  await locked(page);
  await page.getByLabel("Recovery code").fill(code);
  await button(page, "Unlock").click();
  await inside(page);
  for (const body of sent) {
    expect(body).not.toContain(NEW);
    expect(body).not.toContain(code);
  }
  await expect(told(page)).toBeVisible();
  await button(page, "I have read this").click();
  await expect(told(page)).toBeHidden();

  await leave(page, "Sign out");
  await expect(heading(page, "Sign in")).toBeVisible();
  await signIn(page, email, NEW);
  await inside(page);
  // Whoever did the reset may have read it first, so each sign-in shows it again.
  await expect(told(page)).toBeVisible();
});

test("after a reset, the password from before opens the stories, also after a reload", async ({
  page,
}) => {
  const { email } = await joinConfirmed(page);
  await leave(page, "Sign out");
  await reset(page, email);
  await setPassword(page);
  await locked(page);
  await page.reload();
  await expect(heading(page, "Welcome back")).toBeVisible();
  await password(page).fill(NEW);
  await button(page, "Unlock").click();
  await locked(page);
  await press(page, "The password from before");
  await page.getByLabel("Password from before", { exact: true }).fill("seven lanterns over the willow bridge");
  await button(page, "Unlock").click();
  await expect(page.getByText("That is not the password")).toBeVisible();
  await page.getByLabel("Password from before", { exact: true }).fill(PASSWORD);
  await button(page, "Unlock").click();
  await inside(page);
  await leave(page, "Lock");
  await password(page).fill(NEW);
  await button(page, "Unlock").click();
  await inside(page);
});

test("after a reset, a passkey opens the stories", async ({ page }) => {
  await pretendDevice(page);
  const { email } = await joinConfirmed(page);
  await openSecurity(page);
  await button(page, "Add a passkey").click();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await button(page, "Make a passkey").click();
  await button(page, "Try the passkey").click();
  await expect(page.getByText("Three ways open your stories.")).toBeVisible();
  await leave(page, "Sign out");
  await reset(page, email);
  await setPassword(page);
  await locked(page);
  await button(page, "Use a passkey").click();
  await inside(page);
  await leave(page, "Lock");
  await password(page).fill(NEW);
  await button(page, "Unlock").click();
  await inside(page);
});

test("someone who lost everything starts fresh, and other devices ask about it", async ({
  browser,
}) => {
  const page = await browser.newPage();
  const { email } = await joinConfirmed(page);
  const other = await browser.newPage();
  await signIn(other, email);
  await inside(other);
  await leave(other, "Sign out");
  await expect(heading(other, "Sign in")).toBeVisible();

  await leave(page, "Sign out");
  await reset(page, email);
  await setPassword(page);
  await locked(page);
  await press(page, "I have none of these");
  await button(page, "Start fresh").click();
  const dialog = page.getByRole("dialog");
  await expect(button(page, "Start fresh").last()).toBeDisabled();
  await dialog.getByLabel("Type start fresh to go on").fill("Start fresh");
  await dialog.getByRole("button", { name: "Start fresh" }).click();
  await page.getByLabel("I have saved this code").check();
  await button(page, "Lock everything and begin again").click();
  await inside(page);
  await expect(page.getByText("Your account was started fresh")).toBeVisible();
  await page.reload();
  await inside(page);

  await signIn(other, email, NEW);
  await expect(heading(other, "Your account has changed")).toBeVisible();
  await button(other, "I did that").click();
  await expect(heading(other, "Welcome back")).toBeVisible();
  await password(other).fill(NEW);
  await button(other, "Unlock").click();
  await inside(other);
});

test("starting fresh survives an answer that gets lost", async ({ page }) => {
  await join(page, undefined, DATA);
  await openSecurity(page);
  await press(page, "Start fresh");
  await button(page, "Start fresh").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("You still have 2 ways in")).toBeVisible();
  await dialog.getByLabel("Type start fresh to go on").fill("start fresh");
  await dialog.getByRole("button", { name: "Start fresh" }).click();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEW);
  await button(page, "Next: your new recovery code").click();
  await page.getByLabel("I have saved this code").check();
  const code = await shownCode(page);
  expect(code).toMatch(/^\w{4}(-\w+)+$/);

  // Time runs out first.
  await page.route("**/start-fresh", (route) =>
    route.fulfill({ status: 403, json: { code: "confirm_needed" } }),
  );
  await button(page, "Lock everything and begin again").click();
  await expect(page.getByText("Show again that it is you.")).toBeVisible();
  await page.unroute("**/start-fresh");
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await page.route("**/start-fresh", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await button(page, "Lock everything and begin again").click();
  await expect(page.getByText("Your account was started fresh")).toBeVisible();
  await page.reload();
  await inside(page);
});

test("a passkey alone can start fresh", async ({ page }) => {
  await pretendDevice(page);
  await join(page, undefined, DATA);
  await openSecurity(page);
  await button(page, "Add a passkey").click();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await button(page, "Make a passkey").click();
  await button(page, "Try the passkey").click();
  await expect(page.getByText("Three ways open your stories.")).toBeVisible();
  await press(page, "Password");
  await button(page, "Go on without a password").click();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await button(page, "Remove password").click();
  await expect(page.getByText("Your password is removed")).toBeVisible();

  await press(page, "Start fresh");
  await button(page, "Start fresh").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Type start fresh to go on").fill("start fresh");
  await dialog.getByRole("button", { name: "Start fresh" }).click();
  await expect(page.getByLabel("New password", { exact: true })).toBeHidden();
  await button(page, "Next: your new recovery code").click();
  await page.getByLabel("I have saved this code").check();
  await button(page, "Lock everything and begin again").click();
  await expect(page.getByText("Your account was started fresh")).toBeVisible();
  await leave(page, "Lock");
  await button(page, "Use a passkey").click();
  await inside(page);
});

test("a reset asks for the code of someone who uses codes", async ({ page }) => {
  const { email, code } = await joinConfirmed(page);
  await openSecurity(page);
  await page.getByLabel("Ask for a code from my phone too").check();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await button(page, "Next: scan a code").click();
  const secret = await page.locator("form code").innerText();
  await codeField(page).fill(totp(secret));
  await button(page, "Turn codes on").click();
  await page.getByLabel("I have saved these codes").check();
  await button(page, "Done").click();
  await leave(page, "Sign out");
  await reset(page, email);
  await codeField(page).fill("123456");
  await setPassword(page);
  await expect(page.getByText("That code isn't right")).toBeVisible();
  await codeField(page).fill(totp(secret, 1));
  await setPassword(page);
  await locked(page);
  await page.getByLabel("Recovery code").fill(code);
  await button(page, "Unlock").click();
  await inside(page);
});

test("a new address counts once its link is opened, and by its owner only", async ({ browser }) => {
  const page = await browser.newPage();
  const { email } = await joinConfirmed(page);
  const next = someone();
  await openSecurity(page);
  await press(page, "Email");
  await page.getByLabel("New address").fill(next);
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await button(page, "Send a link to confirm it").click();
  await expect(page.getByText(`A link is on its way to ${next}`)).toBeVisible();
  const link = await post.link(next, "confirm-email");

  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(link);
  await expect(stranger.getByText("only in the browser where you asked for it")).toBeVisible();
  const { email: other } = await join(
    await (await browser.newContext()).newPage(),
    undefined,
    DATA,
  );
  await stranger.getByLabel("Email").fill(other);
  await password(stranger).fill(PASSWORD);
  await button(stranger, "Sign in").click();
  await expect(heading(stranger, "This link did not work")).toBeVisible();

  await page.goto(link);
  await agree(page, next);
  await button(page, "Go on").click();
  await expect(page.getByText("Your account uses another email address now")).toBeVisible();
  await button(page, "I have read this").click();
  await expect(page.getByText("Your account uses another email address now")).toBeHidden();
  await openSecurity(page);
  await press(page, "What happened to your account");
  await expect(page.getByText("Your account uses another email address now")).toBeVisible();
  await leave(page, "Sign out");
  await expect(heading(page, "Sign in")).toBeVisible();
  await signIn(page, email);
  await expect(page.getByText("That email and password don't match")).toBeVisible();
  await signIn(page, next);
  await inside(page);
});

test("resets can be switched off, and then no link comes", async ({ page }) => {
  const { email } = await joinConfirmed(page);
  await openSecurity(page);
  const allowed = page.getByLabel("Let me set a new password with a link");
  await expect(allowed).toBeChecked();
  await allowed.uncheck();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await button(page, "Turn links off").click();
  await expect(page.getByText("Links for a new password are off")).toBeVisible();
  await expect(allowed).not.toBeChecked();
  await leave(page, "Sign out");
  await expect(heading(page, "Sign in")).toBeVisible();
  await button(page, "I forgot my password").click();
  await page.getByLabel("Email").fill(email);
  await button(page, "Send me a link").click();
  await expect(heading(page, "Look in your mailbox")).toBeVisible();
  await expect(post.link(email, "reset")).rejects.toThrow("No letter came");
});

test("the switch for resets says when no reset can arrive", async ({ page }) => {
  await join(page, undefined, DATA);
  await openSecurity(page);
  await expect(page.getByText("Your address is not confirmed yet")).toBeVisible();
  const session = (await (await page.request.get("/api/auth/session")).json()) as object;
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({ json: { ...session, sends_email: false } }),
  );
  await page.reload();
  await expect(page.getByLabel("Let me set a new password with a link")).toBeChecked();
  await expect(page.getByText("This server cannot send email")).toBeVisible();
  const section = page.getByRole("region", { name: "If you cannot get in" });
  if (process.env.PICTURES) await section.screenshot({ path: `${process.env.PICTURES}/no-email.png` });
});

test("a dead link and a server without email are explained", async ({ page }) => {
  await page.goto("/reset#nothing");
  await expect(heading(page, "This link no longer works")).toBeVisible();
  await button(page, "Go on").click();
  await button(page, "I forgot my password").click();
  await page.route("**/reset/request", (route) =>
    route.fulfill({ status: 404, json: { code: "not_found" } }),
  );
  await page.getByLabel("Email").fill("sam@inn.example");
  await button(page, "Send me a link").click();
  await expect(heading(page, "Ask whoever runs this server")).toBeVisible();
  await expect(page.getByText("This server can't send email")).toBeVisible();
  await expect(page.getByText("Have your recovery code ready")).toBeVisible();
  await button(page, "Back").click();
  await expect(heading(page, "Sign in")).toBeVisible();
});

test("whoever has not confirmed their address hears of it once", async ({ page }) => {
  const reminder = page.getByText("Your email address is not confirmed yet");
  // The link is asked for once they are in. A reload before that would stop it.
  const asked = page.waitForResponse("**/email/start");
  const { email } = await join(page, undefined, DATA);
  await expect(reminder).toBeVisible();
  await asked;
  await page.reload();
  await expect(reminder).toBeVisible();
  await button(page, "Not now").click();
  await expect(reminder).toBeHidden();
  await page.reload();
  await inside(page);
  await expect(heading(page, "Your stories")).toBeVisible();
  await expect(reminder).toBeHidden();

  // On another device they do, until the address is confirmed.
  const other = await (await page.context().browser()!.newContext()).newPage();
  await signIn(other, email);
  const again = other.getByText("Your email address is not confirmed yet");
  await expect(again).toBeVisible();
  await page.goto(await post.link(email, "confirm-email"));
  await agree(page, email);
  await other.reload();
  await inside(other);
  await expect(heading(other, "Your stories")).toBeVisible();
  await expect(again).toBeHidden();
  await other.context().close();
});

test("locked stories are named before an address that is not confirmed", async ({ page }) => {
  await join(page, undefined, DATA);
  const reminder = page.getByText("Your email address is not confirmed yet");
  await expect(reminder).toBeVisible();
  await page.getByRole("link", { name: "Write my own" }).click();
  await page.getByLabel("What it is called").fill("The lamp in the mill");
  await page.getByRole("button", { name: "Add a persona" }).click();
  const persona = page.getByRole("dialog", { name: "Add a persona" });
  await persona.getByLabel("Name").fill("Sam");
  await persona.getByRole("button", { name: "Add", exact: true }).click();
  await button(page, "Set it up first").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("The lamp in the mill");

  await openSecurity(page);
  await press(page, "Start fresh");
  await button(page, "Start fresh").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Type start fresh to go on").fill("start fresh");
  await dialog.getByRole("button", { name: "Start fresh" }).click();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEW);
  await button(page, "Next: your new recovery code").click();
  await page.getByLabel("I have saved this code").check();
  await button(page, "Lock everything and begin again").click();
  await expect(page.getByText("Your account was started fresh")).toBeVisible();
  await page.goto("/#/");
  await expect(page.getByText("Your stories from before are still here, locked")).toBeVisible();
  await expect(reminder).toBeHidden();
});

test("a reset link warns someone whose stories are open right here", async ({ page }) => {
  const { email } = await joinConfirmed(page);
  const other = await (page.context().browser()!).newPage();
  await other.goto("/");
  await button(other, "I forgot my password").click();
  await other.getByLabel("Email").fill(email);
  await button(other, "Send me a link").click();
  await page.goto(await post.link(email, "reset"));
  await expect(page.getByText("Your stories are open in this browser")).toBeVisible();
  await button(page, "Cancel").click();
  await inside(page);
});

/** The same page on each size and in each colour, for the eye and for screen readers. */
async function looks(page: Page, name: string) {
  for (const [size, viewport] of Object.entries(sizes)) {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme });
      await expectAccessible(page);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(wide).toBeLessThanOrEqual(0);
      const folder = process.env.PICTURES;
      if (folder) await page.screenshot({ path: `${folder}/${name}-${size}-${colorScheme}.png`, fullPage: true });
    }
  }
}

test("a stranger signs up without the shared AI, until an admin makes them a member", async ({
  browser,
  page,
}) => {
  test.slow();
  // A run that stopped halfway leaves its choices behind. Only the invites that were sent
  // by email: other tests are joining on this server with theirs.
  const database = openDatabase(DATA);
  database.exec(`UPDATE joining SET open = 0; UPDATE users SET visitor = 0;
    DELETE FROM invites WHERE email IS NOT NULL`);
  database.close();
  const desk = await (await browser.newContext()).newPage();
  await setUp(desk, DATA);
  const invited = await join(page, undefined, DATA);
  await leave(page, "Sign out");
  await expect(page.getByText("You need an invite")).toBeVisible();
  await expect(button(page, "Make an account")).toHaveCount(0);

  await desk.getByRole("link", { name: "Sign-up" }).click();
  const open = desk.getByLabel("Anyone can sign up");
  await expect(open).not.toBeChecked();
  // What was typed and not saved yet outlives the switch, and is not saved by it.
  const places = desk.getByLabel("How many visitors at most");
  await places.fill("12");
  await open.check();
  await expect(desk.getByText("Anyone can sign up now.")).toBeVisible();
  await expect(places).toHaveValue("12");
  await places.fill("50");
  await expect(desk.getByText("0 of 50 places for visitors are taken.")).toBeVisible();
  await expect(desk.getByText("Anyone can sign up now.")).toBeHidden({ timeout: 15_000 });
  // Another admin has closed it since. Saving something else here must not open it.
  const closed = openDatabase(DATA);
  closed.exec("UPDATE joining SET open = 0");
  closed.close();
  await desk.getByRole("form", { name: "Visitors" }).getByRole("button", { name: "Save" }).click();
  await expect(desk.getByText("Saved. It counts from now on")).toBeVisible();
  await expect(open).not.toBeChecked();
  await open.check();
  await expect(open).toBeEnabled();
  await expect(open).toBeChecked();
  await expect(desk.getByText("Saved. It counts from now on")).toBeHidden({ timeout: 15_000 });
  await expect(desk.getByText("Anyone can sign up now.")).toBeHidden({ timeout: 15_000 });
  await looks(desk, "sign-up");

  await page.goto("/");
  await expect(button(page, "Make an account")).toBeVisible();
  await looks(page, "sign-in");
  await button(page, "Make an account").click();
  await expect(page.getByText("You bring your own AI")).toBeVisible();
  await looks(page, "ask");
  const email = someone();
  await page.getByLabel("Email").fill(email);
  await button(page, "Send me a link").click();
  await expect(heading(page, "Look in your mailbox")).toBeVisible();
  await page.goto(await post.link(email, "join"));
  await agreeToTerms(page);
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await expect(page.getByLabel("Email")).not.toBeEditable();
  await password(page).fill(PASSWORD);
  await button(page, "Next: your recovery code").click();
  await finish(page);
  await inside(page);
  const shared = () =>
    page.evaluate(async () => {
      const usage = await fetch("/api/relay/usage");
      const ask = await fetch("/api/relay/chat", { method: "POST" });
      return [usage.status, ask.status];
    });
  expect(await shared()).toEqual([200, 403]);

  await desk.getByRole("navigation").getByRole("link", { name: "People" }).click();
  const rows = desk.getByRole("list", { name: "People" }).getByRole("listitem");
  const theirs = rows.filter({ hasText: email });
  await expect(theirs).toContainText("Visitor");
  await expect(rows.filter({ hasText: invited.email })).not.toContainText("Visitor");
  await looks(desk, "people");
  await theirs.getByRole("button").click();
  const dialog = desk.getByRole("dialog", { name: email });
  await expect(dialog.getByText("They cannot use it, like other visitors.")).toBeVisible();
  await looks(desk, "visitor");
  await button(desk, "Make them a member").click();
  await expect(theirs).not.toContainText("Visitor");
  const [, status] = await shared();
  expect(status).not.toBe(403);

  await desk.getByRole("link", { name: "Sign-up" }).click();
  await open.uncheck();
  await expect(desk.getByText("People join only with an invite now.")).toBeVisible();
  await desk.context().close();
});

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`resets are easy to use: ${size}, ${colorScheme}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, colorScheme });
      const page = await context.newPage();
      const check = async (name: string) => {
        await expectAccessible(page);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(wide).toBeLessThanOrEqual(0);
        if (process.env.PICTURES) {
          const path = `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png`;
          await page.screenshot({ path, fullPage: true });
        }
      };
      const { email } = await joinConfirmed(page);
      await openSecurity(page);
      await press(page, "Email");
      await check("email");
      await leave(page, "Sign out");
      await reset(page, email);
      await check("reset");
      await setPassword(page);
      await locked(page);
      await check("other-ways");
      await press(page, "I have none of these");
      await button(page, "Start fresh").click();
      await page.getByRole("dialog").getByLabel("Type start fresh to go on").fill("start fresh");
      await check("start-fresh");
      await page.getByRole("dialog").getByRole("button", { name: "Start fresh" }).click();
      await expect(page.getByLabel("I have saved this code")).toBeVisible();
      await check("fresh-code");
      await page.getByLabel("I have saved this code").check();
      await button(page, "Lock everything and begin again").click();
      await expect(page.getByText("Your account was started fresh")).toBeVisible();
      await check("news");
      await context.close();
    });
  }
}
