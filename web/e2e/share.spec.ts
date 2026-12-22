import { createHash, randomUUID } from "node:crypto";
import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

const ORIGIN = "http://localhost:8094";
test.use({ baseURL: ORIGIN, contextOptions: { reducedMotion: "reduce" } });

const dialog = (page: Page) => page.getByRole("dialog");
const tick = (page: Page, name: string | RegExp) => dialog(page).getByRole("checkbox", { name });
const answer = (page: Page, name: "Yes" | "No") => dialog(page).getByRole("radio", { name, exact: true });
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("base64");
const DAY = 86_400;
const today = Math.floor(Date.now() / 1000 / DAY) * DAY;

/** Stands in for the server's part of sharing, until that is in main. */
function pretend() {
  const kept = new Map<string, { id: string; blob?: Buffer; hash: string; token?: string }>();
  const reports: string[] = [];
  const serve = (context: BrowserContext) =>
    context.route("**/api/shares**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace("/api/shares", "");
      const refuse = (status: number, code: string) => route.fulfill({ status, json: { code } });
      const body = request.postDataBuffer() ?? Buffer.alloc(0);
      if (path === "" && request.method() === "GET") {
        return route.fulfill({
          json: [...kept.values()].map(({ id, token }) => ({ id, last_day: today + 7 * DAY, opened: !!token })),
        });
      }
      if (path === "") {
        const one = { id: randomUUID(), blob: body, hash: hash(body) };
        kept.set(request.headers()["x-find-hash"]!, one);
        return route.fulfill({ json: { id: one.id, last_day: today + 7 * DAY } });
      }
      if (path === "/report") {
        if (![...kept.values()].some((one) => one.hash === hash(body.subarray(32)))) {
          return refuse(404, "not_found");
        }
        reports.push(body.subarray(0, 32).toString("base64url"));
        return route.fulfill({ status: 204 });
      }
      const asked = JSON.parse(body.toString()) as { id?: string; find: string; token: string };
      if (path === "/stop") {
        for (const [find, { id }] of kept) if (id === asked.id) kept.delete(find);
        return route.fulfill({ status: 204 });
      }
      const one = kept.get(hash(Buffer.from(asked.find, "base64")));
      if (!one || (one.token && one.token !== asked.token)) return refuse(404, "not_found");
      one.token = asked.token;
      if (path === "/done") {
        one.blob = undefined;
        return route.fulfill({ json: { last_day: today + 90 * DAY } });
      }
      return one.blob ? route.fulfill({ body: one.blob }) : refuse(404, "not_found");
    });
  return { serve, reports };
}

type Server = ReturnType<typeof pretend>;

async function person(browser: Browser, server: Server, options: Parameters<Browser["newContext"]>[0] = {}) {
  const context = await browser.newContext({ reducedMotion: "reduce", ...options });
  await server.serve(context);
  const page = await context.newPage();
  await join(page, someone(), "e2e-story-data");
  return page;
}

async function writeStory(page: Page) {
  await button(page, "Write a story").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Snowed In at the Lantern");
}

async function picture(page: Page, name: string) {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.png` });
}

/** From the open dialog to the link. */
async function finish(page: Page): Promise<string> {
  await button(page, "See what they get").click();
  await expect(dialog(page)).toContainText("Read it over.");
  await button(page, "Make the link").click();
  const field = dialog(page).getByRole("textbox", { name: "The link" });
  await expect(field).toBeVisible();
  const link = await field.inputValue();
  expect(link).toMatch(/^http:\/\/localhost:8094\/#share=[\w-]{43}$/);
  await button(page, "Done").click();
  return link;
}

test("a story is shared, opened by one person, kept and reported", async ({ browser }) => {
  const server = pretend();
  const [here, there] = [await person(browser, server), await person(browser, server)];
  await writeStory(here);
  await button(here, "Share privately").click();
  await expect(tick(here, /^The lorebook/)).toBeChecked();
  await button(here, "See what they get").click();
  await expect(dialog(here)).toContainText("Please answer this one.");
  await expect(answer(here, "Yes")).toBeFocused();
  await expectAccessible(here);
  await answer(here, "No").check();
  const link = await finish(here);

  await there.goto(link);
  await expect(dialog(there)).toContainText("Someone shared something with you");
  expect(there.url()).not.toContain("share");
  await expect(dialog(there)).not.toContainText("Lantern");
  await expectAccessible(there);
  await button(there, "Open it").click();
  await expect(dialog(there)).toContainText("It holds no sexual content.");
  await expect(dialog(there)).not.toContainText("Lantern");
  await expectAccessible(there);
  await button(there, "Show it").click();
  await expect(dialog(there)).toContainText("Snowed In at the Lantern");
  await dialog(there).getByText("Marta Quill", { exact: true }).click();
  await expectAccessible(there);
  await picture(there, "share-received-computer");
  await button(there, "Keep it").click();
  await expect(dialog(there)).toContainText("Pick who you are in this story first.");
  await button(there, "Add a persona").click();
  await there.getByRole("textbox", { name: "Name", exact: true }).fill("Quinn");
  await button(there, "Add").click();
  await button(there, "Keep it").click();
  await expect(there.getByRole("textbox", { name: "Title" })).toHaveValue("Snowed In at the Lantern");
  await expect(there.locator('[data-part="you"]')).toContainText("Quinn");
  await expect(there.locator('[data-part="people"]')).toContainText("Marta Quill");

  // The sender sees that it was opened, and can stop another one.
  await here.goto(`${ORIGIN}/#/collection`);
  await button(here, "Private links").click();
  await expect(dialog(here)).toContainText("Snowed In at the Lantern");
  await expect(dialog(here)).toContainText("Somebody opened it");

  await there.goto(`${ORIGIN}/#/collection`);
  await button(there, "Private links").click();
  await expect(dialog(there)).toContainText("You kept it.");
  await dialog(there).getByRole("button", { name: /^Look at it/ }).click();
  await button(there, "Show it").click();
  await button(there, "Report").click();
  await expect(dialog(there)).toContainText("can probably guess that it was you");
  await button(there, "Send the report").click();
  await expect(dialog(there)).toContainText("You reported this copy.");
  expect(server.reports).toEqual([link.split("=")[1]]);
});

