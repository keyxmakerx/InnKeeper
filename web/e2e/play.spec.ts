import { expect, type Page, test } from "@playwright/test";
import { cutOff, expectAccessible, open, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8091" });

/** The parts one plays with, as the app puts them together. What the characters do is
    pretended here: who speaks when is tested in the chat tests, with the real engine. */
const log = (page: Page) => page.getByRole("region", { name: "The story", exact: true });
const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
const ledger = (page: Page) => page.getByRole("dialog", { name: "Ledger" });
const bar = (page: Page) => page.getByRole("group", { name: "While you play" });
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

/** Opens the Ledger, on a phone through "Here", and there somebody's page. */
async function look(page: Page, name?: string) {
  if (page.viewportSize()!.width < 1000) await press(page, "Here");
  await press(page, "Ledger");
  if (name) await ledger(page).getByRole("button", { name: new RegExp(`^${name}`) }).click();
}

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${size}, ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });

      test("playing is readable, labelled and fits", async ({ page }) => {
        const problems = await open(page, "/#play");
        await expectAccessible(page);
        await expect(box(page)).toBeInViewport({ ratio: 1 });
        await press(page, "OOC, out of character");
        await expectAccessible(page);
        await expect(box(page)).toBeInViewport({ ratio: 1 });
        expect(await log(page).evaluate((part) => part.scrollWidth - part.clientWidth)).toBe(0);
        await press(page, "Turns and settings");
        await expect(page.getByRole("dialog", { name: "Turns and settings" })).toBeVisible();
        await expectAccessible(page);
        await page.keyboard.press("Escape");
        await look(page);
        await expectAccessible(page);
        await ledger(page).getByRole("button", { name: /^Tam/ }).click();
        await ledger(page).getByRole("button", { name: /^Brown cloak/ }).click();
        await expectAccessible(page);
        expect(await ledger(page).evaluate((part) => part.scrollWidth - part.clientWidth)).toBe(0);
        expect(problems).toEqual([]);
      });

      test("a dozen people fit, and each of them can be asked", async ({ page }) => {
        await open(page, "/#play-12");
        if (size === "phone") {
          const faces = page.getByRole("group", { name: "Who is here" });
          await expect(faces.getByRole("button", { name: "Tam answers next" })).toBeVisible();
          await expect(faces.getByRole("button", { name: "Maren answers next" })).toHaveCount(0);
          await expectAccessible(page);
          await faces.getByRole("button", { name: "Everybody here, 8 more" }).press("Enter");
        }
        const people = page.getByRole("list", { name: "In the scene" });
        await expect(people.getByRole("button", { name: /answers next$/ })).toHaveCount(12);
        await expectAccessible(page);
        await people.getByRole("button", { name: "Maren answers next" }).press("Enter");
        await expect(page.getByRole("dialog")).toBeHidden();
        await expect(page.getByText("Maren speaks next.")).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
      });

      test("whoever writes next is readable, and what is said beside the story looks unlike it", async ({ page }) => {
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await open(page, "/#play");
        await press(page, "Let them talk");
        await box(page).fill("Hold on");
        await expect(page.getByText("Wren waits while you write")).toBeVisible();
        await expectAccessible(page);
        await press(page, "OOC, out of character");
        await press(page, "Send");
        const answer = page.getByRole("article", { name: "AI, out of character" }).last();
        await expect(answer).toContainText("the narrator reads it too");
        await expect(answer).toContainText("stay in this scene?");
        await expect(answer).toHaveClass(/aside/);
        await expectAccessible(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
      });
    });
  }
}

/** Else a phone's address bar slides away with it, and all is laid out anew at each step. */
test("the page itself has no height, so there is nothing to scroll but the story", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await open(page, "/#play");
  const high = () => page.evaluate(() => [document.body.offsetHeight, document.querySelector(".room")!.clientHeight]);
  expect(await high()).toEqual([0, sizes.phone.height]);
  await page.setViewportSize({ ...sizes.phone, height: 400 });
  await expect.poll(high).toEqual([0, 400]);
  await expect(box(page)).toBeInViewport({ ratio: 1 });
});

