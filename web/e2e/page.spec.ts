import { expect, type Page, test } from "@playwright/test";
import { expectAccessible, open, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8091" });

const jump = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "On this page" }).getByRole("button", { name });
const row = (page: Page, name: string) => page.getByRole("button", { name, expanded: false });

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${size}, ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });

      test("the page of a story is readable, labelled and fits", async ({ page }) => {
        const problems = await open(page, "/#stories");
        const fits = async () => {
          const over = await page
            .getByRole("main")
            .evaluate((main) => [main, ...main.querySelectorAll(".page")].map((e) => e.scrollWidth - e.clientWidth));
          expect(over).toEqual([0, 0]);
        };
        await expectAccessible(page);
        await fits();
        for (const [part, name] of [
          ["People", "Wren Aldous"],
          ["Events", "The Fourth Step Creaks"],
        ] as const) {
          await jump(page, part).click();
          await row(page, name).click();
          await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(name);
          await expectAccessible(page);
          await fits();
        }
        await page.getByRole("button", { name: "At the door" }).click();
        await expectAccessible(page);
        await fits();
        expect(problems).toEqual([]);
      });
    });
  }
}

test("a row unfolds where it stands, and gives the focus back", async ({ page }) => {
  await open(page, "/#stories");
  await row(page, "Ivo Marsh").press("Enter");
  const piece = page.getByRole("listitem", { name: "Ivo Marsh" });
  await expect(piece).toBeFocused();
  await expect(piece).toBeInViewport();
  await piece.getByRole("button", { name: "Done" }).press("Enter");
  await expect(row(page, "Ivo Marsh")).toBeFocused();
});

test("the links jump, say where you are and move the focus", async ({ page }) => {
  await open(page, "/#stories");
  await expect(jump(page, "Front page")).toHaveAttribute("aria-current", "true");
  // Too near the end to reach the top, and still the one that was asked for.
  for (const name of ["World", "Rules", "Narrator"]) {
    await jump(page, name).press("Enter");
    await expect(jump(page, name)).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("heading", { name, level: 2 })).toBeFocused();
    await expect(page.getByRole("heading", { name, level: 2 })).toBeInViewport();
  }
  await page.locator(".page").evaluate((part) => part.scrollTo(0, 0));
  await expect(jump(page, "Front page")).toHaveAttribute("aria-current", "true");
});

test("search finds people and lore, and what is found opens there", async ({ page }) => {
  await open(page, "/#stories");
  await page.getByRole("searchbox", { name: "Find anything here" }).fill("brass key");
  await expect(page.getByRole("status").filter({ hasText: "found" })).toHaveText("1 found on this page");
  await row(page, "The Brass Key").click();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("The Brass Key");
  await page.getByRole("button", { name: "Clear the search" }).click();
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
});

test("searching while something is open leaves you in the search box", async ({ page }) => {
  await open(page, "/#stories");
  await row(page, "Wren Aldous").click();
  const search = page.getByRole("searchbox", { name: "Find anything here" });
  await search.click();
  await page.keyboard.type("lantern", { delay: 20 });
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("lantern");
});

test("Undo stands beside the last change and takes back one at a time", async ({ page }) => {
  await open(page, "/#stories");
  await row(page, "Wren Aldous").click();
  const undo = page.getByRole("button", { name: /^Undo/ });
  await expect(undo).toHaveCount(0);

  const text = page.getByRole("textbox", { name: "Appearance, text" });
  const before = await text.inputValue();
  await text.press("End");
  await page.keyboard.type(" And ink.");
  await expect(undo).toHaveAccessibleName("Undo the change to Appearance");
  await page.getByRole("radio", { name: "Quill 70B" }).check();
  await expect(undo).toHaveAccessibleName("Undo the change to the model");
  await undo.click();
  await expect(page.getByRole("radio", { name: "Lantern 12B" })).toBeChecked();
  // A run of typing is one change.
  await undo.click();
  await expect(text).toHaveValue(before);
  await expect(undo).toHaveCount(0);
});

