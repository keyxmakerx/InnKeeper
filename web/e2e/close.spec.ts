import { expect, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";
import type { Data } from "../src/app/data";

// The server of the story tests.
test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const asks = (page: Page, question: string) => page.getByRole("group", { name: question, exact: true });
const pick = (page: Page, question: string, answer: string) => asks(page, question).getByRole("radio", { name: answer, exact: true }).check();
const picked = (page: Page, question: string, answer: string) =>
  expect(asks(page, question).getByRole("radio", { name: answer, exact: true })).toBeChecked();

async function looksRight(page: Page) {
  for (const size of Object.values(sizes)) {
    await page.setViewportSize(size);
    await expectAccessible(page);
  }
}

test("both menus keep what is set, a story has its own, and the server reads none of it", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (request) => sent.push(request.url() + (request.postDataBuffer()?.toString("latin1") ?? "")));
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write a story").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  const story = /story\/([^/]+)/.exec(page.url())![1]!;

  await page.goto("/#/settings");
  await page.getByRole("link", { name: /^NSFW/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "NSFW" })).toBeVisible();
  // Nobody else begins unless the user says so.
  await picked(page, "Who may make the first move", "Only me");
  await pick(page, "Who may make the first move", "Either of us");
  await page.getByLabel("A word of your own that ends it too").fill("Thimble");
  await button(page, "Add").click();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
  await page.keyboard.type("Pet name");
  await page.getByRole("textbox", { name: "What it says" }).fill("They call me little sparrow.");
  await looksRight(page);

  await page.goto("/#/settings/edge");
  await page.getByLabel("Another one").fill("A game with rules");
  await page.keyboard.press("Enter");
  await picked(page, "A game with rules", "Ask me first");
  await page.getByRole("button", { name: "First move Either of us" }).click();
  await pick(page, "Who may make the first move", "Only me");
  await expect(page.getByRole("button", { name: "First move Only me, only for Edge" })).toBeVisible();
  await looksRight(page);

  await page.goto("/#/settings/nsfw");
  await page.reload();
  await picked(page, "Who may make the first move", "Either of us");
  await expect(page.getByLabel("A word of your own that ends it too")).toHaveValue("Thimble");
  await expect(page.getByRole("button", { name: /^Pet name/ })).toContainText("They call me little sparrow.");

  // The example is in no level, and says so.
  await page.goto(`/#/story/${story}/close`);
  await expect(page.getByText("Nothing here counts right now")).toBeVisible();
  const first = page.getByRole("listitem").first();
  await first.getByRole("radio", { name: "Waits for me" }).check();
  await first.getByLabel("When close").fill("Careful. Asks before coming closer.");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await looksRight(page);
  await page.reload();
  await expect(first.getByRole("radio", { name: "Waits for me" })).toBeChecked();
  await expect(first.getByLabel("When close")).toHaveValue("Careful. Asks before coming closer.");

  expect(sent.join()).not.toMatch(/Thimble|little sparrow|game with rules|Asks before/i);
});

test("a story leads to its own page, and says when the menus do not open", async ({ page }) => {
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write a story").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  const story = /story\/([^/]+)/.exec(page.url())![1]!;
  // Everybody is 36, and the story is marked NSFW.
  await page.evaluate(async (story) => {
    const { data } = window as unknown as { data: Data };
    for (const collection of ["character", "persona"] as const)
      for (const one of await data.list(collection))
        if (one.state === "open") await data.save({ id: one.id, collection, content: { ...(one.content as object), age: 36 } });
    const held = await data.get(story);
    if (held?.state === "open") await data.save({ id: story, collection: "chat", content: { ...(held.content as object), level: "nsfw" } });
  }, story);
  await page.goto(`/#/story/${story}`);
  await button(page, "Turns and settings").first().click();
  await page.getByRole("button", { name: /^How it is told/ }).click();
  await expect(page.getByRole("link", { name: "What you want in all NSFW stories" })).toHaveAttribute("href", "#/settings/nsfw");
  await page.getByRole("link", { name: "When it gets close, in this story" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "When it gets close" })).toBeVisible();
  await expect(page.getByText("Nothing here counts right now")).toBeHidden();
  await page.getByRole("button", { name: "Pace Natural" }).click();
  await pick(page, "How fast it goes", "Slow");
  await expect(page.getByRole("button", { name: "Pace Slow, only here" })).toBeVisible();

  await page.evaluate(async () => {
    const { data } = window as unknown as { data: Data };
    await data.save({ id: await data.idFor("close"), collection: "settings", content: { about: "close", form: 2, menus: {} } });
  });
  await expect(page.getByText("A newer InnKeeper wrote your menus.")).toBeVisible();
  await page.getByRole("link", { name: "Back to the story" }).click();
  await expect(page.getByText("your own word doesn’t end a scene")).toBeVisible();
  await looksRight(page);
});
