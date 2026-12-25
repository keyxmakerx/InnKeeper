import { expect, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { PretendService } from "./chat/service";
import { expectAccessible, sizes } from "./gallery/checks";

// The server of the story tests.
test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

let ai: PretendService;
test.beforeEach(async () => void (ai = await PretendService.start()));
test.afterEach(() => ai.stop());

const title = (page: Page) => page.getByRole("heading", { level: 1, name: "Your taste" });

test("lines are added, stay, and go to no AI before a yes", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (request) => sent.push(request.url() + (request.postDataBuffer()?.toString("latin1") ?? "")));
  await join(page, someone(), "e2e-story-data");
  const box = page.getByRole("textbox", { name: "Address of an AI", exact: true });
  await box.fill(`${ai.address}/v1`);
  await button(page, "Add the AI").click();
  await expect(box).toHaveValue("");
  await page.goto("/#/settings");
  await page.getByRole("link", { name: "Your taste" }).click();
  await expect(title(page)).toBeVisible();

  await button(page, "Add something you enjoy").click();
  await page.getByLabel("What is it?").selectOption("Moments with animals");
  await button(page, "Add it").click();
  await button(page, "Add something you enjoy").click();
  await page.getByLabel("What is it?").selectOption("Something else, in my own words");
  await page.getByLabel("In your words").fill("old machines that still work");
  await button(page, "Add it").click();
  await button(page, "Add something you are tired of").click();
  await page.getByLabel("What is it?").selectOption("Long descriptions");
  await button(page, "Add it").click();
  await expect(page.getByText("No AI may get your lines yet")).toBeVisible();
  const attic = page.getByRole("switch", { name: "The Attic" });
  await attic.click();
  await expect(attic).toBeChecked();
  await expect(page.getByText("No AI may get your lines yet")).toHaveCount(0);

  await page.getByRole("button", { name: /^old machines/ }).click();
  for (const size of Object.values(sizes)) {
    await page.setViewportSize(size);
    await expectAccessible(page);
  }

  await page.reload();
  await expect(page.getByRole("button", { name: /^Moments with animals/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Long descriptions/ })).toBeVisible();
  await expect(attic).toBeChecked();

  await button(page, "Delete all of it").click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete all of it" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Moments with animals/ })).toHaveCount(0);
  await page.reload();
  await expect(title(page)).toBeVisible();
  await expect(page.getByRole("button", { name: /^old machines/ })).toHaveCount(0);
  expect(ai.asked).toEqual([]);
  expect(sent.join()).not.toMatch(/old machines|animals/);
});
