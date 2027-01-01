import { expect, type Page, test } from "@playwright/test";
import { button } from "./account/people";
import { allow, play, quiet, service, withService, write, YOURS } from "./chat/play";
import { say } from "./chat/service";
import { expectAccessible, sizes } from "./gallery/checks";

// What the person wishes for and leaves to the story: written, kept over a reload, told
// to no AI while it waits, and to the narrator once it begins.
withService();

const WISH = "A pedlar with a brass telescope asks for a bed.";
const heard = () => JSON.stringify(service.asked);

/** Pictures in the three looks, if somebody asked for them. */
async function picture(page: Page, name: string, at = page.getByLabel("What would you like to happen one day?")) {
  if (!process.env.PICTURES) return;
  const before = page.viewportSize()!;
  for (const [size, viewport] of Object.entries(sizes)) {
    await page.setViewportSize(viewport);
    for (const look of ["velvet", "block", "ink"]) {
      await page.evaluate((look) => (document.documentElement.dataset.look = look), look);
      await at.scrollIntoViewIfNeeded();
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

test("an AI makes up three surprises with one request, and nobody sees them", async ({ page }) => {
  test.slow();
  await play(page);
  const three = ["The lost glove: A courier brings back a red glove.", "A lamp on the pass: Somebody swings a lamp, three times.", "The wrong bell: The bell in the yard rings."];
  service.answers = [say(three.join("\n")), say("“Good day.”", YOURS)];
  const settings = await openEvents(page);
  await expect(settings).toContainText("It costs one request");
  await settings.getByRole("button", { name: "Surprise me" }).click();
  // Nobody has said yet that this service may read the story.
  expect(service.asked).toHaveLength(0);
  await allow(page);
  await expect(settings).toContainText("Three surprises wait now.");
  expect(service.asked).toHaveLength(1);
  await expect(settings.getByRole("button", { name: /A surprise \(\d\)/ })).not.toHaveCount(0);
  await expect(settings).not.toContainText(/glove|courier|wrong bell/);
  await expectAccessible(page);
  await picture(page, "surprise", settings.getByText("You’ll find out by playing."));
  await page.keyboard.press("Escape");
  await write(page, "“Good day.”");
  await expect(page.getByRole("article").last()).toContainText("Good day");
  expect(JSON.stringify(service.asked.slice(1))).not.toMatch(/red glove|swings a lamp|wrong bell/);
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
  await expect(settings).toContainText("It waits now");
  await picture(page, "waits", settings.getByText("It waits now"));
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
  // Not before somebody tells it, which here is the next one to answer.
  await looks("This secret has not come out yet.");
  await page.goto(played);
  await write(page, "“Who rode up just now?”");
  await expect(page.getByRole("article").last()).toContainText("A duke?");
  await looks(/Came out\. .*Marta Quill.* know it now\./);
});

test("what an encounter has changed for good is suggested, and a yes keeps it", async ({ page }) => {
  test.slow();
  await play(page);
  service.answers = [say("“Good day.”", YOURS), say("“He stays here with us,” she says.", YOURS)];
  await write(page, "“Good day.”");
  await allow(page);
  await expect(page.getByRole("article").last()).toContainText("Good day");
  let settings = await openEvents(page);
  await settings.getByLabel("What would you like to happen one day?").fill(WISH);
  await settings.getByRole("button", { name: "Leave it to the story" }).click();
  await settings.getByRole("button", { name: new RegExp(WISH) }).click();
  await settings.getByRole("button", { name: "Begin now" }).click();
  await expect(settings).toContainText("Happening now");
  await page.keyboard.press("Escape");
  await write(page, "“There is a bed under the roof.”");
  await expect(page.getByRole("article").last()).toContainText("He stays here with us");
  await quiet(page);
  expect(service.over).toHaveLength(0);

  service.stays = [
    { kind: "belongs", who: "The pedlar", now: "He lives at the inn.", quote: "He stays here with us", was: "He was passing through.", lasts: "years" },
    { kind: "body", who: "Marta", now: "She has lost an eye.", quote: "nothing that anybody said here", was: "", lasts: "years" },
  ];
  settings = await openEvents(page);
  await settings.getByRole("button", { name: new RegExp(WISH) }).click();
  await settings.getByRole("button", { name: "It is over" }).click();
  await settings.getByRole("button", { name: "Did something change for good?" }).click();
  await expect(settings).toContainText("One thing waits for your yes under");
  await expectAccessible(page);
  await picture(page, "changed", settings.getByText("One thing waits"));
  expect(JSON.stringify(service.over)).toContain("There is a bed under the roof");
  await settings.getByRole("region", { name: "Events" }).getByRole("link", { name: "Worth a look" }).click();

  const main = page.getByRole("main");
  await expect(main).toContainText("Add The pedlar to this story?");
  await expect(main).toContainText("He lives at the inn.");
  await expect(main).not.toContainText("eye");
  await expectAccessible(page);
  await picture(page, "suggested", main.getByText("Add The pedlar"));
  await main.getByRole("button", { name: "Take it" }).click();
  await expect(main).not.toContainText("Add The pedlar");
  await page.goto(page.url().replace(/worth$/, "write"));
  await expect(main.getByText("The pedlar").first()).toBeVisible();
});
