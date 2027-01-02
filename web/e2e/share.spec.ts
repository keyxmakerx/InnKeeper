import { type Browser, expect, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { cutOff, expectAccessible, sizes } from "./gallery/checks";

const ORIGIN = "http://localhost:8094";
test.use({ baseURL: ORIGIN, contextOptions: { reducedMotion: "reduce" } });

const main = (page: Page) => page.getByRole("main");
const dialog = (page: Page) => page.getByRole("dialog");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const answer = (page: Page, name: "Yes" | "No") => page.getByRole("radio", { name, exact: true });

async function person(browser: Browser, options: Parameters<Browser["newContext"]>[0] = {}) {
  const context = await browser.newContext({
    reducedMotion: "reduce",
    permissions: ["clipboard-read", "clipboard-write"],
    ...options,
  });
  const page = await context.newPage();
  await join(page, someone(), "e2e-story-data");
  return page;
}

async function writeStory(page: Page, how = "Write a story") {
  await button(page, how).click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Snowed In at the Lantern");
}

async function picture(page: Page, name: string) {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.png` });
}

/** From the first page to the link. */
async function finish(page: Page): Promise<string> {
  await button(page, "Look it over").click();
  await expect(heading(page, "This is what they get")).toBeFocused();
  await button(page, "Make the link").click();
  await expect(heading(page, "Pass this on")).toBeFocused();
  await button(page, "Copy link").click();
  await expect(button(page, "Copied")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/^http:\/\/localhost:8094\/#share=[\w-]{43}$/);
  // Whoever looks on cannot use what is on the screen.
  await expect(main(page)).not.toContainText(link.split("=")[1]!);
  return link;
}

test("a story is shared, opened by one person, kept and reported", async ({ browser }) => {
  const [here, there, late] = [await person(browser), await person(browser), await person(browser)];
  await writeStory(here);
  await button(here, "Share privately").click();
  await expect(heading(here, "Share with one person")).toBeVisible();
  await expect(here.getByRole("switch", { name: /^The lorebook/ })).toBeChecked();
  await button(here, "Look it over").click();
  await expect(main(here)).toContainText("Please answer this one.");
  await expect(answer(here, "No")).toBeFocused();
  await expectAccessible(here);
  await answer(here, "No").check();
  const link = await finish(here);
  await expect(main(here)).toContainText("Waiting. Ends on");
  await expectAccessible(here);
  await picture(here, "share-link-computer");

  await there.goto(link);
  await expect(heading(there, "Someone shared something with you")).toBeVisible();
  expect(there.url()).not.toContain("share");
  await expect(main(there)).not.toContainText("Lantern");
  await expectAccessible(there);
  await picture(there, "share-arrived-computer");
  await button(there, "Open it").click();
  await expect(heading(there, "Before you look")).toBeFocused();
  await expect(main(there)).toContainText("Nothing in it is sexual");
  await expect(main(there)).toContainText("A story with 3 characters");
  await expect(main(there)).not.toContainText("Lantern");
  await expectAccessible(there);
  await picture(there, "share-says-computer");
  await button(there, "Show it").click();
  await expect(heading(there, "Snowed In at the Lantern")).toBeFocused();
  await main(there).getByText("Marta Quill", { exact: true }).click();
  await expectAccessible(there);
  await picture(there, "share-received-computer");
  await button(there, "Keep it").click();
  await expect(main(there)).toContainText("Pick who you are in this story first.");
  await button(there, "Add a persona").click();
  await there.getByRole("textbox", { name: "Name", exact: true }).fill("Quinn");
  await button(there, "Add").click();
  await button(there, "Keep it").click();
  await expect(there.getByRole("textbox", { name: "Title" })).toHaveValue("Snowed In at the Lantern");
  await expect(there.locator('[data-part="you"]')).toContainText("Quinn");
  await expect(there.locator('[data-part="people"]')).toContainText("Marta Quill");

  // Nobody else can open it.
  await late.goto(link);
  await button(late, "Open it").click();
  await expect(main(late)).toContainText("This link does not work.");
  await button(late, "Not now").click();
  await expect(heading(late, "Someone shared something with you")).toHaveCount(0);

  // The sender sees that it was opened.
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
  await expect(dialog(there)).toContainText("The sender can probably guess who it was.");
  await expectAccessible(there);
  await expect(button(there, "Send the report")).toBeDisabled();
  await there.getByRole("checkbox", { name: "Send them the copy" }).check();
  await button(there, "Send the report").click();
  await expect(main(there)).toContainText("You reported this copy.");
  await expect(button(there, "Report")).toHaveCount(0);
  await button(there, "Throw it away").click();
  await button(there, "Delete it").click();
  await expect(heading(there, "Yours")).toBeVisible();
});

test("what the assistant wrote after reading private things is read over first", async ({ browser }) => {
  const page = await person(browser);
  await writeStory(page, "Write a story with the assistant");
  await button(page, "Share privately").click();
  await answer(page, "No").check();
  await button(page, "Look it over").click();
  const make = button(page, "Make the link");
  const read = () => button(page, "I have read it, nothing private is in it");
  // Marta, the story itself and the lorebook.
  await expect(read()).toHaveCount(3);
  await expect(make).toBeDisabled();
  await expectAccessible(page);
  await picture(page, "share-drafted");
  await expect(main(page).getByRole("article").nth(1)).toContainText("The door blows shut");
  await read().first().click();
  await expect(read()).toHaveCount(2);
  await read().first().click();
  await expect(read()).toHaveCount(1);
  // Not the lorebook: it need not be read if it stays behind.
  await button(page, "Change something").click();
  await page.getByRole("switch", { name: /^The lorebook/ }).uncheck();
  await button(page, "Look it over").click();
  await expect(read()).toHaveCount(0);
  await expect(make).toBeEnabled();

  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "Lore" }).check();
  await page.getByRole("combobox", { name: "Lorebook" }).selectOption({ index: 1 });
  await button(page, "Open the lorebook").click();
  await button(page, "Share, save or delete").click();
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

test("what changes while something is read over goes along as it is now", async ({ browser }) => {
  const page = await person(browser);
  await writeStory(page, "Write a story with the assistant");
  const other = await page.context().newPage();
  await other.goto(page.url());
  await button(page, "Share privately").click();
  await answer(page, "No").check();
  await button(page, "Look it over").click();
  const read = button(page, "I have read it, nothing private is in it");
  await expect(read).toHaveCount(3);

  const line = "Nobody has crossed the pass since Tuesday.";
  await other.getByRole("textbox", { name: "In a few words" }).fill(line);
  // This saves it first.
  await button(other, "Share privately").click();
  await expect(heading(other, "Share with one person")).toBeVisible();
  await expect(main(page)).not.toContainText(line);
  await read.first().click();
  await expect(read).toHaveCount(2);
  const inside = page.locator("section", { has: page.getByRole("heading", { name: "Everything in it" }) });
  await expect(inside).toContainText(line);
});

test("a copy that fails the check shows nothing, and can be reported or thrown away", async ({ browser }) => {
  const [here, there] = [await person(browser), await person(browser)];
  await writeStory(here);
  await button(here, "Share privately").click();
  await answer(here, "No").check();
  const link = await finish(here);
  await there.route("**/api/shares/open", async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    body[body.length - 1]! ^= 1;
    await route.fulfill({ response, body });
  });
  await there.goto(link);
  await button(there, "Open it").click();
  await expect(heading(there, "This copy cannot be shown")).toBeVisible();
  await expect(main(there)).not.toContainText("Lantern");
  await expectAccessible(there);
  await picture(there, "share-failed-computer");
  await button(there, "Report").click();
  await there.getByRole("checkbox", { name: "Send them the copy" }).check();
  await button(there, "Send the report").click();
  // The server knows only the copy that was really made.
  await expect(dialog(there)).toContainText("This copy can no longer be reported.");
  await button(there, "Cancel").click();

  await there.reload();
  await there.goto(`${ORIGIN}/#/collection`);
  await button(there, "Private links").click();
  await dialog(there).getByRole("button", { name: /^Look at it/ }).click();
  await button(there, "Throw it away").click();
  await button(there, "Delete it").click();
  await expect(heading(there, "Yours")).toBeVisible();
});

