import { resolve } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { button, inside, join, password, signIn, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const row = (page: Page, name: string) =>
  page.locator("button[data-row]").filter({ hasText: name }).first();
const nameField = (page: Page) => page.getByRole("textbox", { name: "Name", exact: true });
/** The page says so only when the server has every change. */
const saved = (page: Page) => expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

/** A lying photo with a place, a phone's name, a note and a comment in it. */
async function photo(page: Page): Promise<Buffer> {
  const plain = Buffer.from(
    await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(40, 20);
      canvas.getContext("2d")!.fillRect(0, 0, 20, 20);
      const blob = await canvas.convertToBlob({ type: "image/jpeg" });
      return [...new Uint8Array(await blob.arrayBuffer())];
    }),
  );
  const numbers = (size: 2 | 4, ...values: number[]) =>
    Buffer.concat(
      values.map((value) => {
        const bytes = Buffer.alloc(size);
        bytes.writeUIntLE(value, 0, size);
        return bytes;
      }),
    );
  // Fields are: what, type, how many, and the value or where it is.
  const field = (what: number, type: number, count: number, value: number) =>
    Buffer.concat([numbers(2, what, type), numbers(4, count, value)]);
  const exif = Buffer.concat([
    Buffer.from("Exif\0\0II*\0"),
    numbers(4, 8),
    numbers(2, 3),
    field(0x010f, 2, 6, 50), // the maker of the phone
    field(0x0112, 3, 1, 6), // to be turned by a quarter
    field(0x8825, 4, 1, 56), // the place
    numbers(4, 0),
    Buffer.from("PHONE\0"),
    numbers(2, 2),
    field(1, 2, 2, 0x4e),
    field(2, 5, 3, 86),
    numbers(4, 0, 52, 1, 31, 1, 7, 1),
  ]);
  const part = (marker: number, content: Buffer) => {
    const length = Buffer.alloc(2);
    length.writeUInt16BE(content.length + 2);
    return Buffer.concat([Buffer.from([0xff, marker]), length, content]);
  };
  return Buffer.concat([
    plain.subarray(0, 2),
    part(0xe1, exif),
    part(0xe1, Buffer.from("http://ns.adobe.com/xap/1.0/\0<x>XMPNOTE</x>")),
    part(0xfe, Buffer.from("COMMENT")),
    plain.subarray(2),
  ]);
}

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
  await nameField(page).fill("Marta of the Lantern");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(row(page, "Marta of the Lantern")).toBeFocused();
  await saved(page);

  await page.reload();
  await row(page, "Marta of the Lantern").click();
  await nameField(page).fill("Nobody");
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(nameField(page)).toHaveValue("Marta of the Lantern");
  expect(problems).toEqual([]);
});

test("a section can be called like a part of the page", async ({ page }) => {
  await write(page);
  const names = page.locator('[data-part="situation"]').getByRole("textbox", { name: "Section name" });
  await names.first().fill("Situation");
  await expectAccessible(page);
});

test("the browser asks before a word just typed is lost", async ({ page }) => {
  await write(page);
  await row(page, "Marta Quill").click();
  // In one go, because the word is safe half a second later.
  const isAsked = (typed: string) =>
    nameField(page).evaluate((field: HTMLInputElement, typed) => {
      field.value += typed;
      if (typed) field.dispatchEvent(new Event("input", { bubbles: true }));
      return !dispatchEvent(new Event("beforeunload", { cancelable: true }));
    }, typed);
  expect(await isAsked("!")).toBe(true);
  await expect.poll(() => isAsked("")).toBe(false);
});

test("someone new, a place and an event are added and changed", async ({ page }) => {
  await write(page);
  await button(page, "New character").click();
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type("Tobias Fenn");
  await page.getByRole("radio", { name: "Nearby" }).check();
  // They move to another list, and stay open there.
  await expect(nameField(page)).toHaveValue("Tobias Fenn");
  await button(page, "Done").click();
  await expect(row(page, "Tobias Fenn")).toBeVisible();

  await button(page, "New event").click();
  await nameField(page).fill("The mice strike");
  await button(page, "Done").click();
  const use = page.getByRole("switch", { name: "Use The mice strike" });
  await use.uncheck();
  await saved(page);
  await page.reload();
  await expect(use).not.toBeChecked();
});