test("the front page, the narrator and the settings can be undone too", async ({ page }) => {
  await open(page, "/#stories");
  const undo = page.getByRole("button", { name: /^Undo/ });
  const title = page.getByRole("textbox", { name: "Title" });
  await title.fill("Another name");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Another name");
  await undo.click();
  await expect(title).toHaveValue("The Last Room at the Lantern");
  await page.getByRole("radio", { name: "No narrator" }).check();
  await undo.click();
  await expect(page.getByRole("radio", { name: "A narrator beside the cast" })).toBeChecked();
  await page.getByRole("slider", { name: "Temperature" }).press("ArrowRight");
  await undo.click();
  await expect(page.getByRole("slider", { name: "Temperature" })).toHaveAttribute("aria-valuetext", "0.80");
});

test("a link leads to the other piece, even inside a closed group", async ({ page }) => {
  await open(page, "/#stories");
  await row(page, "Wren Aldous").click();
  await page.getByRole("combobox", { name: "Goes with" }).fill("guest 145");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Guest 145", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Guest 145");
  await expect(page.getByRole("listitem", { name: "Guest 145" })).toBeInViewport();
});

test("an event gets another way to start, by keyboard", async ({ page }) => {
  await open(page, "/#stories");
  await row(page, "The Fourth Step Creaks").click();
  const when = page.getByRole("region", { name: "When it starts" });
  await when.getByRole("button", { name: "Chance" }).press("Enter");
  const chance = when.getByRole("spinbutton", { name: "Chance out of 100" });
  await expect(chance).toBeFocused();
  await chance.fill("900");
  await chance.press("Tab");
  await expect(chance).toHaveValue("100");
  await when.getByRole("button", { name: "Remove this way to start" }).last().press("Enter");
  await expect(when.getByRole("listitem")).toHaveCount(2);
  await expect(when.getByRole("button", { name: "Something happens" })).toBeFocused();
});

test("switching something off keeps it on the page", async ({ page }) => {
  await open(page, "/#stories");
  const use = page.getByRole("switch", { name: "Use The Lantern Inn" });
  await use.press("Space");
  await expect(use).not.toBeChecked();
  await expect(row(page, "The Lantern Inn Seven rooms")).toBeVisible();
});

test("a change the server has not got says so after a moment", async ({ page }) => {
  await page.clock.install();
  await open(page, "/#stories");
  const note = page.locator(".note");
  await expect(note).toHaveText("Saved");
  await page.getByRole("button", { name: "Start fresh" }).click();
  await expect(note).toHaveText("Saving…");
  await expect(note.getByRole("status")).toBeEmpty();
  await page.clock.runFor(5000);
  await expect(note.getByRole("status")).toHaveText("Kept on this device until the server answers");
  await page.getByRole("button", { name: "Start fresh" }).click();
  await expect(note).toHaveText("Saved");
});

test("pictures are asked for as rows come near, and once each", async ({ page }) => {
  await page.addInitScript(() => {
    const asked: string[] = [];
    Object.assign(window, { asked });
    addEventListener("near", (event) => asked.push((event as CustomEvent<string>).detail));
  });
  const asked = () => page.evaluate(() => (window as unknown as { asked: string[] }).asked);
  await open(page, "/#stories");
  await expect(row(page, "Wren Aldous").locator("img")).toBeAttached();
  const group = page.getByRole("button", { name: /^Townsfolk/ });
  await group.click();
  const rows = page.getByRole("list", { name: "Townsfolk" }).getByRole("listitem");
  const all = await rows.count();
  await expect.poll(async () => (await asked()).length).toBeGreaterThan(4);
  const first = (await asked()).length;
  expect(first).toBeLessThan(all);

  await rows.last().scrollIntoViewIfNeeded();
  await expect.poll(async () => (await asked()).length).toBeGreaterThan(first);
  await rows.first().scrollIntoViewIfNeeded();
  const ids = await asked();
  expect(new Set(ids).size).toBe(ids.length);
});

test("a place offers no reader that only fits a person", async ({ page }) => {
  await open(page, "/#stories");
  await page.getByRole("list", { name: "World" }).getByRole("button", { name: /^The Lantern Inn/ }).click();
  const place = page.getByRole("listitem", { name: "The Lantern Inn" });
  await place.getByRole("button", { name: "Add a section" }).click();
  const reader = place.getByLabel("Read by").last();
  await expect(reader).toHaveValue("everyone");
  await expect(reader.getByRole("option", { name: "Only this character" })).toHaveCount(0);
});