test("sexual content needs an age, which is then kept with the character", async ({ browser }) => {
  const page = await person(browser);
  await page.goto("/#/collection");
  const card = { name: "Wren", description: "Keeps the lamps.", personality: "", scenario: "", first_mes: "", mes_example: "" };
  await page
    .locator("input[type=file]")
    .setInputFiles({ name: "wren.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(card)) });
  await button(page, "Done").click();
  const share = async () => {
    await page.getByRole("list", { name: "Characters" }).getByRole("button", { name: "Wren" }).click();
    await button(page, "Share, save or delete").click();
    await page.getByRole("link", { name: "Share privately" }).click();
    await answer(page, "Yes").check();
  };
  await share();
  const age = page.getByRole("textbox", { name: "Age of Wren" });
  for (const typed of ["", "17"]) {
    await age.fill(typed);
    await button(page, "Look it over").click();
    await expect(main(page)).toContainText("Everyone needs an age of 18 or over.");
    await expect(age).toBeFocused();
  }
  await age.fill("31");
  await expectAccessible(page);
  await picture(page, "share-age-computer");
  await button(page, "Look it over").click();
  await expect(heading(page, "This is what they get")).toBeFocused();
  await button(page, "Share with one person").click();
  await page.getByRole("main").getByRole("link", { name: "Yours", exact: true }).click();
  await share();
  await expect(age).toHaveValue("31");
});

test("a story takes its map along, if somebody wants that", async ({ browser }) => {
  test.slow();
  const [here, there] = [await person(browser), await person(browser)];
  const mark = (page: Page, name: string) => main(page).locator("[data-mark]").filter({ hasText: name });
  await writeStory(here);
  const story = here.url();
  await here.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await expect(mark(here, "The Lantern Inn")).toBeVisible();
  await button(here, "Add").click();
  await button(here, "Place").click();
  await here.getByRole("group", { name: "New place", exact: true }).getByRole("button", { name: "Name" }).click();
  await here.getByRole("textbox", { name: "Name", exact: true }).fill("Old Mill");
  await here.keyboard.press("Enter");
  await button(here, "Done").click();
  // Everything is saved before the page is left.
  await expect.poll(() => here.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true })))).toBe(true);
  await here.goto(story);
  await button(here, "Share privately").click();
  await answer(here, "No").check();

  // It says so if the map stays.
  const copy = here.getByRole("complementary", { name: "The copy as it stands" });
  await button(here, "Look it over").click();
  await expect(main(here)).toContainText("The map stays with you");
  await button(here, "Change something").click();
  const goes = here.getByRole("switch", { name: "The map", exact: true });
  await expect(goes).not.toBeChecked();
  await goes.check();
  await expect(here.getByRole("checkbox", { name: "Old Mill" })).toBeChecked();
  await expect(copy).toContainText(/The map, \d+ places/);
  await expectAccessible(here);
  await picture(here, "share-map-choose-computer");
  await here.setViewportSize(sizes.phone);
  await expectAccessible(here);
  expect(await cutOff(here)).toEqual([]);
  await here.getByRole("checkbox", { name: "Old Mill" }).scrollIntoViewIfNeeded();
  await picture(here, "share-map-choose-phone");
  await button(here, "Look it over").click();
  await expect(main(here)).not.toContainText("The map stays with you");
  await main(here).getByText("The map", { exact: true }).click();
  await expect(mark(here, "Old Mill")).toBeVisible();
  await expectAccessible(here);
  await mark(here, "Old Mill").scrollIntoViewIfNeeded();
  await picture(here, "share-map-look-phone");
  await here.setViewportSize(sizes.computer);
  await button(here, "Make the link").click();
  await button(here, "Copy link").click();
  const link = await here.evaluate(() => navigator.clipboard.readText());

  await there.goto(link);
  await button(there, "Open it").click();
  await button(there, "Show it").click();
  await main(there).getByText("The map", { exact: true }).click();
  await expect(mark(there, "Old Mill")).toBeVisible();
  await expectAccessible(there);
  await picture(there, "share-map-received-computer");
  await button(there, "Add a persona").click();
  await there.getByRole("textbox", { name: "Name", exact: true }).fill("Quinn");
  await button(there, "Add").click();
  await button(there, "Keep it").click();
  await expect(there.getByRole("textbox", { name: "Title" })).toHaveValue("Snowed In at the Lantern");
  await there.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await expect(mark(there, "Old Mill")).toBeVisible();
});

