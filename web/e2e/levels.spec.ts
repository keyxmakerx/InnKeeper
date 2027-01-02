import { expect, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

// The server of the story tests.
test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const box = (page: Page, level: string) => page.getByRole("textbox", { name: `In all your ${level} stories`, exact: true });

test("what is written for a level stays, and the server cannot read it", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (request) => sent.push(request.url() + (request.postDataBuffer()?.toString("latin1") ?? "")));
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write a story").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  await page.goto("/#/settings");
  await page.getByRole("link", { name: "SFW, NSFW and Edge" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "SFW, NSFW and Edge" })).toBeVisible();

  await expect(page.getByRole("listitem").filter({ hasText: "Only in stories with a level." })).toContainText("“As I write”, none of these counts");
  await box(page, "SFW").fill("Slow and cosy, with dry humour.");
  await expect(page.getByRole("main")).toContainText(/About \d+ tokens with each reply/);
  await expectAccessible(page);
  // The other two are on the pages of their own.
  await page.getByRole("link", { name: "Your Edge menu" }).click();
  await box(page, "Edge").fill("x".repeat(2_100));
  await expect(box(page, "Edge")).toHaveValue("x".repeat(2_000));
  await box(page, "Edge").fill("Old houses that whisper.");
  for (const size of Object.values(sizes)) {
    await page.setViewportSize(size);
    await expectAccessible(page);
  }
  // Without a pause: it is saved as the page goes.
  await page.getByRole("link", { name: "Settings" }).last().click();
  await page.getByRole("link", { name: "SFW, NSFW and Edge" }).click();
  await expect(page.getByRole("link", { name: "Your Edge menu" })).toContainText("Old houses that whisper.");

  await page.reload();
  await expect(box(page, "SFW")).toHaveValue("Slow and cosy, with dry humour.");
  await page.getByRole("link", { name: "Your NSFW menu" }).click();
  await expect(box(page, "NSFW")).toHaveValue("");
  expect(sent.join()).not.toMatch(/dry humour|that whisper/);
});
