import { expect, test } from "@playwright/test";
import { expectAccessible, open, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8091" });

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${size}, ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });

      for (const page_ of ["library", "browse"]) {
        test(`${page_} parts are readable, labelled and fit the screen`, async ({ page }) => {
          const problems = await open(page, `/#${page_}`);
          await expectAccessible(page);
          const over = await page
            .getByRole("main")
            .evaluate((main) => main.scrollWidth - main.clientWidth);
          expect(over).toBe(0);
          expect(problems).toEqual([]);
        });
      }

      test("the assistant's panel is readable and labelled", async ({ page }) => {
        await open(page, "/#library");
        await page.getByRole("button", { name: "Ask Keeper" }).click();
        await expect(page.getByRole("dialog", { name: "Keeper" })).toBeVisible();
        await expectAccessible(page);
      });
    });
  }
}

test("a section moves by keyboard and keeps the focus", async ({ page }) => {
  await open(page, "/#library");
  const down = page.getByRole("button", { name: "Move Appearance down" });
  await down.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Section name").nth(1)).toHaveValue("Appearance");
  await expect(down).toBeFocused();
  await expect(page.getByText("Appearance is now 2 of 3.")).toBeAttached();
});

test("a removed section can be put back", async ({ page }) => {
  await open(page, "/#library");
  await page.getByRole("group", { name: "How they talk", exact: true }).getByRole("button", { name: "Remove How they talk" }).click();
  await expect(page.getByLabel("Section name")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Undo" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Section name").nth(1)).toHaveValue("How they talk");
});

test("a new section starts private to the character", async ({ page }) => {
  await open(page, "/#library");
  await page.getByRole("button", { name: "Add a section" }).click();
  await expect(page.getByLabel("Section name").nth(3)).toBeFocused();
  await expect(page.getByLabel("Read by").nth(3)).toHaveValue("character");
});

test("a locked section cannot be changed, by hand or by the assistant", async ({ page }) => {
  await open(page, "/#library");
  const section = page.getByRole("group", { name: "What she hides", exact: true });
  await expect(section.getByRole("textbox", { name: "What she hides, text" })).not.toBeEditable();
  await expect(section.getByRole("button", { name: "Adjust with AI" })).toHaveCount(0);
  await expect(section.getByRole("button", { name: "Remove What she hides" })).toHaveCount(0);
});

for (const [what, wish] of [["new wording", "Darker"], ["a running request", "late"]] as const) {
  test(`${what} is dropped when Undo locks the section again`, async ({ page }) => {
    await open(page, "/#library");
    const section = page.getByRole("group", { name: "What she hides", exact: true });
    const text = section.getByRole("textbox", { name: "What she hides, text" });
    const before = await text.inputValue();
    await section.getByRole("button", { name: "Locked. Unlock What she hides" }).click();
    await section.getByRole("button", { name: "Adjust with AI" }).click();
    await section.getByRole("textbox", { name: "What should change" }).fill(wish);
    await page.keyboard.press("Enter");
    if (wish === "late") await expect(section.getByText("Writing…")).toBeVisible();
    else await expect(section.getByRole("button", { name: "Keep" })).toBeVisible();

    await section.getByRole("button", { name: "Undo" }).click();
    await expect(text).not.toBeEditable();
    await expect(section.getByRole("group", { name: "New wording for What she hides" })).toHaveCount(0);
    await expect(section.getByText("Writing…")).toHaveCount(0);

    // Nor is it waiting there once the section is unlocked.
    await section.getByRole("button", { name: "Locked. Unlock What she hides" }).click();
    await expect(section.getByRole("button", { name: "Adjust with AI" })).toHaveAttribute("aria-expanded", "false");
    await expect(section.getByRole("button", { name: "Keep" })).toHaveCount(0);
    await expect(text).toHaveValue(before);
  });
}

