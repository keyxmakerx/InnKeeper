import { expect, type Page, test } from "@playwright/test";
import { expectAccessible, open, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8091" });

const log = (page: Page) => page.getByRole("region", { name: "The story", exact: true });
const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
const ledger = (page: Page) => page.getByRole("dialog", { name: "Ledger" });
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
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Ledger", exact: true }).click();
        await expectAccessible(page);
        await ledger(page).getByRole("button", { name: /^Tam/ }).click();
        await ledger(page).getByRole("button", { name: /^Brown cloak/ }).click();
        await expectAccessible(page);
        expect(await ledger(page).evaluate((part) => part.scrollWidth - part.clientWidth)).toBe(0);
        expect(problems).toEqual([]);
      });
    });
  }
}

test("the buttons under the words stay on one line, down to a small phone", async ({ page }) => {
  await open(page, "/#play");
  for (const width of [360, 390, 412, 450, 480]) {
    await page.setViewportSize({ width, height: 780 });
    const [first, last] = await Promise.all(["Read back", "Picture of this moment"].map((name) => page.getByRole("button", { name }).boundingBox()));
    expect(Math.abs(first!.y + first!.height / 2 - last!.y - last!.height / 2)).toBeLessThan(3);
    expect(last!.x + last!.width).toBeLessThanOrEqual(width);
  }
});

test("the stage steps back through the story", async ({ page }) => {
  await open(page, "/#play");
  await expect(page.getByRole("article", { name: "Ivo, 4 of 4" })).toBeVisible();
  await page.getByRole("button", { name: "Earlier" }).press("Enter");
  await expect(page.getByRole("article", { name: "You, 3 of 4" })).toBeVisible();
  await page.getByRole("button", { name: "Earlier" }).click();
  await expect(page.getByRole("article", { name: "Wren, 2 of 4" })).toBeVisible();
});

test("someone who is tapped speaks next, once, and can be let go again", async ({ page }) => {
  await open(page, "/#play");
  const tam = page.getByRole("button", { name: "Tam answers next" });
  await tam.press("Enter");
  await expect(tam).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Tam speaks next", { exact: true })).toBeVisible();
  await tam.press("Enter");
  await expect(tam).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("Tam speaks next", { exact: true })).toHaveCount(0);

  await tam.click();
  await expect(page.getByRole("article", { name: "Tam, 5 of 5" })).toContainText("Tam nods.", { timeout: 8000 });
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
});

test("someone who is tapped answers what is written", async ({ page }) => {
  await open(page, "/#play");
  await page.getByRole("button", { name: "Tam answers next" }).click();
  await box(page).fill("Tam?");
  await expect(page.getByText("Tam waits while you write")).toBeVisible();
  await box(page).press("Enter");
  await expect(page.getByRole("article", { name: "Tam, 6 of 6" })).toContainText("Tam nods.");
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
  await page.getByRole("button", { name: "Stop", exact: true }).click();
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
  await expect(page.getByText("Not part of the story. An AI outside it answers.")).toBeVisible();
  await page.getByLabel("Also read by").selectOption("Everyone");
  await box(page).fill("Slower, please.");
  await box(page).press("Enter");
  const mine = page.getByRole("article", { name: "You" }).filter({ hasText: "Slower, please." });
  await expect(mine).toContainText("Out of character, everyone in the scene reads it");
  await expect(page.getByRole("article", { name: "AI, out of character" }).last()).toContainText("everyone in the scene reads it");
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
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  expect(await seen()).toBe(before);
  await page.getByRole("button", { name: "Newest" }).click();
  await expect(page.getByText("Still here.")).toBeInViewport();
});

const talk = (page: Page) => page.getByRole("button", { name: "Let them talk" }).press("Enter");
const set = async (page: Page, name: string, value: string) => {
  await page.getByRole("button", { name: "Order:" }).click();
  await page.getByRole("slider", { name }).fill(value);
  await page.keyboard.press("Escape");
};

