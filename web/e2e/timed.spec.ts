import { expect, type Page, test } from "@playwright/test";
import type { SavedService } from "../src/app/ai/mine.svelte";
import type { Data } from "../src/app/data";
import { button, join, someone } from "./account/people";
import { beginStory } from "./chat/play";
import { PretendService, say } from "./chat/service";
import { expectAccessible, sizes } from "./gallery/checks";

// An event that is planned for a time in the story, from the story's page to the
// narrator who is told of it.
test.use({ baseURL: "http://localhost:8095", contextOptions: { reducedMotion: "reduce" } });

let service: PretendService;
test.beforeEach(async () => { service = await PretendService.start(); });
test.afterEach(() => service.stop());

const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
const newest = (page: Page) => page.getByRole("article").last();
const at = (time: string, words: string) => say(`[Now: ${time} | The common room]\n${words}`, "\n[Next: Sam]");
const sent = () => service.asked.at(-1)!.messages.map((one) => one.content).join("\n");

async function write(page: Page, text: string) {
  await box(page).fill(text);
  await button(page, "Send").click();
}

/** Pictures in the three looks, if somebody asked for them. */
async function picture(page: Page, name: string) {
  if (!process.env.PICTURES) return;
  const before = page.viewportSize()!;
  for (const [size, viewport] of Object.entries(sizes)) {
    await page.setViewportSize(viewport);
    for (const look of ["velvet", "block", "ink"]) {
      await page.evaluate((look) => (document.documentElement.dataset.look = look), look);
      await page.getByText(/^Today is day|^In the story it is day/).first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${look}.png` });
    }
  }
  await page.setViewportSize(before);
}

test("an event is planned for a day of the story, and begins when the story skips there", async ({ page }) => {
  test.slow();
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
  service.answers = [at("Day 2, noon", "“Soup is ready.”")];
  await write(page, "“Good day.”");
  await button(page, "Allow for this story").click();
  await expect(newest(page)).toContainText("Soup is ready");

  const played = page.url();
  await page.goto(`${played}/write`);
  await button(page, "New event").click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("The lantern feast");
  const when = page.getByRole("region", { name: "When it starts" });
  await when.getByRole("button", { name: "Time in the story" }).click();
  await expect(when).toContainText("Today is day 2, noon.");
  await expect(when.getByRole("spinbutton", { name: "Day of the story" })).toHaveValue("3");

  // A day that is over, and then one counted from today.
  await when.getByRole("spinbutton", { name: "Day of the story" }).fill("1");
  await when.getByRole("spinbutton", { name: "Day of the story" }).press("Tab");
  await expect(when).toContainText("Day 1 is over in this story");
  await when.getByRole("combobox", { name: "On which day" }).selectOption("In so many days");
  await when.getByRole("spinbutton", { name: "Days from today" }).fill("2");
  await when.getByRole("spinbutton", { name: "Days from today" }).press("Tab");
  await when.getByRole("combobox", { name: "At what time" }).selectOption("On the clock");
  await when.getByLabel("Time on the clock").fill("19:30");
  await expect(when).toContainText(/This is day 4 at 7:30\sPM\./);
  await expectAccessible(page);
  await picture(page, "event");
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

  await page.goto(played);
  await expect(box(page)).toBeVisible();
  // The list beside the story says when it is due.
  await button(page, "Turns and settings").click();
  const settings = page.getByRole("dialog").last();
  await settings.getByRole("button", { name: /^Events/ }).click();
  await expect(settings).toContainText("In the story it is day 2, noon.");
  await expect(settings).toContainText(/Planned for day 4 at 7:30\sPM/);
  await picture(page, "list");
  await page.keyboard.press("Escape");
  service.answers = [at("Day 3, evening", "“An early night.”")];
  await write(page, "“Anything tomorrow?”");
  await expect(newest(page)).toContainText("An early night");
  await expect(page.getByText("“The lantern feast” begins.")).toHaveCount(0);
  service.answers = [at("Two days later, morning", "The snow has stopped.")];
  await write(page, "I sleep for a long time.");
  await expect(newest(page)).toContainText("The snow has stopped.");
  await expect(page.getByText("“The lantern feast” begins.")).toBeVisible();
  service.answers = [say("Lanterns hang from every beam.", "\n[Next: Sam]")];
  await write(page, "I look around.");
  await expect(newest(page)).toContainText("Lanterns hang");
  expect(sent()).toContain("The lantern feast");
});
