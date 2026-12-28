import { expect, type Page, test } from "@playwright/test";
import type { SavedService } from "../src/app/ai/mine.svelte";
import type { Data } from "../src/app/data";
import { button, join, someone } from "./account/people";
import { beginStory } from "./chat/play";
import { PretendService, say } from "./chat/service";

test.use({ baseURL: "http://localhost:8095", contextOptions: { reducedMotion: "reduce" } });

let service: PretendService;
test.beforeEach(async () => { service = await PretendService.start(); });
test.afterEach(() => service.stop());

const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
const newest = (page: Page) => page.getByRole("article").last();
const here = (page: Page) => page.getByRole("dialog", { name: "Here" });
const YOURS = "\n[Next: Sam]";
const at = (time: string, place: string, words: string) => say(`[Now: ${time} | ${place}]\n${words}`, YOURS);
/** How the engine begins the words that let something pass. */
const PASSES = "What Sam does now takes a while";
const sent = () => service.asked.at(-1)!.messages.map((one) => one.content).join("\n");

async function play(page: Page) {
  await join(page, someone(), "e2e-chat-data");
  await page.waitForFunction(() => "data" in window);
  const own: SavedService = {
    name: "Lamp under the stairs", kind: "openai_compatible", base_url: `${service.address}/v1`, key: null,
    models: [{ id: "small-lantern", name: "small-lantern", context_tokens: 8000 }], no_retention: true,
  };
  await page.evaluate((content) => (window as unknown as { data: Data }).data.save({ collection: "provider", parent: null, content }), own);
  await page.getByRole("button", { name: /Snowed In at the Lantern/ }).click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Sam");
  await button(page, "Add").click();
  await beginStory(page);
  await expect(box(page)).toBeVisible();
}
async function write(page: Page, text: string) {
  await box(page).fill(text);
  await button(page, "Send").click();
}

test("a journey passes, and the time, the map and the Ledger go along", async ({ page }) => {
  await play(page);
  service.answers = [
    at("First evening", "The common room", "“Evening,” says Marta."),
    at("First evening", "The common room", "“Quiet night.”"),
  ];
  service.forms = [{ "Osric Vane": { heading: "the stables" }, "Marta Quill": { doing: "drying the plates" } }];
  await write(page, "“Good evening.”");
  await button(page, "Allow for this story").click();
  await expect(newest(page)).toContainText("says Marta");
  await expect(page.getByText("Osric Vane leaves for the stables.")).toBeVisible();
  await write(page, "“Any news?”");
  await expect(newest(page)).toContainText("Quiet night");
  expect(sent()).not.toContain(PASSES);

  // The words that "Go there" on the map puts into the box.
  await page.getByRole("button", { name: /^Place: / }).click();
  await here(page).getByRole("button", { name: /^Greywether Pass/ }).click();
  await expect(box(page)).toHaveValue("I go to Greywether Pass.");
  // She was coming along, and now stays.
  await button(page, "Marta Quill comes along").click();
  service.answers = [at("Next morning", "Greywether Pass", "The climb takes all night.")];
  await button(page, "Send").click();
  await expect(newest(page)).toContainText("The climb takes all night.");
  expect(sent()).toContain(PASSES);
  await expect(page.getByRole("button", { name: "Place: Greywether Pass" })).toBeVisible();

  // Whoever talks stays, at the new time and place.
  service.answers = [say("“Cold.”", YOURS)];
  await write(page, "“How far is it to the hut?”");
  await expect(newest(page)).toContainText("Cold.");
  expect(sent()).not.toContain(PASSES);
  expect(sent()).toContain("[Now: Next morning | Greywether Pass]");
  await expect.poll(() => JSON.stringify(service.read)).toContain("Next morning, Greywether Pass");

  await page.getByRole("button", { name: /^Place: / }).click();
  await here(page).getByRole("button", { name: "Whole map" }).click();
  const map = page.getByRole("main");
  await expect(map).toContainText("Pim Hallow is here now");
  await expect(map).toContainText("Marta Quill is last seen here");
  // The night was long enough for whoever had set out before it.
  await expect(map).toContainText("Osric Vane is said to be here");
});