test("one press lets them talk until the scene comes to rest, and it can all be taken back", async ({ page }) => {
  await open(page, "/#play");
  await set(page, "Pause before each reply", "0");
  await talk(page);
  await expect(page.getByRole("status").filter({ hasText: "Wren is about to write." })).toBeAttached();
  await expect(page.getByText("Reply 2", { exact: true })).toBeVisible();
  await expect(page.getByText("The scene has come to rest.")).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole("article", { name: "Ottoline, 8 of 8" })).toBeVisible();
  await page.getByRole("button", { name: "Take back all 4" }).click();
  await expect(page.getByRole("article", { name: "Ivo, 4 of 4" })).toBeVisible();
});

test("the limit ends them and says so", async ({ page }) => {
  await open(page, "/#play-8");
  await set(page, "Pause before each reply", "0");
  await set(page, "Limit for “Let them talk”", "5");
  await talk(page);
  await expect(page.getByText("They stopped at your limit of 5 replies.")).toBeVisible({ timeout: 25_000 });
  await page.getByRole("button", { name: "Keep going" }).click();
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("the next one waits while something is being written", async ({ page }) => {
  await open(page, "/#play");
  await talk(page);
  await box(page).fill("Wait");
  await expect(page.getByText("Wren waits while you write")).toBeVisible();
  // Longer than the pause.
  await page.waitForTimeout(3600);
  await expect(page.getByRole("article", { name: "Ivo, 4 of 4" })).toBeVisible();
  await box(page).fill("");
  await expect(page.getByRole("article", { name: "Wren, 5 of 5" })).toBeVisible({ timeout: 8000 });
});

test("sending cuts in on a reply, and what was written stays", async ({ page }) => {
  await open(page, "/#play");
  await box(page).fill("One");
  await box(page).press("Enter");
  await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await expect(page.getByRole("article", { name: "Wren, 6 of 6" })).toContainText("Wren turns");
  await box(page).fill("Two");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("article", { name: "Wren, 8 of 8" })).toBeVisible();
  await page.getByRole("button", { name: "Earlier" }).click();
  await page.getByRole("button", { name: "Earlier" }).click();
  await expect(page.getByRole("article", { name: "Wren, 6 of 8" })).toContainText("Wren turns");
});

test("a message is marked as worth remembering, with a reason or without", async ({ page }) => {
  await open(page, "/#play");
  await readBack(page);
  const ivo = page.getByRole("article", { name: "Ivo" });
  await ivo.getByRole("button", { name: "Worth remembering" }).press("Enter");
  await expect(ivo.getByText("Worth remembering", { exact: true })).toBeVisible();
  await ivo.getByRole("button", { name: "A promise" }).click();
  await expect(ivo.getByText("Worth remembering: a promise")).toBeVisible();
  await expectAccessible(page);
  await ivo.getByRole("button", { name: "Worth remembering" }).click();
  await expect(ivo.getByText("Worth remembering", { exact: false })).toHaveCount(0);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`a stretch of replies is readable on a phone, ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize(sizes.phone);
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await open(page, "/#play");
    await readBack(page);
    await talk(page);
    await box(page).fill("Hold on");
    await expect(page.getByText("Wren waits while you write")).toBeVisible();
    await expectAccessible(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
}

for (const [size, viewport] of Object.entries(sizes)) {
  test(`a dozen people fit on the stage, ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await open(page, "/#play-12");
    const stage = page.getByRole("list", { name: "In the scene" });
    const places = () =>
      stage.getByRole("button", { name: /answers next/ }).evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")));
    const before = await places();
    expect(before).toHaveLength(size === "phone" ? 4 : 8);
    expect(before).not.toContain("Maren answers next");
    await expectAccessible(page);

    // Someone who is not on the stage steps in, and only one other leaves.
    await page.getByRole("button", { name: "Show all 12 in the scene" }).press("Enter");
    const all = page.getByRole("dialog", { name: "Everyone in the scene" });
    await expectAccessible(page);
    await all.getByRole("button", { name: "Maren answers next" }).press("Enter");
    await expect(all).toBeHidden();
    await expect(stage.getByRole("button", { name: "Maren answers next" })).toHaveAttribute("aria-pressed", "true");
    const now = await places();
    expect(now.filter((name, index) => name !== before[index])).toEqual(["Maren answers next"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
}

test("a nod stays small, and a long tale makes room and then scrolls", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/#play");
  const words = page.getByRole("group", { name: "What is said" });
  const height = async () => (await words.boundingBox())!.height;
  await talk(page);
  await expect(page.getByRole("article", { name: "Tam, 7 of 7" })).toContainText("Tam nods.", { timeout: 30_000 });
  await expect(words.getByRole("status")).toHaveText("");
  const small = await height();
  await expect(page.getByText("The scene has come to rest.")).toBeVisible({ timeout: 30_000 });
  expect(await height()).toBeGreaterThan(small * 3);
  expect(await words.evaluate((part) => part.scrollTop)).toBe(0);
  await words.focus();
  await page.keyboard.press("End");
  await expect(page.getByText("leave the window alone")).toBeInViewport({ ratio: 1 });
  await expect(box(page)).toBeInViewport({ ratio: 1 });
});

test("a reply is written again, shorter or longer, beside the first", async ({ page }) => {
  await open(page, "/#play");
  await readBack(page);
  const ivo = page.getByRole("article", { name: "Ivo" });
  await expect(ivo.getByText("2 of 2")).toBeVisible();
  await ivo.getByRole("button", { name: "Write again" }).press("Enter");
  await expectAccessible(page);
  await ivo.getByRole("button", { name: "Shorter" }).click();
  await expect(ivo.getByText("3 of 3")).toBeVisible();
  await expect(ivo).not.toContainText("a door unlocks");
  await ivo.getByRole("button", { name: "Earlier version" }).click();
  await expect(ivo).toContainText("a door unlocks");
});

test("a reply that reached the limit keeps its words and can go on", async ({ page }) => {
  await open(page, "/#play-cut");
  await expect(page.getByText("This reply reached the length limit.")).toBeVisible();
  await expect(page.getByRole("article", { name: "Ivo, 4 of 4" })).toContainText("a door unlocks");
  await page.getByRole("button", { name: "Finish this reply" }).click();
  await expect(page.getByText("This reply reached the length limit.")).toHaveCount(0);
});

test("they can be paused without writing, and go on where they were", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/#play");
  await talk(page);
  await expect(page.getByRole("article", { name: "Wren, 5 of 5" })).toBeVisible({ timeout: 8000 });
  await page.getByRole("button", { name: "Pause", exact: true }).press("Enter");
  await expect(page.getByText("Pausing…")).toBeVisible();
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await expect(page.getByRole("article", { name: "Wren, 5 of 5" })).toContainText("asking for you");
  // Emptying the box ends only the pause that writing began.
  await box(page).fill("Hm");
  await box(page).fill("");
  await page.waitForTimeout(3600);
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await expectAccessible(page);

  // Someone else goes first, and the count stays.
  await page.getByRole("button", { name: "Ottoline answers next" }).click();
  await expect(page.getByText("Ottoline speaks next")).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).press("Enter");
  await expect(page.getByRole("article", { name: "Ottoline, 6 of 6" })).toBeVisible({ timeout: 8000 });
  await page.getByRole("button", { name: "My turn" }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByText("You stopped them.")).toBeVisible();
  await page.getByRole("button", { name: "Keep going" }).click();
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("my turn next holds them after the reply being written", async ({ page }) => {
  await open(page, "/#play");
  await talk(page);
  await expect(page.getByRole("article", { name: "Wren, 5 of 5" })).toBeVisible({ timeout: 8000 });
  await page.getByRole("button", { name: "My turn" }).press("Enter");
  await expect(page.getByText("Your turn. Ivo waits.")).toBeVisible();
  await expect(box(page)).toBeFocused();
});

test("the narrator is asked in words, uses its own AI, and can be undone", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/#play");
  const ask = page.getByRole("button", { name: "Ask narrator" });
  await ask.press("Enter");
  await expect(ask).toHaveCount(0);
  await expect(page.getByText("Narrator speaks next", { exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toContainText("Narrator uses Harbour Large");
  await box(page).fill("Hm");
  await expectAccessible(page);
  await box(page).fill("");
  await page.getByRole("button", { name: "Undo" }).press("Enter");
  await expect(page.getByText("Narrator speaks next", { exact: true })).toHaveCount(0);
  await ask.click();
  await expect(page.getByRole("article", { name: "Narrator, 5 of 5" })).toContainText("the fifth one", { timeout: 8000 });
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`an answer out of character does not look like the story, ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize(sizes.phone);
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await open(page, "/#play");
    await page.getByRole("button", { name: "OOC" }).click();
    await box(page).fill("Slower, please.");
    await page.getByRole("button", { name: "Send" }).click();
    const answer = page.getByRole("article", { name: "AI, out of character, 6 of 6" });
    await expect(answer).toContainText("Not part of the story, and the narrator reads it too.");
    await expect(answer).toContainText("stay in this scene?");
    await expectAccessible(page);
  });
}

test("turn by turn, everyone speaks once in my order", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize(sizes.phone);
  await open(page, "/#play");
  await page.getByRole("button", { name: "Order: Natural" }).press("Enter");
  await page.getByRole("radio", { name: "Turn by turn" }).check();
  const order = page.getByRole("list", { name: "The order of turns" });
  // Focus stays with whoever is moved, so that they can be moved again.
  await order.getByRole("button", { name: "Tam earlier" }).press("Enter");
  await expect(order.getByRole("button", { name: "Tam earlier" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(order.getByRole("listitem").first()).toContainText("Tam");
  await expect(order.getByRole("button", { name: "Tam later" })).toBeFocused();
  await expectAccessible(page);
  await page.getByRole("slider", { name: "Pause before each reply" }).fill("0");
  await page.keyboard.press("Escape");
  await expectAccessible(page);

  await box(page).fill("Good evening.");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("article", { name: "Tam, 6 of 6" })).toBeVisible();
  await expect(page.getByText("Everyone has spoken. Your turn.")).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole("article", { name: "Ottoline, 9 of 9" })).toBeVisible();
});

test("when I choose, nobody speaks until someone is tapped", async ({ page }) => {
  await open(page, "/#play");
  await page.getByRole("button", { name: "Order: Natural" }).click();
  await page.getByRole("radio", { name: "I choose" }).check();
  await page.keyboard.press("Escape");
  await box(page).fill("Good evening.");
  await box(page).press("Enter");
  await expect(page.getByText("Tap who speaks next.")).toBeVisible();
  await page.getByRole("button", { name: "Ivo answers next" }).click();
  await expect(page.getByRole("article", { name: "Ivo, 6 of 6" })).toBeVisible({ timeout: 8000 });
});

test("nothing goes on behind an open panel", async ({ page }) => {
  await open(page, "/#play");
  await talk(page);
  await page.getByRole("button", { name: "Cast, memory and scene" }).click();
  await page.waitForTimeout(3600);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("article", { name: "Ivo, 4 of 4" })).toBeVisible();
  await expect(page.getByRole("article", { name: "Wren, 5 of 5" })).toBeVisible({ timeout: 8000 });
});

test("an AI that is slow and fails says so, and can be tried again", async ({ page }) => {
  await open(page, "/#play-fail");
  await set(page, "Pause before each reply", "0");
  await talk(page);
  await expect(page.getByText("Wren is thinking…")).toBeVisible();
  await expect(page.getByText("Wren’s AI is still reading.")).toBeVisible();
  await expect(page.getByText("Wren’s AI did not answer.")).toBeVisible({ timeout: 8000 });
  await expect(page.getByRole("button", { name: "Use another model" })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Wren’s AI declined to write this.")).toBeVisible({ timeout: 9000 });
  await expectAccessible(page);
  // The next one would answer at once and take the finished reply off the stage. The end looks for its beginning.
  await set(page, "Pause before each reply", "5");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("article", { name: "Wren, 5 of 5" })).toContainText("Wren turns the", { timeout: 15_000 });
});

test("the replies to a message can be taken back together", async ({ page }) => {
  await open(page, "/#play");
  await set(page, "Pause before each reply", "0");
  await box(page).fill("Good evening.");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByRole("button", { name: "Take back all 3" }).click({ timeout: 15_000 });
  await expect(page.getByRole("article", { name: "You, 5 of 5" })).toBeVisible();
});

/** Opens the Ledger at someone's page. */
async function look(page: Page, name: string) {
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await ledger(page).getByRole("button", { name: new RegExp(`^${name}`) }).click();
}
async function round(page: Page) {
  await set(page, "Pause before each reply", "0");
  await box(page).fill("Good evening.");
  await page.getByRole("button", { name: "Send" }).click();
}

test("the Ledger takes in what a round changed, and marks it until it was seen", async ({ page }) => {
  await open(page, "/#play");
  await round(page);
  await page.getByRole("button", { name: "Ledger: Ivo’s shirt is open at the collar" }).click({ timeout: 15_000 });
  await expect(ledger(page).getByRole("button", { name: "White shirt open at the collar Changed" })).toBeVisible();
  await ledger(page).getByRole("button", { name: /^Wren/ }).click();
  await expect(ledger(page).getByRole("button", { name: "Carries The key to the one room left New" })).toBeVisible();
  await page.keyboard.press("Escape");
  await look(page, "Wren");
  await expect(ledger(page).getByText("New", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Take back all 3" }).click();
  await look(page, "Wren");
  await expect(ledger(page).getByRole("button", { name: /^Carries/ })).toHaveCount(0);
});

test("a line can be corrected and locked, and then stays as it is", async ({ page }) => {
  await open(page, "/#play");
  await look(page, "Wren");
  const doing = ledger(page).getByRole("button", { name: /^Doing/ });
  await doing.press("Enter");
  await ledger(page).getByRole("textbox", { name: "Doing" }).fill("Hiding the good bottle");
  await ledger(page).getByRole("switch", { name: "Lock" }).click();
  await expect(doing).toHaveText(/Hiding the good bottle.*Locked/);
  await page.keyboard.press("Escape");
  await round(page);
  await expect(page.getByRole("button", { name: /^Ledger: / })).toBeVisible({ timeout: 15_000 });
  await look(page, "Wren");
  await expect(doing).toHaveText(/Hiding the good bottle/);
});

test("clothing can be taken off, described and added to", async ({ page }) => {
  await open(page, "/#play");
  await look(page, "Ivo");
  const shirt = ledger(page).getByRole("button", { name: /^White shirt/ });
  await shirt.click();
  await ledger(page).getByRole("radio", { name: "Off" }).check();
  await expect(shirt).toHaveAccessibleName("White shirt off");
  await expect(ledger(page).getByRole("button", { name: /^Clothing/ })).toHaveText(/5 pieces, 2 off/);
  await ledger(page).getByRole("textbox", { name: "Or in your own words" }).fill("half buttoned");
  await page.keyboard.press("Enter");
  await expect(shirt).toHaveAccessibleName("White shirt half buttoned");
  await ledger(page).getByRole("button", { name: "Add a piece" }).click();
  await expect(ledger(page).getByRole("button", { name: "New piece worn" })).toBeVisible();
});

test("a removed line stays away until it is allowed again", async ({ page }) => {
  await open(page, "/#play");
  await look(page, "Tam");
  await ledger(page).getByRole("button", { name: /^Left hand/ }).click();
  await ledger(page).getByRole("button", { name: "Remove left hand" }).click();
  await expect(ledger(page).getByRole("button", { name: /^Left hand/ })).toHaveCount(0);
  await ledger(page).getByRole("button", { name: "Allow left hand again" }).click();
  await expect(ledger(page).getByText("Removed, and not written again:")).toHaveCount(0);
  await ledger(page).getByRole("textbox", { name: "Add a line" }).fill("Owes");
  await page.keyboard.press("Enter");
  await expect(ledger(page).getByRole("textbox", { name: "Owes" })).toBeFocused();
});

test("on a phone the Ledger goes from everyone to one page and back", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await open(page, "/#play-12");
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  const pell = ledger(page).getByRole("button", { name: "Pell Last seen 14 messages ago" });
  await pell.press("Enter");
  await expect(ledger(page).getByText("The stable, last seen 14 messages ago")).toBeVisible();
  const back = ledger(page).getByRole("button", { name: "Everyone" });
  await expect(back).toBeFocused();
  await back.press("Enter");
  await expect(pell).toBeFocused();
});

test("in the light theme, what stands on a picture keeps its light colours", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/#play-long");
  const letter = page.locator("[data-initial]").first();
  const colour = () => letter.evaluate((one) => getComputedStyle(one).color);
  const light = await colour();
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await colour()).toBe(light);
  await page.emulateMedia({ colorScheme: "light" });
  await readBack(page);
  expect(await colour()).toBe(light);
});

test("a dark part follows the nearest colour around it", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/#play");
  // Each pair both ways round, so that the order in the style sheet cannot decide.
  const colours = await page.evaluate(() => {
    const colourIn = (...names: string[]) => {
      let inside = document.body;
      for (const name of names) {
        const part = document.createElement("div");
        part.className = name;
        inside.append(part);
        inside = part;
      }
      inside.style.color = "var(--voice)";
      return getComputedStyle(inside).color;
    };
    return {
      red: colourIn("voice-red", "darkroom"),
      blue: colourIn("voice-blue", "darkroom"),
      redInBlue: colourIn("voice-blue", "voice-red", "darkroom"),
      blueInRed: colourIn("voice-red", "voice-blue", "darkroom"),
      onPaper: colourIn("voice-red"),
    };
  });
  expect(colours.red).not.toBe(colours.blue);
  expect(colours.red).not.toBe(colours.onPaper);
  expect(colours.redInBlue).toBe(colours.red);
  expect(colours.blueInRed).toBe(colours.blue);
});

test("a line or a piece can be kept secret, and starts so for someone away", async ({ page }) => {
  await open(page, "/#play");
  await look(page, "Ivo");
  const only = ledger(page).getByRole("switch", { name: "Only Ivo and the narrator know" });
  const knife = ledger(page).getByRole("button", { name: /^Thin knife/ });
  await expect(knife).toHaveText(/Only Ivo and the narrator know/);
  await knife.click();
  await only.click();
  await expect(knife).not.toHaveText(/Only Ivo/);
  await ledger(page).getByRole("button", { name: /^Feeling/ }).click();
  await expect(ledger(page).getByRole("switch", { name: "Lock" })).toBeVisible();
  await expect(only).toHaveCount(0);
  const doing = ledger(page).getByRole("button", { name: /^Doing/ });
  await doing.click();
  await only.click();
  await expect(doing).toHaveText(/Only Ivo and the narrator know/);

  await ledger(page).getByRole("button", { name: /^Pell/ }).click();
  await ledger(page).getByRole("textbox", { name: "Add a line" }).fill("Owes");
  await page.keyboard.press("Enter");
  await expect(ledger(page).getByRole("switch", { name: "Only Pell and the narrator know" })).toBeChecked();
});
