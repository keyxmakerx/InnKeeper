import { expect, type Page, test } from "@playwright/test";
import type { SavedService } from "../src/app/ai/mine.svelte";
import type { Data } from "../src/app/data";
import { button, join, someone } from "./account/people";
import { beginStory } from "./chat/play";
import { begin, PretendService, say } from "./chat/service";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8095", contextOptions: { reducedMotion: "reduce" } });

let service: PretendService;
let said: string[];

test.beforeEach(async ({ page }) => {
  service = await PretendService.start();
  said = [];
  page.on("console", (message) => said.push(message.text()));
  page.on("pageerror", (error) => said.push(error.message));
});
test.afterEach(() => service.stop());

const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
const newest = (page: Page) => page.getByRole("article").last();
const here = (page: Page) => page.getByRole("dialog", { name: "Here" });
const YOURS = "\n[Next: Sam]";
const at = (place: string, words: string) => say(`[Now: First evening | ${place}]\n${words}`, YOURS);

/** Begins the inn story as Sam, with an AI that may read it. */
async function play(page: Page, context_tokens = 8000) {
  await join(page, someone(), "e2e-chat-data");
  await page.waitForFunction(() => "data" in window);
  const own: SavedService = {
    name: "Lamp under the stairs",
    kind: "openai_compatible",
    base_url: `${service.address}/v1`,
    key: null,
    models: [{ id: "small-lantern", name: "small-lantern", context_tokens }],
    no_retention: true,
  };
  await page.evaluate(
    (content) => (window as unknown as { data: Data }).data.save({ collection: "provider", parent: null, content }),
    own,
  );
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

test("the place opens what is here, and going somewhere takes along whoever comes", async ({ page }) => {
  await play(page);
  service.answers = [at("The common room", "Marta looks up."), at("Greywether Pass", "Snow, and more snow.")];
  await write(page, "Good evening.");
  await button(page, "Allow for this story").click();
  await expect(newest(page)).toContainText("Marta looks up.");

  await page.getByRole("button", { name: "Place: The common room" }).click();
  // The map knows whose room that is.
  await expect(here(page).getByRole("heading", { name: "The Lantern Inn" })).toBeVisible();
  await expect(here(page).getByRole("list", { name: "Who is here" })).toContainText("Marta");
  await here(page).getByRole("button", { name: /^Greywether Pass/ }).click();
  await expect(here(page)).toHaveCount(0);
  await expect(box(page)).toHaveValue("I go to Greywether Pass.");
  await expect(page.getByText("Going to Greywether Pass")).toBeVisible();
  await button(page, "Marta Quill comes along").click();
  await button(page, "Send").click();

  await expect(newest(page)).toContainText("Snow, and more snow.");
  await expect(page.getByText("Going to Greywether Pass")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Place: Greywether Pass" })).toBeVisible();
  await expect(page.getByRole("list", { name: "In the scene", exact: true })).not.toContainText("Marta");
  await expect(button(page, "Bring in Marta Quill")).toBeVisible();
  expect(said.join("\n")).not.toMatch(/Marta|Greywether|snow/i);
});

test("the map lies over the story, and leads back to it with the way in the message box", async ({ page }) => {
  await play(page);
  service.answers = [begin("“Well,” Marta begins,")];
  await write(page, "Tell me about the pass.");
  await button(page, "Allow for this story").click();
  await expect(newest(page)).toContainText("Marta begins,");
  await box(page).fill("Hm.");
  await page.getByRole("button", { name: /Place: / }).click();
  await here(page).getByRole("button", { name: "Whole map" }).click();
  await expect(page).toHaveTitle("Map · InnKeeper");
  await page.locator("[data-mark]").filter({ hasText: "Greywether Pass" }).click();
  await button(page, "Go there").click();
  // It is still being written, and nothing that was typed is gone.
  await expect(newest(page)).toContainText("Marta begins,");
  await expect(button(page, "Stop")).toBeVisible();
  await expect(box(page)).toHaveValue("Hm.\n\nI go to Greywether Pass.");
  await button(page, "Stay here").click();
  await expect(box(page)).toHaveValue("Hm.");
});

test("no window of the chat stays open over the map", async ({ page }) => {
  await play(page);
  await page.getByRole("button", { name: /Place: / }).click();
  await here(page).getByRole("button", { name: "Whole map" }).click();
  await expect(page).toHaveTitle("Map · InnKeeper");
  // To the story, a window open there, and with the browser's own way to the map again.
  await page.goBack();
  await button(page, "Turns and settings").first().click();
  await expect(page.getByRole("dialog", { name: "Turns and settings" })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveTitle("Map · InnKeeper");
  await page.locator("[data-mark]").filter({ hasText: "Greywether Pass" }).click();
  await button(page, "Go there").click();
  await expect(box(page)).toHaveValue("I go to Greywether Pass.");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a reply that goes elsewhere says so, and somebody who sets out is gone", async ({ page }) => {
  await play(page);
  service.answers = [
    at("The common room", "Marta looks up."),
    at("The old common room", "The fire cracks."),
    at("Greywether Pass", "They climb."),
  ];
  await write(page, "Good evening.");
  await button(page, "Allow for this story").click();
  await expect(newest(page)).toContainText("Marta looks up.");
  // The same place in other words, so nobody is asked anything.
  await write(page, "Any news?");
  await expect(newest(page)).toContainText("The fire cracks.");
  await expect(button(page, "Stop")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Place: The old common room" })).toBeVisible();
  await expect(page.getByText(/^You are at/)).toHaveCount(0);
  await write(page, "Up we go.");
  await expect(page.getByText(/^You are at Greywether Pass now, with/)).toBeVisible();
  await button(page, "Stay at the old common room").click();
  const who = page.getByRole("dialog", { name: "Who stays behind?" });
  // Whoever spoke there is not in the list, and Osric is needed below.
  await who.getByRole("switch", { name: /Marta|Pim/ }).first().check();
  await who.getByRole("button", { name: "Leave them" }).click();
  await button(page, "That’s wrong").click();
  await expect(page.getByRole("button", { name: "Place: The old common room" })).toBeVisible();

  // All of it has been read by now, in one round or two, so the next is about what comes here.
  await expect.poll(() => JSON.stringify(service.read.at(-1))).toContain("They climb.");
  service.answers = [say("They wait.", YOURS), say("The fire cracks.", YOURS)];
  service.forms = [{ "Osric Vane": { heading: "the stables" } }];
  // The Ledger reads once four messages have come together.
  await write(page, "Wait.");
  await expect(newest(page)).toContainText("They wait.");
  await write(page, "What now?");
  await expect(page.getByText("Osric Vane leaves for the stables.")).toBeVisible();
  await button(page, "Not yet").click();
  await expect(page.getByText("Osric Vane leaves for the stables.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Osric Vane/ }).first()).toBeVisible();
});

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`easy to read and use: ${size}, ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme });
      const look = async (name: string) => {
        await expectAccessible(page);
        if (process.env.PICTURES) {
          await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
        }
      };
      await play(page);
      await page.getByRole("button", { name: /Place: / }).click();
      await expect(here(page)).toBeVisible();
      await look("here");
      await here(page).getByRole("button", { name: /^Greywether Pass/ }).click();
      await expect(page.getByText("Going to Greywether Pass")).toBeVisible();
      await look("going");
    });
  }
}

test("the story goes to the rooms that were drawn, in a story that comes with the app", async ({ page }) => {
  // With less, the service here takes the plan for a memory.
  await play(page, 16_000);
  service.answers = [at("The Lantern Inn", "Marta looks up.")];
  await write(page, "Good evening.");
  await button(page, "Allow for this story").click();
  await expect(newest(page)).toContainText("Marta looks up.");
  const openMap = async (room?: string) => {
    await page.getByRole("button", { name: /Place: / }).click();
    if (room) {
      await expect(here(page).getByRole("heading", { name: "The Lantern Inn", exact: true })).toBeVisible();
      await expect(here(page).getByText(room, { exact: true }).first()).toBeVisible();
      await expect(here(page).getByRole("button", { name: "Taproom" })).toBeVisible();
      await expect(here(page).getByRole("button", { name: room })).toHaveCount(0);
    }
    await here(page).getByRole("button", { name: "Whole map" }).click();
    await expect(page).toHaveTitle("Map · InnKeeper");
  };
  await openMap();
  await button(page, "Draw").click();
  await button(page, "Say what to change").click();
  service.answers = [say("INSIDE The Lantern Inn\nTaproom | large | fireplace, tables\nKitchen | usual | stove\nEND")];
  await button(page, "Draw this place").click();
  // Nobody else wrote what the AI has read, so nothing has to be ticked first.
  await page.getByRole("region", { name: "What Keeper would change" }).getByRole("button", { name: "Keep" }).click();
  const kitchen = page.locator("[data-mark]").filter({ hasText: "Kitchen" });
  await expect(kitchen).toHaveCount(1);

  const words = ["The stove ticks.", "Soup.", "Steam."];
  for (const [n, place] of ["The Lantern Inn, the kitchen", "Kitchen", "Kitchen, The Lantern Inn"].entries()) {
    await page.goBack();
    await expect(box(page)).toBeVisible();
    service.answers = [at(place, words[n]!)];
    await write(page, "I go on.");
    await expect(newest(page)).toContainText(words[n]!);
    await openMap("Kitchen");
    await expect(kitchen).toHaveCount(1);
    await expect(kitchen).toContainText("Marta");
    await expect(page.locator("[data-mark]").filter({ hasText: "Taproom" })).toHaveCount(1);
  }
});
