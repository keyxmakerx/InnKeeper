import { expect, type Locator, type Page } from "@playwright/test";

/** Opens what can be done with a line, the newest one unless told. */
export async function touch(page: Page, line: Locator = page.getByRole("article").last()): Promise<Locator> {
  const sheet = page.getByRole("dialog", { name: /line$/ });
  // While it is still being written there is nothing to do with it.
  await expect(line).toHaveAttribute("aria-busy", "false");
  await line.click({ position: { x: 12, y: 8 } });
  await sheet.waitFor();
  return sheet;
}
/** Does one thing with it. */
export async function change(page: Page, what: string, line?: Locator) {
  await (await touch(page, line)).getByRole("button", { name: what, exact: true }).click();
}
/** The talk about the story, which is not in the script. */
export const talk = (page: Page) => page.getByRole("dialog", { name: "Beside the story" });
/** Says something about the story, with the tab above the message box. */
export async function wish(page: Page, words: string) {
  const beside = talk(page);
  if (!(await beside.isVisible())) await page.getByRole("button", { name: /^Talk about the story/ }).click();
  await beside.getByRole("textbox", { name: "Your message about the story" }).fill(words);
  await beside.getByRole("button", { name: "Send", exact: true }).click();
}
/** Unfolds one of the parts of "Turns and settings", which is open. */
export async function unfold(page: Page, part: "How it is told" | "Who speaks when" | "Memory, Ledger and lore" | "What you see" | "Events" | "Who may read it") {
  await page.getByRole("dialog", { name: "Turns and settings" }).getByRole("button", { name: new RegExp(`^${part}`) }).click();
}
/** What stands beside the story on a computer is behind "Here" on a phone. */
export async function beside(page: Page, what: string) {
  if (page.viewportSize()!.width <= 640) await page.getByRole("button", { name: "Here", exact: true }).click();
  await page.getByRole("button", { name: what, exact: true }).click();
}
