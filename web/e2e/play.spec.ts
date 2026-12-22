import { expect, type Page, test } from "@playwright/test";
import { expectAccessible, open, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8091" });

const log = (page: Page) => page.getByRole("region", { name: "The story", exact: true });
const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
const readBack = (page: Page) => page.getByRole("button", { name: "Read back" }).click();

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${size}, ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });

      test("the stage and reading back are readable, labelled and fit", async ({ page }) => {
        const problems = await open(page, "/#play");
        await expectAccessible(page);
        await expect(box(page)).toBeInViewport({ ratio: 1 });
        await page.getByRole("button", { name: "OOC" }).click();
        await expectAccessible(page);
        await readBack(page);
        await expectAccessible(page);
        await expect(box(page)).toBeInViewport({ ratio: 1 });
        expect(await log(page).evaluate((part) => part.scrollWidth - part.clientWidth)).toBe(0);
        await page.getByRole("button", { name: "Cast, memory and scene" }).click();
        await expect(page.getByRole("dialog", { name: "This story" })).toBeVisible();
        await expectAccessible(page);
        expect(problems).toEqual([]);
      });
    });
  }
}

test("the stage steps back through the story", async ({ page }) => {
  await open(page, "/#play");
  await expect(page.getByRole("article", { name: "Ivo, 4 of 4" })).toBeVisible();
  await page.getByRole("button", { name: "Earlier" }).press("Enter");
  await expect(page.getByRole("article", { name: "You, 3 of 4" })).toBeVisible();
  await page.getByRole("button", { name: "Earlier" }).click();
  await expect(page.getByRole("article", { name: "Wren, 2 of 4" })).toBeVisible();
});

test("someone can be asked to answer next, and let go again", async ({ page }) => {
  await open(page, "/#play");
  const tam = page.getByRole("button", { name: "Tam answers next" });
  await tam.press("Enter");
  await expect(tam).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Tam answers next.")).toBeVisible();
  await page.getByRole("button", { name: "Anyone" }).click();
  await expect(tam).toHaveAttribute("aria-pressed", "false");
});

test("Enter sends, Shift and Enter makes a line, and writing can be stopped", async ({ page }) => {
  await open(page, "/#play");
  await box(page).click();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article", { name: "Ivo, 4 of 4" })).toBeVisible();
  await page.keyboard.type("One");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("Two");
  await page.keyboard.press("Enter");
  await expect(box(page)).toHaveValue("");
  await expect(box(page)).toBeFocused();
  await page.getByRole("button", { name: "Stop writing" }).click();
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  await page.getByRole("button", { name: "Earlier" }).click();
  await expect(page.getByRole("article", { name: "You, 5 of 6" })).toContainText(/One\s+Two/);
});

test.describe("with fingers", () => {
  test.use({ viewport: sizes.phone, hasTouch: true, isMobile: true });

  test("Enter makes a new line", async ({ page }) => {
    await open(page, "/#play");
    await box(page).tap();
    await page.keyboard.type("One");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Two");
    await expect(box(page)).toHaveValue("One\nTwo");
  });

  test("a story takes the whole phone, and the bar comes back after it", async ({ page }) => {
    await open(page, "/#play");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav).toBeHidden();
    await page.getByRole("link", { name: "Your stories" }).tap();
    await expect(nav).toBeVisible();
    // The assistant stands in the gap in the middle, over nothing else.
    const keeper = (await page.getByRole("button", { name: "Ask Keeper" }).boundingBox())!;
    for (const link of await nav.getByRole("link").all()) {
      const one = (await link.boundingBox())!;
      expect(one.x + one.width <= keeper.x + 1 || one.x >= keeper.x + keeper.width - 1).toBe(true);
    }
  });
});

