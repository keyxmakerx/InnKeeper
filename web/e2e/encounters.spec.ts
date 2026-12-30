import { expect, type Page, test } from "@playwright/test";
import { button } from "./account/people";
import { allow, play, service, withService, write, YOURS } from "./chat/play";
import { say } from "./chat/service";
import { expectAccessible, sizes } from "./gallery/checks";

// What the person wishes for and leaves to the story: written, kept over a reload, told
// to no AI while it waits, and to the narrator once it begins.
withService();

const WISH = "A pedlar with a brass telescope asks for a bed.";
const heard = () => JSON.stringify(service.asked);

/** Pictures in the three looks, if somebody asked for them. */
async function picture(page: Page, name: string) {
  if (!process.env.PICTURES) return;
  const before = page.viewportSize()!;
  for (const [size, viewport] of Object.entries(sizes)) {
    await page.setViewportSize(viewport);
    for (const look of ["velvet", "block", "ink"]) {
      await page.evaluate((look) => (document.documentElement.dataset.look = look), look);
      await page.getByLabel("What would you like to happen one day?").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${look}.png` });
    }
  }
  await page.setViewportSize(before);
}

async function openEvents(page: Page) {
  await button(page, "Turns and settings").click();
  const settings = page.getByRole("dialog").last();
  await settings.getByRole("button", { name: /^Events/ }).click();
  return settings;
}

test("a wish is left to the story, and no AI hears of it before it begins", async ({ page }) => {
  test.slow();
  await play(page);
  service.answers = [say("“Soup is ready.”", YOURS), say("“Mind the step.”", YOURS), say("“A bed?”", YOURS)];
  await write(page, "“Good day.”");
  await allow(page);
  await expect(page.getByRole("article").last()).toContainText("Soup is ready");

  let settings = await openEvents(page);
  await expect(settings.getByRole("button", { name: "Leave it to the story" })).toBeDisabled();
  await settings.getByLabel("What would you like to happen one day?").fill(WISH);
  await settings.getByRole("radio", { name: "Soon" }).check();
  await expect(settings).toContainText("Somewhere between 10 and 25 messages from now");
  await expectAccessible(page);
  await picture(page, "wish");
  await settings.getByRole("button", { name: "Leave it to the story" }).click();
  await expect(settings).toContainText("Comes by itself, soon");
  await picture(page, "waits");

  await page.reload();
  await write(page, "“Is there a bed?”");
  await expect(page.getByRole("article").last()).toContainText("Mind the step");
  expect(heard()).not.toContain("telescope");

  settings = await openEvents(page);
  await settings.getByRole("button", { name: new RegExp(WISH) }).click();
  await settings.getByRole("button", { name: "Begin now" }).click();
  await expect(settings).toContainText("Happening now");
  await page.keyboard.press("Escape");
  await write(page, "“Who is it?”");
  await expect(page.getByRole("article").last()).toContainText("A bed?");
  await expect.poll(heard).toContain("telescope");
});
