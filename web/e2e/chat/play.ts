import { expect, type Page, test } from "@playwright/test";
import type { Data } from "../../src/app/data";
import type { SavedService } from "../../src/app/ai/mine.svelte";
import { button, join, someone } from "../account/people";
import { PretendService } from "./service";

/** The AI service of the test that runs now, and all that its page wrote into the console. */
export let service: PretendService;
export let said: string[];

/** Each file calls this once, before its tests. */
export function withService() {
  test.use({ baseURL: "http://localhost:8095", contextOptions: { reducedMotion: "reduce" } });
  test.beforeEach(async ({ page }) => {
    service = await PretendService.start();
    said = [];
    page.on("console", (message) => said.push(message.text()));
    page.on("pageerror", (error) => said.push(error.message));
  });
  test.afterEach(() => service.stop());
}

export const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
export const newest = (page: Page) => page.getByRole("article").last();
/** Ends the talk here: the AI says that it is Sam's turn. */
export const YOURS = "\n[Next: Sam]";
export const quiet = (page: Page) => expect(button(page, "Stop")).toHaveCount(0);
export const allow = (page: Page) => button(page, "Allow for this story").click();

export async function addService(page: Page, model = "small-lantern") {
  await page.waitForFunction(() => "data" in window);
  const own: SavedService = {
    name: "Lamp under the stairs",
    kind: "openai_compatible",
    base_url: `${service.address}/v1`,
    key: null,
    models: [
      { id: model, name: model, context_tokens: 8000 },
      { id: "small-compass", name: "small-compass", purpose: "decisions", context_tokens: null },
      { id: "small-brush", name: "small-brush", purpose: "pictures", context_tokens: null },
    ],
    no_retention: true,
  };
  await page.evaluate(
    (content) => (window as unknown as { data: Data }).data.save({ collection: "provider", parent: null, content }),
    own,
  );
}

/** Begins the story of this page. Who may read it is left open where the page asks, so
 * that its first message asks. */
export async function beginStory(page: Page, name = "Begin the story") {
  await button(page, name).click();
  const later = button(page, "Not now");
  await expect(later.or(box(page))).toBeVisible();
  if (await later.isVisible()) await later.click();
}

/** Signs up, and begins the inn story as Sam. */
export async function play(page: Page, model?: string) {
  await join(page, someone(), "e2e-chat-data");
  await addService(page, model);
  await page.getByRole("button", { name: /Snowed In at the Lantern/ }).click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Sam");
  await button(page, "Add").click();
  await beginStory(page);
  // Its first words can be read before the story is saved, the message box cannot.
  await expect(box(page)).toBeVisible();
  await expect(page.getByText("The wind slams the door")).toBeVisible();
}

export async function write(page: Page, text: string) {
  await box(page).fill(text);
  await button(page, "Send").click();
}
