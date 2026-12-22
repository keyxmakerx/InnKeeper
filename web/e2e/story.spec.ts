import { resolve } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { button, inside, join, password, signIn, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const row = (page: Page, name: string) =>
  page.locator("button[data-row]").filter({ hasText: name }).first();
const nameField = (page: Page) => page.getByRole("textbox", { name: "Name", exact: true });
const saved = (page: Page) => expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

/** When the server has taken a change that is made from now on. */
const sent = (page: Page) =>
  page.waitForResponse((answer) => {
    const asked = answer.request();
    return answer.url().includes("/api/records") && asked.method() !== "GET" && answer.ok();
  });

/** Signs up and opens the page of a new story. */
async function write(page: Page, story = "Write a story") {
  const { email } = await join(page, someone(), "e2e-story-data");
  await button(page, story).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Snowed In at the Lantern");
  return email;
}

test("a change is saved by itself, stays after a reload and can be undone", async ({ page }) => {
  await write(page);
  const problems: string[] = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(error.message));
  await row(page, "Marta Quill").click();
  const kept = sent(page);
  await nameField(page).fill("Marta of the Lantern");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(row(page, "Marta of the Lantern")).toBeFocused();
  await kept;

  await page.reload();
  await row(page, "Marta of the Lantern").click();
  await nameField(page).fill("Nobody");
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(nameField(page)).toHaveValue("Marta of the Lantern");
  expect(problems).toEqual([]);
});

test("someone new, a place and an event are added and changed", async ({ page }) => {
  await write(page);
  await button(page, "New person").click();
  await nameField(page).fill("Tobias Fenn");
  await page.getByRole("radio", { name: "Nearby" }).check();
  // They move to another list, and stay open there.
  await expect(nameField(page)).toHaveValue("Tobias Fenn");
  await button(page, "Done").click();
  await expect(row(page, "Tobias Fenn")).toBeVisible();

  await button(page, "New event").click();
  await nameField(page).fill("The mice strike");
  await button(page, "Done").click();
  const use = page.getByRole("switch", { name: "Use The mice strike" });
  const kept = sent(page);
  await use.uncheck();
  await kept;
  await page.reload();
  await expect(use).not.toBeChecked();
});

test("a blank name is not saved, and the page says why", async ({ page }) => {
  await write(page);
  await row(page, "Marta Quill").click();
  await nameField(page).fill("");
  await expect(page.getByText("It needs a name first.")).toBeVisible();
  await nameField(page).fill("Marta");
  await expect(page.getByText("It needs a name first.")).toHaveCount(0);
});

test("a picture is drawn anew, saved and shown", async ({ page }) => {
  await write(page);
  await row(page, "Marta Quill").click();
  const asked = page.waitForEvent("filechooser");
  await button(page, "Choose a picture").click();
  await (await asked).setFiles(resolve(import.meta.dirname, "gallery/art/wren.webp"));
  const portrait = page.locator("[data-open] img").first();
  await expect(portrait).toHaveAttribute("src", /^blob:/);
  expect(await portrait.evaluate((it: HTMLImageElement) => it.decode().then(() => it.naturalWidth))).toBeGreaterThan(0);
});

test("without an answer from the server the page says so and keeps the change", async ({ page, context }) => {
  await write(page);
  await saved(page);
  await context.route("**/api/records/**", (route) => route.abort());
  await page.getByRole("textbox", { name: "Title" }).fill("Kept here");
  await expect(page.getByText("No connection.")).toBeVisible();
  await expect(page.getByText("Kept on this device").first()).toBeVisible({ timeout: 10_000 });
  await context.unroute("**/api/records/**");
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await saved(page);
  await expect(page.getByText("No connection.")).toHaveCount(0);
});

test("two browsers change the same character, and neither version is lost", async ({ browser }) => {
  const [here, there] = [await (await browser.newContext()).newPage(), await (await browser.newContext()).newPage()];
  const email = await write(here);
  await here.waitForLoadState("networkidle");
  await there.goto("http://localhost:8094/");
  await signIn(there, email);
  await inside(there);
  await there.goto(here.url());
  await row(there, "Marta Quill").click();
  await row(here, "Marta Quill").click();
  await there.context().route("**/api/records/**", (route) => route.abort());
  await nameField(there).fill("Marta there");
  const kept = sent(here);
  await nameField(here).fill("Marta here");
  await kept;
  await there.waitForTimeout(700);
  await there.context().unroute("**/api/records/**");
  await there.evaluate(() => dispatchEvent(new Event("online")));
  await expect(there.getByText("was changed on two devices")).toBeVisible();
  await button(there, "Use the other one").click();
  await expect(nameField(there)).toHaveValue("Marta here");
  await expect(there.getByText("was changed on two devices")).toHaveCount(0);
});

test("locking takes the story off the screen", async ({ page, context }) => {
  await write(page);
  const settings = await context.newPage();
  await settings.goto("http://localhost:8094/#/settings");
  await button(settings, "Lock").click();
  await expect(password(page)).toBeVisible();
  await expect(page.getByText("Marta Quill")).toHaveCount(0);
});

test("a story that is not there says so", async ({ page }) => {
  await join(page, someone(), "e2e-story-data");
  await page.goto("/#/story/aaaaaaaa-0000-4000-8000-000000000001/write");
  await expect(page.getByRole("heading", { name: "This story is gone" })).toBeVisible();
});

test("150 people on a phone", async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: sizes.phone })).newPage();
  await write(page, "Write a crowded story");
  await page.getByRole("button", { name: /^Nearby/ }).click();
  await row(page, "Guest 150").scrollIntoViewIfNeeded();
  await row(page, "Guest 150").click();
  await expect(nameField(page)).toHaveValue("Guest 150");
  await nameField(page).press("End");
  await nameField(page).pressSequentially(" stays", { delay: 20 });
  await expect(nameField(page)).toHaveValue("Guest 150 stays");
  await page.getByRole("searchbox").fill("guest 77");
  await expect(page.getByText("1 found on this page")).toBeVisible();
});

async function lookAt(browser: Browser, size: keyof typeof sizes, colorScheme: "light" | "dark") {
  const context = await browser.newContext({
    viewport: sizes[size],
    colorScheme,
    reducedMotion: "reduce",
    deviceScaleFactor: process.env.PICTURES ? 2 : 1,
  });
  const page = await context.newPage();
  const picture = async (name: string) => {
    if (process.env.PICTURES) {
      await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
    }
  };
  await write(page);
  await expectAccessible(page);
  await picture("front");
  for (const name of ["Marta Quill", "Robin"]) {
    await row(page, name).click();
    await expect(nameField(page)).toHaveValue(name);
    await expectAccessible(page);
    await picture(name.split(" ")[0]!);
    await button(page, "Done").click();
  }
  for (const [name, at] of [["Events", "events"], ["Narrator", "narrator"], ["How it writes", "writes"]] as const) {
    await page.locator(`[data-part="${at}"]`).scrollIntoViewIfNeeded();
    await picture(name);
  }
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
  await context.close();
}

for (const size of ["computer", "phone"] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`the page is easy to use: ${size}, ${colorScheme}`, ({ browser }) =>
      lookAt(browser, size, colorScheme));
  }
}
