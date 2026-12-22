import { expect, type Page, test } from "@playwright/test";
import { expectAccessible, open, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8091" });

async function add(page: Page, name: string, description = "") {
  await page.getByRole("button", { name: "Add a persona" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Description").fill(description);
  await page.keyboard.press("Tab");
  await page.getByRole("button", { name: "Add", exact: true }).click();
}

test("a new persona is added and picked", async ({ page }) => {
  const problems = await open(page, "/#personas");
  await add(page, "Robin", "A traveller with wet boots.");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("radio", { name: "Robin" })).toBeChecked();
  await add(page, "Sam");
  await expect(page.getByRole("radio", { name: "Sam" })).toBeChecked();
  await expect(page.getByText("No description")).toBeVisible();
  await page.getByRole("radio", { name: "Robin" }).check();
  await expect(page.getByRole("radio", { name: "Sam" })).not.toBeChecked();
  expect(problems).toEqual([]);
});

test("a name is needed, and Enter in it adds", async ({ page }) => {
  await open(page, "/#personas");
  await page.getByRole("button", { name: "Add a persona" }).click();
  await page.getByLabel("Name").press("Enter");
  await expect(page.getByText("Give them a name.")).toBeVisible();
  await page.getByLabel("Name").fill("Robin");
  await page.getByLabel("Name").press("Enter");
  await expect(page.getByRole("radio", { name: "Robin" })).toBeChecked();
});

test("nothing is lost when saving fails", async ({ page }) => {
  await open(page, "/#personas");
  await page.getByRole("switch", { name: "Saving fails" }).check();
  await add(page, "Robin", "A traveller with wet boots.");
  await expect(page.getByText("That could not be saved.")).toBeVisible();
  await expect(page.getByLabel("Name")).toHaveValue("Robin");
  await expect(page.getByLabel("Description")).toHaveValue("A traveller with wet boots.");
});

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${size}, ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });

      test("personas are readable and labelled", async ({ page }) => {
        await open(page, "/#personas");
        await expectAccessible(page);
        await page.getByRole("button", { name: "Add a persona" }).click();
        await page.getByLabel("Name").press("Enter");
        await expectAccessible(page);
        await page.keyboard.press("Escape");
        await add(page, "Robin", "A traveller with wet boots and a borrowed coat. ".repeat(6));
        await expect(page.getByRole("dialog")).toBeHidden();
        await expectAccessible(page);
        const main = page.getByRole("main");
        expect(await main.evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
      });
    });
  }
}
