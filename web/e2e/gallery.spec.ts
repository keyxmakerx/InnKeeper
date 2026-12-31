import { expect, test } from "@playwright/test";
import { expectAccessible, open, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8091" });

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
  expect(loaded.join()).toContain("Figtree");
  expect(loaded.join()).toContain("Alegreya Sans");
  // Each look brings its own, and nobody loads those of the others.
  expect(loaded.join()).not.toMatch(/Archivo|Bitter|Londrina/);
});

test("a chosen theme wins over the device", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page);
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await background();
  await page.getByRole("radio", { name: "Dark" }).check();
  const dark = await background();
  expect(dark).not.toBe(light);
  await page.getByRole("radio", { name: "Device" }).check();
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await background()).toBe(dark);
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
  await nav.getByRole("link", { name: "Yours" }).focus();
  await page.keyboard.press("Enter");
  await expect(nav.locator("[aria-current=page]")).toHaveText("Yours");
});

test("the arrow keys move between segments", async ({ page }) => {
  await open(page);
  await page.getByRole("radio", { name: "Velvet" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Block" })).toBeChecked();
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

test("a key is hidden without looking like a password to a password manager", async ({ page }) => {
  await open(page);
  const field = page.getByLabel("Key", { exact: true });
  await expect(field).toHaveAttribute("type", "text");
  await expect(field).toHaveAttribute("autocomplete", "off");
  await expect(field).toHaveAttribute("data-bwignore", "true");
  await expect(field).toHaveCSS("-webkit-text-security", "disc");
  await page.getByRole("button", { name: "Show key" }).click();
  await expect(field).toHaveCSS("-webkit-text-security", "none");
  await expect(field).toHaveValue("sk-otter-1");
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
  // Just after it opened, a press beside it counts as the second of a double click.
  await page.waitForTimeout(500);
  await page.mouse.click(5, 5);
  await expect(dialog).toBeHidden();
});

test("a double click opens a dialog and leaves it open", async ({ page }) => {
  await open(page);
  const opener = page.getByRole("button", { name: "Rename", exact: true });
  const dialog = page.getByRole("dialog", { name: "Rename character" });
  // The second press has to land beside the dialog, which is lower on a phone.
  await page.setViewportSize(sizes.phone);
  await opener.evaluate((button) => button.scrollIntoView({ block: "start" }));
  const { x, y } = (await opener.boundingBox())!;
  await page.mouse.dblclick(x + 10, y + 10);
  await expect(dialog).toBeVisible();
  expect((await dialog.boundingBox())!.y).toBeGreaterThan(y + 10);
  await page.waitForTimeout(500);
  await expect(dialog).toBeVisible();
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

test("a choice keeps its height in a dialog that scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await open(page);
  await page.getByRole("button", { name: "Rules by group" }).click();
  for (const look of ["velvet", "block", "ink"]) {
    await page.evaluate((look) => (document.documentElement.dataset.look = look), look);
    const choice = page.getByRole("group", { name: "Whose rules" });
    const hidden = await choice.evaluate((box) => box.scrollHeight - box.clientHeight);
    expect(hidden, look).toBe(0);
    expect((await choice.boundingBox())!.height, look).toBeGreaterThanOrEqual(44);
  }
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