test("the assistant's text replaces nothing until it is kept", async ({ page }) => {
  await open(page, "/#library");
  const section = page.getByRole("group", { name: "How they talk", exact: true });
  const text = section.getByRole("textbox", { name: "How they talk, text" });
  const before = await text.inputValue();
  await section.getByRole("button", { name: "Adjust with AI" }).click();
  await section.getByRole("button", { name: "Darker" }).click();
  const draft = section.getByRole("group", { name: "New wording for How they talk" });
  await expect(draft).toBeFocused();
  await expect(text).toHaveValue(before);
  await draft.getByRole("button", { name: "Leave mine" }).click();
  await expect(text).toHaveValue(before);

  await section.getByRole("button", { name: "Adjust with AI" }).click();
  await section.getByRole("button", { name: "Darker" }).click();
  await draft.getByRole("button", { name: "Keep" }).click();
  await expect(text).toHaveValue(`${before} (darker)`);
});

test("a failed adjustment says so and changes nothing", async ({ page }) => {
  await open(page, "/#library");
  const section = page.getByRole("group", { name: "Appearance", exact: true });
  await section.getByRole("button", { name: "Adjust with AI" }).click();
  await page.keyboard.type("fail");
  await page.keyboard.press("Enter");
  await expect(section.getByText("That did not work. Your text has not changed.")).toBeVisible();

  const wish = section.getByRole("textbox", { name: "What should change" });
  await wish.fill("refuse");
  await wish.press("Enter");
  await expect(section.getByText("Lantern 12B declined to write this. Your text has not changed.")).toBeVisible();
  await wish.fill("say no");
  await wish.press("Enter");
  await expect(section.getByText("Your text has not changed.")).toHaveCount(0);
  await expect(section.getByRole("button", { name: "Adjust", exact: true })).toBeVisible();
});

test("a new text written for one reader is not kept for another", async ({ page }) => {
  await open(page, "/#library");
  const section = page.getByRole("group", { name: "Appearance", exact: true });
  const text = section.getByRole("textbox", { name: "Appearance, text" });
  const reader = section.getByRole("combobox", { name: "Read by" });
  const keep = section.getByRole("button", { name: "Keep" });
  await reader.selectOption("narrator");
  const before = await text.inputValue();
  const adjust = section.getByRole("button", { name: "Adjust with AI" });
  await adjust.click();
  await section.getByRole("button", { name: "Darker" }).click();
  await expect(keep).toBeVisible();
  // Writing on does not take it away, a new reader does.
  await text.fill(`${before} More.`);
  await expect(keep).toBeVisible();
  await reader.selectOption("everyone");
  await expect(keep).toHaveCount(0);

  // One that is still being written, and a change that comes from Undo.
  await adjust.click();
  const wish = section.getByRole("textbox", { name: "What should change" });
  await wish.fill("late");
  await wish.press("Enter");
  await expect(section.getByRole("button", { name: "Stop" })).toBeVisible();
  await section.getByRole("button", { name: /^Undo/ }).click();
  await expect(reader).toHaveValue("narrator");
  await expect(section.getByRole("button", { name: "Stop" })).toHaveCount(0);
  await expect(keep).toHaveCount(0);
  await expect(text).toHaveValue(`${before} More.`);
});

test("which AI will read a section is said before it is asked", async ({ page }) => {
  await open(page, "/#library");
  const section = page.getByRole("group", { name: "Appearance", exact: true });
  await section.getByRole("button", { name: "Adjust with AI" }).click();
  await expect(section.getByRole("textbox", { name: "What should change" })).toHaveAccessibleDescription(/^Goes to Lantern 12B/);
  await expectAccessible(page);
});

test("a note for no AI cannot be adjusted by one", async ({ page }) => {
  await open(page, "/#library");
  const section = page.getByRole("group", { name: "Appearance", exact: true });
  const adjust = section.getByRole("button", { name: "Adjust with AI" });
  await adjust.click();
  await section.getByRole("button", { name: "Darker" }).click();
  await expect(section.getByRole("button", { name: "Keep" })).toBeVisible();
  const reader = section.getByRole("combobox", { name: "Read by" });
  const before = await reader.inputValue();
  await reader.selectOption("nobody");
  await expect(adjust).toHaveCount(0);
  await expect(section.getByRole("button", { name: "Keep" })).toHaveCount(0);
  await reader.selectOption(before);
  await expect(adjust).toHaveAttribute("aria-expanded", "false");
});