test("somebody is taken out, and comes back from the collection", async ({ page }) => {
  await write(page);
  const people = page.locator('[data-part="people"]');
  await people.getByRole("button", { name: /Marta Quill/ }).click();
  const age = page.getByRole("textbox", { name: "Age", exact: true });
  await expect(age).toHaveValue("51");
  await age.fill("52");
  await age.press("Tab");
  const nickname = page.getByRole("textbox", { name: "Nicknames", exact: true });
  await nickname.fill("Quills, Marty");
  await nickname.press("Enter");
  if (process.env.PICTURES) {
    await nickname.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.PICTURES}/story-nicknames.png` });
  }
  await page.getByRole("button", { name: "Take out of this story" }).click();
  await expect(people).not.toContainText("Marta Quill");
  await people.getByRole("button", { name: "From your collection" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("searchbox").fill("marta");
  await dialog.getByRole("checkbox", { name: /Marta Quill/ }).check();
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/story-from-collection.png` });
  await dialog.getByRole("button", { name: "Add 1 character" }).click();
  await expect(dialog).toHaveCount(0);
  await people.getByRole("button", { name: /Marta Quill/ }).click();
  await expect(age).toHaveValue("52");
  await expect(page.getByRole("list", { name: "Nicknames, added" })).toHaveText(/Quills\s*Marty/);
  await page.getByRole("button", { name: "Done", exact: true }).click();

  const world = page.locator('[data-part="world"]');
  await world.getByRole("button", { name: "Take out: Greywether Pass" }).click();
  await expect(world.getByRole("list", { name: "Lorebooks in this story" })).toHaveCount(0);
  await world.getByRole("button", { name: "Add a lorebook" }).click();
  await dialog.getByRole("checkbox", { name: /Greywether Pass/ }).check();
  await dialog.getByRole("button", { name: "Add 1 lorebook" }).click();
  await expect(world.getByRole("list", { name: "Lorebooks in this story" })).toContainText("7 entries of lore");
  await expectAccessible(page);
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
  await button(page, "Choose a picture").click();
  const asked = page.waitForEvent("filechooser");
  await page.getByRole("dialog").getByText("Use a picture of your own").click();
  await (await asked).setFiles(resolve(import.meta.dirname, "gallery/art/wren.webp"));
  const portrait = page.locator("[data-open] img").first();
  await expect(portrait).toHaveAttribute("src", /^blob:/);
  expect(await portrait.evaluate((it: HTMLImageElement) => it.decode().then(() => it.naturalWidth))).toBeGreaterThan(0);
});

test("a photo loses where it was taken, and stands upright", async ({ page }) => {
  // The page may not fetch what it shows, so keep it for the test.
  await page.addInitScript(() => {
    const show = URL.createObjectURL;
    URL.createObjectURL = (blob: Blob) => {
      Object.assign(window, { shown: blob });
      return show(blob);
    };
  });
  await write(page);
  await row(page, "Marta Quill").click();
  await button(page, "Choose a picture").click();
  const asked = page.waitForEvent("filechooser");
  await page.getByRole("dialog").getByText("Use a picture of your own").click();
  const buffer = await photo(page);
  expect(buffer.toString("latin1")).toMatch(/Exif[^]*PHONE[^]*XMPNOTE[^]*COMMENT/);
  await (await asked).setFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer });
  const portrait = page.locator("[data-open] img").first();
  await expect(portrait).toHaveAttribute("src", /^blob:/);
  const kept = await portrait.evaluate(async (it: HTMLImageElement) => {
    await it.decode();
    const bytes = await (window as unknown as { shown: Blob }).shown.arrayBuffer();
    return { size: [it.naturalWidth, it.naturalHeight], text: new TextDecoder("latin1").decode(bytes) };
  });
  expect(kept.size).toEqual([20, 40]);
  expect(kept.text).not.toMatch(/exif|xmp|PHONE|COMMENT/i);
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
  await nameField(here).fill("Marta here");
  await saved(here);
  await there.waitForTimeout(700);
  await there.context().unroute("**/api/records/**");
  await there.evaluate(() => dispatchEvent(new Event("online")));
  await there.getByRole("link", { name: "Choose", exact: true }).click();
  await there.getByRole("radio", { name: "On another device" }).check();
  await button(there, "Keep these").click();
  await there.goto(here.url());
  await expect(row(there, "Marta here")).toBeVisible();
  await expect(there.getByRole("link", { name: "Choose", exact: true })).toHaveCount(0);
});