test("a story follows its end when words come just as the room for them gets larger", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await open(page, "/#play-long");
  const below = await log(page).evaluate(async (it) => {
    const frame = () => new Promise((next) => requestAnimationFrame(next));
    const soon = () => new Promise((next) => setTimeout(next));
    it.scrollTop = it.scrollHeight;
    for (let n = 0; n < 5; n += 1) await frame();
    document.querySelector<HTMLElement>(".foot")!.style.display = "none";
    await soon();
    // Before the browser tells of the new place.
    const words = document.createElement("p");
    words.style.height = "500px";
    it.querySelector("li:last-child")!.append(words);
    for (let n = 0; n < 5; n += 1) await frame();
    return it.scrollHeight - it.scrollTop - it.clientHeight;
  });
  expect(below).toBeLessThan(3);
});

test("the buttons under the box stay on one line, down to a small phone", async ({ page }) => {
  await open(page, "/#play");
  for (const width of [360, 390, 412, 450, 480]) {
    await page.setViewportSize({ width, height: 780 });
    const buttons = await bar(page).locator("button, a").all();
    expect(buttons).toHaveLength(5);
    const boxes = await Promise.all(buttons.map(async (one) => (await one.boundingBox())!));
    const middles = boxes.map(({ y, height }) => y + height / 2);
    expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(3);
    for (const [index, { x }] of boxes.entries()) {
      expect(x).toBeGreaterThanOrEqual(index ? boxes[index - 1]!.x + boxes[index - 1]!.width - 1 : 0);
    }
    expect(boxes.at(-1)!.x + boxes.at(-1)!.width).toBeLessThanOrEqual(width);
    expect(await cutOff(page)).toEqual([]);
  }
});

test("whoever is asked is marked and named, and can be let go again", async ({ page }) => {
  await open(page, "/#play");
  const tam = page.getByRole("button", { name: "Tam answers next" });
  const told = page.getByText("Tam speaks next.", { exact: true });
  await tam.press("Enter");
  await expect(tam).toHaveAttribute("aria-pressed", "true");
  await expect(told).toBeVisible();
  await tam.press("Enter");
  await expect(tam).toHaveAttribute("aria-pressed", "false");
  await expect(told).toHaveCount(0);

  const ask = page.getByRole("button", { name: "Ask the narrator" });
  await ask.press("Enter");
  await expect(ask).toHaveCount(0);
  await expect(page.getByText("Narrator speaks next.", { exact: true })).toBeVisible();
  // The button that was pressed goes away, and one can type on.
  await expect(box(page)).toBeFocused();
  await page.getByRole("button", { name: "Undo" }).press("Enter");
  await expect(ask).toBeVisible();
});

