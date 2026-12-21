import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

test.use({ baseURL: "http://localhost:8091" });

const sizes = { computer: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

/** Opens the gallery and collects anything the browser complains about. */
async function open(page: Page, path = "/"): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return problems;
}

async function expectAccessible(page: Page) {
  // Colours are only measured once nothing is fading in.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`)).toEqual([]);
}

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${size}, ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });

      test("the parts are readable, labelled and fit the screen", async ({ page }) => {
        const problems = await open(page);
        await expectAccessible(page);
        await page.getByRole("switch", { name: "Slim navigation" }).check();
        await expectAccessible(page);
        expect(
          await page.getByRole("main").evaluate((main) => main.scrollWidth - main.clientWidth),
        ).toBe(0);
        expect(problems).toEqual([]);
      });

      test("the admin frame is readable and labelled", async ({ page }) => {
        const problems = await open(page, "/#tools");
        await expectAccessible(page);
        expect(problems).toEqual([]);
      });

      test("an open dialog is readable and labelled", async ({ page }) => {
        await open(page);
        for (const [button, dialog] of [
          ["Rename", "Rename character"],
          ["House rules", "House rules"],
          ["Delete", "Delete Wren Aldous?"],
        ] as const) {
          await page.getByRole("button", { name: button, exact: true }).click();
          await expect(page.getByRole("dialog", { name: dialog })).toBeVisible();
          await expectAccessible(page);
          await page.keyboard.press("Escape");
        }
      });
    });
  }
}

test("our own fonts load under the content policy", async ({ page }) => {
  await open(page);
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family);
  });
  expect(loaded.join()).toContain("Grenze");
  expect(loaded.join()).toContain("Hanken Grotesk");
});

test("a chosen theme wins over the device", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page);
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await background()).toBe("rgb(235, 229, 227)");
  await page.getByRole("radio", { name: "Dark" }).check();
  expect(await background()).toBe("rgb(26, 17, 21)");
});

test("the skip button jumps past the navigation", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Skip to the page" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
});

test("the navigation says which page is open", async ({ page }) => {
  await open(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Library" }).focus();
  await page.keyboard.press("Enter");
  await expect(nav.locator("[aria-current=page]")).toHaveText("Library");
});

test("the arrow keys move between segments", async ({ page }) => {
  await open(page);
  await page.getByRole("radio", { name: "Ember" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Moss" })).toBeChecked();
});

test("sliders and switches work from the keyboard", async ({ page }) => {
  await open(page);
  const slider = page.getByRole("slider", { name: "Context" });
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "17,000 tokens");
  const toggle = page.getByRole("switch", { name: "Tell me when a story moves on" });
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).not.toBeChecked();
});

test("a busy button keeps focus and ignores presses", async ({ page }) => {
  await open(page);
  const save = page.getByRole("button", { name: "Save" });
  await save.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(save).toBeFocused();
  await expect(page.getByText("Pressed 1 times")).toBeVisible();
});

test("a password can be shown, and its error is read with it", async ({ page }) => {
  await open(page);
  const field = page.getByRole("textbox", { name: "Password", exact: true });
  await field.fill("too short");
  await expect(field).toHaveAccessibleDescription("Use 12 characters or more.");
  await expect(field).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(field).toHaveAttribute("type", "text");
  await expect(field).toHaveValue("too short");
});

test("a dialog holds focus, closes on Escape and gives focus back", async ({ page }) => {
  await open(page);
  const opener = page.getByRole("button", { name: "Rename", exact: true });
  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Rename character" });
  await expect(dialog.getByRole("textbox", { name: "New name" })).toBeFocused();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest("main"))).toBeNull();
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  // It opens again, so the caller was told that it closed.
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(dialog).toBeHidden();
});

test("a dialog that needs an answer cannot be brushed aside", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Delete Wren Aldous?" });
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Keep" }).click();
  await expect(dialog).toBeHidden();
});

test("a long dialog scrolls inside the screen", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await open(page);
  await page.getByRole("button", { name: "House rules" }).click();
  await expect(page.getByRole("button", { name: "Close" })).toBeInViewport();
  const last = page.getByText("Rule 24.");
  await expect(last).not.toBeInViewport();
  await page.keyboard.press("End");
  await expect(last).toBeInViewport();
});
