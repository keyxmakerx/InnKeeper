import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export const sizes = { computer: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

/** Opens the gallery and collects anything the browser complains about. */
export async function open(page: Page, path = "/"): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return problems;
}

/** Waits until nothing is fading or gliding. What goes on for ever, such as a lamp
    that breathes, is not waited for, and what was cut short is over. */
export const settled = (page: Page) =>
  page.evaluate(async () => {
    const busy = () =>
      document
        .getAnimations()
        .filter((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity);
    while (busy().length) await Promise.allSettled(busy().map((a) => a.finished));
  });

export async function expectAccessible(page: Page) {
  await settled(page); // or a colour is measured halfway
  // What does not fit in a window is cut off, and nothing says so.
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll("dialog[open] .body")].filter((body) => body.scrollWidth > body.clientWidth).map((body) => body.closest("dialog")!.querySelector("h2")?.textContent),
  );
  expect(cut, "windows that are too narrow for what is in them").toEqual([]);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`)).toEqual([]);
}
