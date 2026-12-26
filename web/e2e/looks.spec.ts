import { expect, test } from "@playwright/test";
import type { Lines, Look } from "../src/ui/theme";
import { cutOff, expectAccessible, open, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8091" });

const looks: Look[] = ["velvet", "block", "ink"];
const lines: Lines[] = ["text", "cards", "bubbles"];

/** The other tests see one look. These see the main screens in each. */
const screens = {
  parts: "/",
  front: "/#front",
  shelf: "/#stories",
  pieces: "/#library",
  playing: "/#play",
  door: "/#door",
  tools: "/#tools",
};

for (const look of looks) {
  for (const [size, viewport] of Object.entries(sizes)) {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`the main screens are readable and whole: ${look}, ${size}, ${colorScheme}`, async ({ browser }) => {
        test.slow();
        for (const [name, path] of Object.entries(screens)) {
          const context = await browser.newContext({
            baseURL: "http://localhost:8091",
            viewport,
            colorScheme,
            reducedMotion: "reduce",
          });
          const page = await context.newPage();
          const problems = await open(page, path);
          await page.evaluate((look) => {
            document.documentElement.dataset.look = look;
            return document.fonts.ready;
          }, look);
          await test.step(name, async () => {
            await expectAccessible(page);
            expect(await cutOff(page), "words that are cut off").toEqual([]);
            const wide = await page.evaluate(() => {
              const main = document.querySelector("main") ?? document.documentElement;
              return main.scrollWidth - main.clientWidth;
            });
            expect(wide, "scrolls sideways").toBe(0);
            expect(problems).toEqual([]);
          });
          await context.close();
        }
      });
    }
  }
}

for (const look of looks) {
  for (const set of lines) {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`a story can be read: ${look}, ${set}, ${colorScheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.setViewportSize(sizes.phone);
        await open(page, "/#play");
        await page.evaluate(([look, set]) => Object.assign(document.documentElement.dataset, { look, lines: set }), [
          look,
          set,
        ]);
        await page.getByRole("button", { name: "Read back" }).click();
        await expectAccessible(page);
        expect(await cutOff(page), "words that are cut off").toEqual([]);
      });
    }
  }
}