test("a link can be pasted, stopped, or broken", async ({ browser }) => {
  const page = await person(browser);
  await writeStory(page);
  await button(page, "Share privately").click();
  await answer(page, "No").check();
  const link = await finish(page);
  await page.goto("/#/collection");
  await button(page, "Private links").click();
  await expect(dialog(page)).toContainText("Waiting. Ends on");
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
  await expect(main(page)).toContainText("This link does not work.");
  await button(page, "Not now").click();
  await expect(heading(page, "Yours")).toBeVisible();

  // Typed into the address of an open page, and cut off.
  await page.evaluate(() => (location.hash = "share=abc"));
  await expect(heading(page, "This link is not whole")).toBeVisible();
  expect(page.url()).not.toContain("share");
  // Going anywhere else puts it aside.
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(heading(page, "Settings")).toBeVisible();
});

test("a link can be stopped where it was made", async ({ browser }) => {
  const page = await person(browser);
  await writeStory(page);
  await button(page, "Share privately").click();
  await answer(page, "No").check();
  await finish(page);
  await button(page, "Stop it").click();
  await expect(main(page)).toContainText("Stopped. The link leads nowhere now.");
  await expect(main(page)).toContainText("None. Open a character");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the screens fit in every look, on a phone and a computer: ${colorScheme}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const options = { viewport: sizes.phone, colorScheme, deviceScaleFactor: process.env.PICTURES ? 2 : 1 };
    const page = await person(browser, options);
    const look = async (page: Page, name: string) => {
      for (const look of ["velvet", "block", "ink"]) {
        for (const [size, box] of [["phone", sizes.phone], ["computer", sizes.computer]] as const) {
          await page.setViewportSize(box);
          await page.evaluate((look) => (document.documentElement.dataset.look = look), look);
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(150);
          const where = `${name}, ${look}, ${size}`;
          expect(await cutOff(page), where).toEqual([]);
          const wide = await main(page).evaluate((it) => it.scrollWidth - it.clientWidth);
          expect(wide, where).toBeLessThanOrEqual(0);
          await expectAccessible(page);
          await picture(page, `share-${name}-${look}-${size}-${colorScheme}`);
        }
      }
      await page.setViewportSize(sizes.phone);
    };
    await writeStory(page);
    await button(page, "Share privately").click();
    await expect(heading(page, "Share with one person")).toBeVisible();
    // The choices come before the copy that they change, also on a phone.
    const [choices, copy] = [page.getByRole("switch").first(), page.getByRole("complementary", { name: "The copy as it stands" })];
    await expect(copy).toBeVisible();
    const top = async (it: typeof copy) => (await it.boundingBox())!.y;
    expect(await top(choices)).toBeLessThan(await top(copy));
    await answer(page, "No").check();
    await look(page, "choose");
    await button(page, "Look it over").click();
    await expect(heading(page, "This is what they get")).toBeVisible();
    // The way back leads one step back, and everything chosen is still there.
    await button(page, "Share with one person").click();
    await expect(answer(page, "No")).toBeChecked();
    await button(page, "Look it over").click();
    await expect(heading(page, "This is what they get")).toBeVisible();
    await look(page, "look");
    await button(page, "Make the link").click();
    await expect(heading(page, "Pass this on")).toBeVisible();
    await look(page, "link");
    await button(page, "Copy link").click();
    const link = await page.evaluate(() => navigator.clipboard.readText());

    const other = await person(browser, options);
    await other.goto(link);
    await expect(button(other, "Open it")).toBeVisible();
    await look(other, "arrived");
    await button(other, "Open it").click();
    await expect(heading(other, "Before you look")).toBeVisible();
    await look(other, "says");
    await button(other, "Show it").click();
    await expect(button(other, "Keep it")).toBeVisible();
    await look(other, "received");
  });
}