test("out of character says who reads it, before and after sending", async ({ page }) => {
  await open(page, "/#play");
  await readBack(page);
  const ooc = page.getByRole("button", { name: "OOC" });
  await ooc.press("Enter");
  await expect(page.getByText("Not part of the story. Only Wren reads it.")).toBeVisible();
  await page.locator("form").getByRole("button", { name: "Let everyone read it" }).click();
  await expect(page.getByText("Everyone in the scene reads it.")).toBeVisible();
  await box(page).fill("Slower, please.");
  await box(page).press("Enter");
  const mine = page.getByRole("article", { name: "You" }).filter({ hasText: "Slower, please." });
  await expect(mine).toContainText("Out of character, everyone reads it");
});

test("hidden out-of-character messages are still counted", async ({ page }) => {
  await open(page, "/#play");
  await readBack(page);
  await page.getByRole("button", { name: "Cast, memory and scene" }).click();
  await page.getByRole("switch", { name: "Hide out-of-character messages" }).check();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Can we slow down")).toHaveCount(0);
  await expect(page.getByText("2 out-of-character messages are hidden. The AI is still sent them.")).toBeVisible();
  await page.getByRole("button", { name: "Show them" }).click();
  await expect(page.getByText("Can we slow down")).toBeVisible();
});

test("time and place can be corrected", async ({ page }) => {
  await open(page, "/#play");
  const stamp = page.getByRole("button", { name: "Day 3, past midnight" });
  await stamp.press("Enter");
  await page.getByRole("textbox", { name: "Place" }).fill("The cellar");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("button", { name: "Day 3, past midnight" })).toContainText("The cellar");
});

test("a message shows its buttons when it is tapped or reached by Tab", async ({ page }) => {
  await open(page, "/#play");
  await readBack(page);
  const mine = page.getByRole("article", { name: "You" }).filter({ hasText: "Is there a room left" });
  await expect(mine.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await mine.click();
  await mine.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("textbox", { name: "Edit this message" }).fill("“Good evening.”");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("article", { name: "You" }).filter({ hasText: "Good evening" })).toBeVisible();

  const wren = page.getByRole("article", { name: "Wren" }).first();
  await wren.getByRole("button", { name: "Change this message" }).press("Enter");
  await expect(wren.getByRole("button", { name: "Edit" })).toBeVisible();
});

test("text is never a link or HTML", async ({ page }) => {
  await open(page, "/#play");
  await box(page).fill("<b>bold</b> https://notes.example/x");
  await page.getByRole("button", { name: "Send" }).click();
  await readBack(page);
  await expect(log(page).getByText("<b>bold</b>")).toBeVisible();
  await expect(log(page).getByRole("link")).toHaveCount(0);
});

test("10,000 messages keep the place while reading back", async ({ page }) => {
  await open(page, "/#play-long");
  await expect(page.getByRole("button", { name: "Show all 24 in the scene" })).toBeVisible();
  await readBack(page);
  const last = page.getByText("Message 10000.");
  await expect(last).toBeInViewport();
  const rows = log(page).locator("ol > li");
  expect(await rows.count()).toBeLessThanOrEqual(30);

  // Whatever is on screen moves by exactly as much as the wheel, also when
  // earlier messages are brought in above it.
  await log(page).hover();
  for (let turn = 0; turn < 40; turn++) {
    const slip = await log(page).evaluate(async (part) => {
      const edge = part.getBoundingClientRect().top;
      const held = [...part.querySelectorAll("li")].find((li) => li.getBoundingClientRect().bottom > edge)!;
      const was = held.getBoundingClientRect().top;
      part.scrollTop -= 500;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      return Math.abs(held.getBoundingClientRect().top - was - 500);
    });
    expect(slip).toBeLessThan(2);
  }
  expect(await rows.count()).toBeLessThanOrEqual(120);
  await expect(last).toHaveCount(0);

  // A new message does not move someone who is reading further up.
  const seen = () => log(page).evaluate((part) => part.scrollTop);
  const before = await seen();
  await box(page).fill("Still here.");
  await box(page).press("Enter");
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  expect(await seen()).toBe(before);
  await page.getByRole("button", { name: "Newest" }).click();
  await expect(page.getByText("Still here.")).toBeInViewport();
});