test("my turn holds them, and the box is ready to write in", async ({ page }) => {
  await open(page, "/#play");
  await page.getByRole("button", { name: "Let them talk" }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Wren is about to write." })).toBeAttached();
  await page.getByRole("button", { name: "My turn" }).press("Enter");
  await expect(page.getByText("Your turn. Wren waits.")).toBeVisible();
  await expect(box(page)).toBeFocused();
  await expect(page.getByRole("button", { name: "My turn" })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue" }).press("Enter");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "My turn" })).toBeVisible();
});

test("Enter sends, and Shift and Enter makes a line", async ({ page }) => {
  await open(page, "/#play");
  const all = await page.getByRole("article").count();
  await box(page).click();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article")).toHaveCount(all);
  await page.keyboard.type("One");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("Two");
  await page.keyboard.press("Enter");
  await expect(box(page)).toHaveValue("");
  await expect(box(page)).toBeFocused();
  await expect(page.getByRole("article").last()).toContainText(/One\s+Two/);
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
  await page.getByRole("button", { name: "OOC, out of character" }).press("Enter");
  await expect(page.getByText("Not part of the story. An AI outside it answers.")).toBeVisible();
  await page.getByLabel("Also read by").selectOption("Everyone");
  await box(page).fill("Slower, please.");
  await box(page).press("Enter");
  const mine = page.getByRole("article", { name: "You" }).filter({ hasText: "Slower, please." });
  await expect(mine).toContainText("Out of character, everyone in the scene reads it");
  await expect(page.getByRole("article", { name: "AI, out of character" }).last()).toContainText("everyone in the scene reads it");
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

test("a message opens by a tap or by keyboard, and not when words in it are selected", async ({ page }) => {
  await open(page, "/#play");
  const opened = page.getByText("What can be done with it opens here");
  const ivo = page.getByRole("article", { name: "Ivo" });
  const words = (await ivo.getByText("He turns a glass on the bar").boundingBox())!;
  const line = words.y + 10;
  await page.mouse.move(words.x + 40, line);
  await page.mouse.down();
  await page.mouse.move(words.x + 160, line, { steps: 5 });
  await page.mouse.up();
  expect(await page.evaluate(() => getSelection()!.toString())).not.toBe("");
  await expect(opened).toHaveCount(0);
  await page.mouse.click(words.x + 10, line);
  await expect(opened).toBeVisible();

  await page.reload();
  await expect(opened).toHaveCount(0);
  await ivo.getByRole("button", { name: "Change this message" }).press("Enter");
  await expect(opened).toBeVisible();
});

test("text is never a link or HTML", async ({ page }) => {
  await open(page, "/#play");
  await box(page).fill("<b>bold</b> https://notes.example/x");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(log(page).getByText("<b>bold</b>")).toBeVisible();
  await expect(log(page).getByRole("link")).toHaveCount(0);
});

test("10,000 messages keep the place while reading back", async ({ page }) => {
  await open(page, "/#play-long");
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
  await expect(box(page)).toHaveValue("");
  await expect(rows.last()).not.toContainText("Still here.");
  expect(await seen()).toBe(before);
  await page.getByRole("button", { name: "Newest" }).click();
  await expect(page.getByText("Still here.")).toBeInViewport();
});

test("the order of turns is changed by keyboard", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await open(page, "/#play");
  await page.getByRole("button", { name: "Turns and settings" }).press("Enter");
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
  await page.getByRole("slider", { name: "Limit for “Let them talk”" }).fill("5");
  await expectAccessible(page);
});

test("the Ledger marks what a round changed until it was seen", async ({ page }) => {
  await open(page, "/#play");
  await box(page).fill("Good evening.");
  await press(page, "Send");
  await page.getByRole("button", { name: "Ledger: Ivo’s shirt is open at the collar" }).click();
  await expect(ledger(page).getByRole("button", { name: "White shirt open at the collar Changed" })).toBeVisible();
  await ledger(page).getByRole("button", { name: /^Wren/ }).click();
  await expect(ledger(page).getByRole("button", { name: "Carries The key to the one room left New" })).toBeVisible();
  await page.keyboard.press("Escape");
  await look(page, "Wren");
  await expect(ledger(page).getByText("New", { exact: true })).toHaveCount(0);
});

test("a line can be corrected and locked", async ({ page }) => {
  await open(page, "/#play");
  await look(page, "Wren");
  const doing = ledger(page).getByRole("button", { name: /^Doing/ });
  await doing.press("Enter");
  await ledger(page).getByRole("textbox", { name: "Doing" }).fill("Hiding the good bottle");
  await ledger(page).getByRole("switch", { name: "Lock" }).click();
  await expect(doing).toHaveText(/Hiding the good bottle.*Locked/);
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

test("on a phone the Ledger goes from everyone to one page and back", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await open(page, "/#play-12");
  await look(page);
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
  await open(page);
  /** The colour of words on a picture, and on the page around it. */
  const colours = () =>
    page.locator("header.darkroom").first().evaluate((picture) =>
      [picture, picture.parentElement!].map((part) => {
        const words = document.createElement("i");
        words.style.color = "var(--ink)";
        part.append(words);
        const { color } = getComputedStyle(words);
        words.remove();
        return color;
      }),
    );
  const [onPicture, onPage] = await colours();
  await page.emulateMedia({ colorScheme: "dark" });
  const [stays, changes] = await colours();
  expect(stays).toBe(onPicture);
  expect(changes).not.toBe(onPage);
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
