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

/** Words that end at the edge of the screen or of a box, where nobody can scroll to them. */
export const cutOff = (page: Page) =>
  page.evaluate(() => {
    const isUnseen = (box: Element | null): boolean =>
      box !== null && ((box.clientWidth === 1 && box.clientHeight === 1) || isUnseen(box.parentElement));
    const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const cut = new Set<string>();
    for (let node = words.nextNode(); node; node = words.nextNode()) {
      const text = node.textContent!.trim();
      const parent = node.parentElement!;
      if (!text || !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (parent.closest(".unseen, svg, [inert]")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const { left, right, width } = range.getBoundingClientRect();
      // Nothing to see, or words that are only read aloud.
      if (width === 0 || isUnseen(parent)) continue;
      let edges = [0, innerWidth];
      for (let box: Element | null = parent; box; box = box.parentElement) {
        const { overflowX, textOverflow, position } = getComputedStyle(box);
        // It can be scrolled to, or says with three dots that there is more.
        if (overflowX === "auto" || overflowX === "scroll" || textOverflow === "ellipsis") {
          if (box.scrollWidth > box.clientWidth) edges = [-Infinity, Infinity];
          break;
        }
        if (overflowX === "hidden" || overflowX === "clip") {
          const { left, right } = box.getBoundingClientRect();
          edges = [Math.max(edges[0]!, left), Math.min(edges[1]!, right)];
        }
        if (position === "fixed") break;
      }
      if (left < edges[0]! - 1 || right > edges[1]! + 1) cut.add(text.slice(0, 60));
    }
    return [...cut];
  });

export async function expectAccessible(page: Page) {
  await settled(page); // or a colour is measured halfway
  // What does not fit in a window is cut off, and nothing says so.
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll("dialog[open] .body")].filter((body) => body.scrollWidth > body.clientWidth).map((body) => body.closest("dialog")!.querySelector("h2")?.textContent),
  );
  expect(cut, "windows that are too narrow for what is in them").toEqual([]);
  // What is below the fold of a fixed box counts as out of sight, and is not looked at.
  const place = (position: string) => page.evaluate((to) => document.querySelector<HTMLElement>(".frame")?.style.setProperty("position", to), position);
  await place("absolute");
  const { violations } = await new AxeBuilder({ page }).analyze();
  await place("");
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`)).toEqual([]);
}