test("the main instructions can be changed, and go back to the usual", async ({ page }) => {
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write a story").click();
  const box = page.getByRole("textbox", { name: "Main instructions" });
  const back = button(page, "Back to the usual");
  await expect(box).toHaveValue(/You play {{char}} and nobody else/);
  const usual = await box.inputValue();
  await expect(back).toHaveCount(0);
  await expectAccessible(page);

  // Emptied, the box stays empty for as long as somebody writes there.
  await box.fill("");
  await expect(box).toHaveValue("");
  await box.fill("Write short, dry replies as {{char}}.");
  await expect(back).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(box).toHaveValue("Write short, dry replies as {{char}}.");
  if (process.env.PICTURES) {
    for (const [name, width, height] of [["pc", 1280, 800], ["phone", 411, 801]] as const) {
      await page.setViewportSize({ width, height });
      await box.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/main-${name}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  }

  await page.getByRole("radio", { name: "The narrator plays everyone" }).check();
  await expect(page.getByText("Your own text was written for another kind of narrator.")).toBeVisible();
  await back.click();
  await expect(box).toHaveValue(/You are its narrator/);
  await page.getByRole("radio", { name: "No narrator" }).check();
  await expect(box).toHaveValue(usual);
  // The same text written by hand counts as the usual one.
  await box.fill(`${usual} More.`);
  await expect(back).toBeVisible();
  await box.fill(usual);
  await expect(back).toHaveCount(0);
});

test("the page says how long a text should be, while one writes and once it is too long", async ({ page }) => {
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write a story").click();
  await row(page, "Marta Quill").click();
  const text = page.getByRole("list", { name: "Sections" }).first().getByRole("textbox", { name: /, text$/ });
  const advice = page.locator("[data-open]").getByText(/^About [\d,]+ words?\./);
  await expect(advice).toHaveCount(0);
  await text.first().fill("She walks the pass in any weather.");
  await expect(advice).toHaveText(/^About \d+ words\. \d+ to \d+ work well\.$/);
  // It stays where it is, so that nothing moves under a finger, until another is written in.
  await nameField(page).focus();
  await expect(advice).toHaveCount(1);
  await text.nth(1).focus();
  await expect(advice).toHaveCount(1);
  await text.first().fill("She walks the pass in any weather. ".repeat(300));
  await expect(advice.filter({ hasText: "the AI may miss parts of more" })).toHaveCount(1);
  await expect(page.getByText(/^All sections together: About/)).toBeVisible();
  await expectAccessible(page);
  await text.first().fill("She walks the pass in any weather. ".repeat(12));
  // A way into the story is as long as one of a character.
  const begins = page.getByRole("textbox", { name: "How it begins" });
  await page.getByRole("region", { name: "Ways in" }).getByRole("button").first().click();
  await begins.fill("Snow against the shutters.");
  await expect(page.locator(".way").getByText(/40 to 250 work well\.$/)).toBeVisible();
  if (process.env.PICTURES) {
    for (const [name, width, height] of [["pc", 1280, 800], ["phone", 411, 801]] as const) {
      await page.setViewportSize({ width, height });
      await text.first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/length-${name}.png` });
    }
  }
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