test("what the assistant wrote after reading private things is read over first", async ({ browser }) => {
  const page = await person(browser, pretend());
  await button(page, "Write a story with the assistant").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Snowed In at the Lantern");
  await button(page, "Share privately").click();
  await answer(page, "No").check();
  await button(page, "See what they get").click();
  const make = button(page, "Make the link");
  const read = () => button(page, "I have read it, nothing private is in it");
  await expect(read()).toHaveCount(2);
  await expect(make).toBeDisabled();
  await expectAccessible(page);
  await picture(page, "share-drafted");
  await read().first().click();
  await expect(read()).toHaveCount(1);
  // Not the lorebook: it need not be read if it stays behind.
  await button(page, "Back").click();
  await tick(page, /^The lorebook/).uncheck();
  await button(page, "See what they get").click();
  await expect(read()).toHaveCount(0);
  await expect(make).toBeEnabled();
  await button(page, "Back").click();
  await button(page, "Cancel").click();

  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "Lore" }).check();
  await page.getByRole("combobox", { name: "Lorebook" }).selectOption({ index: 1 });
  await button(page, "Open the lorebook").click();
  await button(page, "Save as a file").click();
  const save = button(page, "Save the file");
  await expect(save).toBeDisabled();
  await expectAccessible(page);
  await read().click();
  await expect(dialog(page)).toContainText("You have read all of it.");
  const download = page.waitForEvent("download");
  await save.click();
  expect((await download).suggestedFilename()).toMatch(/\.json$/);
});

test("sexual content needs an age, which is then kept with the character", async ({ browser }) => {
  const server = pretend();
  const page = await person(browser, server);
  await page.goto("/#/collection");
  const card = { name: "Wren", description: "Keeps the lamps.", personality: "", scenario: "", first_mes: "", mes_example: "" };
  await page
    .locator("input[type=file]")
    .setInputFiles({ name: "wren.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(card)) });
  await button(page, "Done").click();
  const share = async () => {
    await page.getByRole("list", { name: "Characters" }).getByRole("button", { name: "Wren" }).click();
    await button(page, "Share privately").click();
    await answer(page, "Yes").check();
  };
  await share();
  const age = dialog(page).getByRole("textbox", { name: "Wren" });
  await button(page, "See what they get").click();
  await expect(dialog(page)).toContainText("Type an age as a number.");
  await expect(age).toBeFocused();
  await age.fill("17");
  await button(page, "See what they get").click();
  await expect(dialog(page)).toContainText("Somebody in it is under 18.");
  await button(page, "Cancel").click();
  await share();
  // It has one now, so it is not asked again. The character's page changes it.
  await expect(age).toHaveCount(0);
  await button(page, "See what they get").click();
  await expect(dialog(page)).toContainText("Somebody in it is under 18.");
});

test("a link can be pasted, stopped, or broken", async ({ browser }) => {
  const server = pretend();
  const page = await person(browser, server);
  await writeStory(page);
  await button(page, "Share privately").click();
  await answer(page, "No").check();
  const link = await finish(page);
  await page.goto("/#/collection");
  await button(page, "Private links").click();
  await expectAccessible(page);
  await picture(page, "share-links-computer");
  await button(page, "Stop it: Snowed In at the Lantern").click();
  await expect(dialog(page)).toContainText("None. Open a character");
  const paste = dialog(page).getByRole("textbox", { name: "Open a link that somebody sent you" });
  await paste.fill("https://inn.example/#share=short");
  await button(page, "Open").click();
  await expect(dialog(page)).toContainText("This is not a whole private link.");
  await paste.fill(link);
  await button(page, "Open").click();
  await button(page, "Open it").click();
  await expect(dialog(page)).toContainText("This link does not work.");
  await button(page, "Not now").click();
  await expect(dialog(page)).toHaveCount(0);

  // Typed into the address of an open page, and cut off.
  await page.evaluate(() => (location.hash = "share=abc"));
  await expect(dialog(page)).toContainText("This link is not whole");
  expect(page.url()).not.toContain("share");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the screens fit a phone: ${colorScheme}`, async ({ browser }) => {
    const server = pretend();
    const page = await person(browser, server, {
      viewport: sizes.phone,
      colorScheme,
      deviceScaleFactor: process.env.PICTURES ? 2 : 1,
    });
    await writeStory(page);
    await button(page, "Share privately").click();
    await answer(page, "No").check();
    await expectAccessible(page);
    await picture(page, `share-choose-phone-${colorScheme}`);
    await button(page, "See what they get").click();
    await expect(dialog(page)).toContainText("Read it over.");
    await expectAccessible(page);
    await picture(page, `share-look-phone-${colorScheme}`);
    const wide = await page.evaluate(() => {
      const it = document.querySelector("dialog[open] .body")!;
      return it.scrollWidth - it.clientWidth;
    });
    expect(wide).toBeLessThanOrEqual(0);
    await button(page, "Make the link").click();
    await expect(dialog(page)).toContainText("Your link is ready");
    await expectAccessible(page);
    await picture(page, `share-link-phone-${colorScheme}`);
  });
}