test("importance is chosen with the arrow keys", async ({ page }) => {
  await open(page, "/#library");
  await page.getByRole("radio", { name: "Important" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Critical" })).toBeChecked();
  await expect(page.getByText("Left out last.")).toBeVisible();
});

test("trigger words are added and removed from the keyboard", async ({ page }) => {
  await open(page, "/#library");
  const box = page.getByRole("textbox", { name: "Trigger words" });
  await box.focus();
  await page.keyboard.type("lantern,inn");
  await page.keyboard.press("Enter");
  const words = page.getByRole("list", { name: "Trigger words, added" }).getByRole("listitem");
  await expect(words).toHaveText(["key", "brass", "lantern", "inn"]);
  await page.getByRole("button", { name: "Remove brass" }).press("Enter");
  await expect(words).toHaveText(["key", "lantern", "inn"]);
  await expect(box).toBeFocused();
});

test("links are found and picked from the keyboard", async ({ page }) => {
  await open(page, "/#library");
  const box = page.getByRole("combobox", { name: "Links" });
  await box.focus();
  await page.keyboard.type("the");
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(3);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("listbox").getByRole("option", { selected: true })).toContainText("The Brass Key");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Remove The Brass Key" })).toBeVisible();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(0);
});

test("a setting shows where it comes from and can go back", async ({ page }) => {
  await open(page, "/#library");
  const slider = page.getByRole("slider", { name: "Temperature" });
  await expect(slider).toHaveAttribute("aria-valuetext", "0.80");
  await slider.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "0.85");
  await page.getByRole("button", { name: "Use this story: Temperature" }).click();
  await expect(slider).toHaveAttribute("aria-valuetext", "0.80");
  await expect(page.getByRole("slider", { name: "Top K" })).toBeDisabled();
  await expect(page.getByText("Not used by this model.")).toBeVisible();
});

test("a list of 2,000 draws only what is near the screen", async ({ page }) => {
  await open(page, "/#browse");
  const list = page.getByRole("list", { name: "Characters" });
  const rows = list.getByRole("listitem");
  await expect(rows.first()).toHaveAttribute("aria-setsize", "2000");
  expect(await rows.count()).toBeLessThan(120);

  // The one in use stays, or the keyboard would lose its place.
  await page.getByRole("link", { name: "Guest 3", exact: true }).focus();
  await page.getByRole("main").evaluate((main) => main.scrollTo(0, main.scrollHeight));
  await expect(page.getByRole("link", { name: "Guest 2000", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Guest 3", exact: true })).toBeFocused();
  expect(await rows.count()).toBeLessThan(120);

  await page.getByRole("searchbox").fill("guest 1999");
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Guest 1999" })).toBeInViewport();
});

test("the assistant's panel closes on Escape and gives the focus back", async ({ page }) => {
  await open(page, "/#library");
  const opener = page.getByRole("button", { name: "Ask Keeper" });
  await opener.press("Enter");
  await expect(page.getByRole("dialog", { name: "Keeper" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Keeper" })).toBeHidden();
  await expect(opener).toBeFocused();
});

test("on a phone the assistant is pulled up and pushed down", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await open(page, "/#library");
  const panel = page.getByRole("dialog", { name: "Keeper" });
  const box = (await page.getByRole("button", { name: "Ask Keeper" }).boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 30, box.y - 60, { steps: 4 });
  await page.mouse.up();
  await expect(panel).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  const top = (await panel.boundingBox())!.y;
  await page.mouse.move(195, top + 12);
  await page.mouse.down();
  await page.mouse.move(195, top + 160, { steps: 4 });
  await page.mouse.up();
  await expect(panel).toBeHidden();
});
