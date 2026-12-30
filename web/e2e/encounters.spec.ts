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

const SECRET = "Osric is really the lost duke of Fennel Hill.";

test("a secret comes out only for those who are there, and their page says so", async ({ page }) => {
  test.slow();
  await play(page);
  service.answers = ["“Good day.”", "“You? A duke?”", "“Who knows.”"].map((one) => say(one, YOURS));
  await write(page, "“Good day.”");
  await allow(page);
  await expect(page.getByRole("article").last()).toContainText("Good day");

  const settings = await openEvents(page);
  await settings.getByLabel("What would you like to happen one day?").fill(SECRET);
  await settings.getByLabel("Is it a secret about somebody?").selectOption({ label: "About Osric Vane" });
  await expect(settings).toContainText("only Osric Vane and the narrator know it");
  await expectAccessible(page);
  await picture(page, "secret");
  await settings.getByRole("button", { name: "Leave it to the story" }).click();
  await settings.getByRole("button", { name: new RegExp(SECRET) }).click();
  await expect(settings).toContainText("A secret about Osric Vane.");

  const played = page.url();
  const looks = async (text: string | RegExp) => {
    await page.goto(`${played}/write`);
    await page.getByRole("button", { name: /Osric Vane/ }).first().click();
    await expect(page.getByText(text)).toBeVisible();
  };
  await looks("This secret has not come out yet.");
  // Whoever gets the story is not given it, or told more than that there is something.
  await button(page, "Share privately").click();
  await expect(page.getByRole("main")).toContainText("1 thing that has not happened yet");
  await expect(page.getByRole("main")).not.toContainText("duke");
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/sharing.png`, fullPage: true });
  await page.goto(played);
  const again = await openEvents(page);
  await again.getByRole("button", { name: new RegExp(SECRET) }).click();
  await again.getByRole("button", { name: "Begin now" }).click();
  await expect(again).toContainText("Happening now");
  await looks(/Came out\. .*Marta Quill.* know it now\./);
});
