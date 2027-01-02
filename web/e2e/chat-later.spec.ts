import { expect, type Page, test } from "@playwright/test";
import type { Data } from "../src/app/data";
import type { SavedRoleplay } from "../src/protocol/SavedRoleplay";
import { button, heading, password } from "./account/people";
import { change, touch, unfold } from "./chat/line";
import { allow, box, newest, play, quiet, said, service, withService, write, YOURS } from "./chat/play";
import { begin, later, say } from "./chat/service";
import { looks } from "../src/ui/theme";
import { cutOff, expectAccessible, settled, sizes } from "./gallery/checks";

withService();

test("a reply is written again with what should be different", async ({ page }) => {
  await play(page);
  const field = page.getByLabel("What should be different? (optional)");
  // A line without a model has nothing before the field. A phone must not open its keyboard.
  await touch(page);
  await expect(field).toBeVisible();
  await expect(field).not.toBeFocused();
  await page.keyboard.press("Escape");

  service.answers = [say("“Soup is hot.”", YOURS), say("“No soup for geese.”"), say("“Shoo.”"), say("“Soup.”")];
  await write(page, "Marta, is there supper?");
  await allow(page);
  await expect(newest(page)).toContainText("“Soup is hot.”");
  await quiet(page);

  await touch(page);
  await field.fill("She mentions the geese");
  await expectAccessible(page);
  await field.press("Enter");
  await expect(newest(page)).toContainText("“No soup for geese.”");
  await quiet(page);
  const sent = () => service.asked.at(-1)!.messages.map(({ content }) => content).join("\n");
  expect(sent()).toContain("the user asks: She mentions the geese");

  // It is still there for another try, and an empty one asks for nothing.
  await touch(page);
  await expect(field).toHaveValue("She mentions the geese");
  await page.getByRole("button", { name: "Shorter", exact: true }).click();
  await expect(newest(page)).toContainText("“Shoo.”");
  await quiet(page);
  expect(sent()).toContain("the user asks: She mentions the geese");
  await touch(page);
  await field.fill("");
  await page.getByRole("button", { name: "Write again", exact: true }).click();
  await expect(newest(page)).toContainText("“Soup.”");
  await quiet(page);
  expect(sent()).not.toContain("the user asks");

  await page.reload();
  await touch(page);
  await expect(field).toHaveValue("");
});

test("under the newest reply stands what can be done with it, and which version it is", async ({ page }) => {
  test.slow();
  await play(page);
  const open = button(page, "Change this reply");
  // No AI wrote the first words of the scene.
  await expect(open).toHaveCount(0);
  service.answers = [say("“Soup is hot, and there is bread.”", YOURS), say("“Sit down first.”"), say("“It is only the wind.”", "\n[Next: Marta Quill]"), say("“Only the geese.”")];
  await write(page, "Marta, is there supper?");
  await allow(page);
  await expect(newest(page)).toContainText("Soup is hot");
  await open.click();
  const field = page.getByLabel("What should be different? (optional)");
  await expect(field).toBeVisible();
  await field.fill("She is in a hurry");
  await field.press("Enter");
  await expect(newest(page)).toContainText("Sit down first.");
  await quiet(page);
  await expect(page.getByText("2 of 2", { exact: true })).toBeVisible();
  for (const look of looks) {
    await page.evaluate((look) => (document.documentElement.dataset.look = look), look);
    for (const [name, size] of Object.entries(sizes)) {
      await page.setViewportSize(size);
      await settled(page);
      await expect(open).toBeInViewport({ ratio: 1 });
      expect(await cutOff(page), `${look}, ${name}`).toEqual([]);
      if (name === "phone") expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(40);
      if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/newest-${look}-${name}.png` });
      await expectAccessible(page);
    }
  }
  // Between cards the picture lies behind it.
  await page.evaluate(() => (document.documentElement.dataset.lines = "cards"));
  await settled(page);
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/newest-cards.png` });
  // The keyboard stays where it was while one looks through the versions.
  const earlier = button(page, "Earlier version");
  await earlier.focus();
  await page.keyboard.press("Enter");
  await expect(newest(page)).toContainText("Soup is hot");
  await expect(page.getByText("1 of 2", { exact: true })).toBeVisible();
  await expect(earlier).toBeDisabled();

  // "Again" asks for nothing, also while a talk is held.
  const again = page.getByRole("button", { name: "Again", exact: true });
  await button(page, "Let them talk").click();
  await expect(newest(page)).toContainText("only the wind");
  await button(page, "Pause").click();
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await expect(again).toBeEnabled();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/newest-paused.png` });
  await again.click();
  await expect(newest(page)).toContainText("Only the geese.");
  await quiet(page);
  await expect(page.getByText("2 of 2", { exact: true })).toBeVisible();
});

test("what one presses is told in sight at the end of a long chat, and moves nobody who reads further up", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await play(page);
  const long = "“Come in, and shut the door.” Marta sets a bowl on the table. ".repeat(24).trim();
  service.answers = [say(long, YOURS), say("“Only the wind.”", "\n[Next: Marta Quill]")];
  await write(page, "Marta, is there supper?");
  await allow(page);
  await button(page, "Show all").click();
  await expect(button(page, "Change this reply")).toBeVisible();
  const log = page.getByRole("region", { name: "The story" });
  const below = () => log.evaluate((box) => box.scrollHeight - box.scrollTop - box.clientHeight);
  await expect.poll(below).toBeLessThan(2);

  const nudge = async (words: string) => {
    await button(page, "Nudge the next reply").click();
    await page.getByLabel("Add one").fill(words);
    await button(page, "Add and use").click();
  };
  await nudge("Somebody tells a joke");
  const told = page.getByText("For the next reply: Somebody tells a joke.");
  await expect(told).toBeInViewport({ ratio: 1 });
  await expect(button(page, "Undo")).toBeInViewport({ ratio: 1 });
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/followed-nudge.png` });
  await button(page, "Undo").click();
  await expect(told).toHaveCount(0);

  // Whoever has gone up to read stays there. On a phone the box makes room for that, and no
  // nudge can be picked.
  await page.setViewportSize(sizes.computer);
  await log.hover();
  await page.mouse.wheel(0, -700);
  await expect.poll(below).toBeGreaterThan(300);
  const at = () => log.evaluate((box) => box.scrollTop);
  const before = await at();
  await nudge("The door opens");
  await expect(page.getByText("For the next reply: The door opens.")).toBeAttached();
  await page.waitForTimeout(400);
  expect(Math.abs((await at()) - before)).toBeLessThan(2);

  await page.setViewportSize(sizes.phone);
  await button(page, "Newest").click();
  await button(page, "Let them talk").click();
  await expect(newest(page)).toContainText("Only the wind.");
  await button(page, "Pause").click();
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Pim Hallow answers next" }).click();
  await expect(page.getByText("Pim Hallow speaks next", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect.poll(below).toBeLessThan(2);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/followed-next.png` });
});

test("a reply is written again, edited, hidden, gone back to and deleted", async ({ page }) => {
  await play(page);
  service.answers = [say("“Soup is hot.”", YOURS), say("“Cold.”"), say("“The soup is hot, and there is bread.”")];
  await write(page, "Marta, is there supper?");
  await allow(page);
  await expect(newest(page)).toContainText("“Soup is hot.”");
  await quiet(page);

  await change(page, "Shorter");
  await expect(newest(page)).toContainText("“Cold.”");
  await quiet(page);
  await expect(page.getByRole("article")).toHaveCount(3);
  const line = await touch(page);
  await expect(line.getByText("2 of 2")).toBeVisible();
  await expect(line.getByRole("button", { name: "Later version", exact: true })).toBeDisabled();
  await line.getByRole("button", { name: "Earlier version", exact: true }).click();
  await expect(line.getByText("1 of 2")).toBeVisible();
  await expect(line.getByRole("button", { name: "Earlier version", exact: true })).toBeDisabled();
  await expect(newest(page)).toContainText("“Soup is hot.”");

  await button(page, "Change the words").click();
  await page.getByLabel("Edit this message").fill("“Stew is hot.”");
  await button(page, "Save").click();
  await expect(newest(page)).toContainText("“Stew is hot.”");
  await change(page, "Worth remembering");
  await button(page, "A promise").click();
  await page.keyboard.press("Escape");
  await expect(newest(page)).toContainText("Worth remembering: a promise");

  await change(page, "Hide from the AI");
  await expect(newest(page)).toContainText("No AI is told about it.");
  await change(page, "Let the AI read it again");
  await expect(newest(page)).not.toContainText("No AI is told about it.");

  // Back to the user's own words, and on again.
  await change(page, "Go back to here", page.getByRole("article").filter({ hasText: "Marta, is there supper?" }));
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(page.getByText("Nobody has answered yet.")).toBeVisible();
  await button(page, "Show how").click();
  await expect(newest(page)).toContainText("“Cold.”");

  await change(page, "Delete");
  const sure = page.getByRole("dialog", { name: "Delete this message?" });
  await expect(sure).toContainText("in all 2 versions");
  await sure.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("article")).toHaveCount(2);
  await page.reload();
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(page.getByText("Stew")).toHaveCount(0);
  expect(service.asked).toHaveLength(2);
  expect(said.join("\n")).not.toMatch(/Marta|Stew|Soup|Cold/);
});

test("a line is opened by keyboard, keeps words that are not saved yet, and is marked without a reason", async ({ page }) => {
  await play(page);
  const line = newest(page);
  const was = (await line.textContent())!;
  const pick = line.getByRole("button", { name: "Change this message" });
  await pick.press("Enter");
  const sheet = page.getByRole("dialog", { name: /line$/ });
  await sheet.getByRole("button", { name: "Change the words" }).press("Enter");
  const words = sheet.getByLabel("Edit this message");
  await words.fill("The wind closes the door quietly.");
  // A slip does not lose what was typed.
  await page.keyboard.press("Escape");
  await expect(words).toHaveValue("The wind closes the door quietly.");
  await sheet.getByRole("button", { name: "Cancel" }).press("Enter");

  const mark = sheet.getByRole("button", { name: "Worth remembering" });
  await expect(mark).toHaveAttribute("aria-pressed", "false");
  await mark.press("Enter");
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await expect(line.getByText("Worth remembering", { exact: true })).toBeAttached();
  await mark.press("Enter");
  await expect(mark).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(pick).toBeFocused();
  await expect(line).toHaveText(was);
});

test("a reply that was stopped can be finished", async ({ page }) => {
  await play(page);
  service.answers = [begin("“Well,” Marta begins,"), say("“you had better come in.”")];
  await write(page, "Marta, may I come in?");
  await allow(page);
  await expect(newest(page)).toContainText("Marta begins,");
  await button(page, "Stop").click();
  await button(page, "Finish this reply").click();
  await expect(newest(page)).toContainText("Marta begins, “you had better come in.”");
  await expect(button(page, "Finish this reply")).toHaveCount(0);
});

test("a message that was typed and not sent waits until the story is opened again", async ({ page }) => {
  await play(page);
  await box(page).fill("I have been thinking about this all day.");
  const story = page.url();
  await page.goto("/#/");
  await expect(page.getByRole("link", { name: /Snowed In at the Lantern/ })).toBeVisible();
  await page.goto(story);
  await expect(box(page)).toHaveValue("I have been thinking about this all day.");
  await write(page, "Good evening.");
  await expect(page.getByRole("article").filter({ hasText: "Good evening." })).toBeVisible();
  await page.goto("/#/");
  await page.goto(story);
  await expect(box(page)).toHaveValue("");
});

test("a story is renamed, pinned, put in a folder, archived and deleted", async ({ page }) => {
  await play(page);
  await page.goto("/#/");
  const change = (name: string) => button(page, `Change ${name}`).click();
  await change("Snowed In at the Lantern");
  const dialog = page.getByRole("dialog", { name: "Change this story" });
  await dialog.getByLabel("Name").fill("The long winter");
  await dialog.getByLabel("Pin it").click();
  await dialog.getByLabel("Folder").selectOption({ label: "A new folder" });
  await dialog.getByLabel("Name of the folder").fill("Inns");
  await button(page, "Save").click();
  await expect(page.getByRole("link", { name: /Pinned\. *The long winter.*Played today/ })).toBeVisible();
  await page.getByRole("radio", { name: "Inns" }).check();
  await expect(page.getByRole("link", { name: /The long winter/ })).toBeVisible();

  await change("The long winter");
  await dialog.getByLabel("Put it in the archive").click();
  await button(page, "Save").click();
  await expect(page.getByRole("link", { name: /The long winter/ })).toHaveCount(0);
  await page.reload();
  await page.getByRole("radio", { name: "Archive" }).check();
  await change("The long winter");
  await button(page, "Delete the story").click();
  const sure = page.getByRole("dialog", { name: "Delete “The long winter”?" });
  await sure.getByRole("button", { name: "Delete the story" }).click();
  await expect(page.getByText("The story is in the trash can")).toBeVisible();
  await expect(page.getByRole("link", { name: /The long winter/ })).toHaveCount(0);
  expect(said.join("\n")).not.toMatch(/winter|Inns/);
});

test("somebody is sent out and called back, and others come in, all in one place", async ({ page }) => {
  await play(page);
  await page.setViewportSize({ width: 411, height: 801 });
  await button(page, "Here").click();
  const here = page.getByRole("dialog", { name: "Here" });
  const inScene = here.getByRole("list", { name: "In the scene", exact: true });
  const away = here.getByRole("list", { name: "Not in the scene" });
  const marta = { hasText: "Marta Quill" };
  await expect(inScene.getByRole("listitem").filter(marta)).toBeVisible();
  // Whom one plays oneself is not sent anywhere.
  await expect(here.getByRole("button", { name: /^Send out Sam/ })).toHaveCount(0);
  await button(page, "Send out Marta Quill").click();
  await expect(inScene.getByRole("listitem").filter(marta)).toHaveCount(0);
  await expect(away.getByRole("listitem").filter(marta)).toBeVisible();
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/sent-out.png` });
  // The last message names her. Nobody asks whether to bring back whom one has just sent out.
  await expect(page.getByText("Marta Quill was called.")).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(inScene.getByRole("listitem").filter(marta)).toBeVisible();

  await button(page, "Send out Marta Quill").click();
  await here.getByRole("button", { name: "Bring in Marta Quill" }).click();
  await expect(inScene.getByRole("listitem").filter(marta)).toBeVisible();

  await button(page, "Send out Marta Quill").click();
  await expect(away.getByRole("listitem").filter(marta)).toBeVisible();
  await page.keyboard.press("Escape");
  service.answers = [say("Osric grunts.", YOURS)];
  await write(page, "Is anybody here?");
  await allow(page);
  await expect(newest(page)).toContainText("Osric grunts.");
  // No AI was asked for any of it, and the next one is told who is left.
  expect(service.asked).toHaveLength(1);
  expect(JSON.stringify(service.asked[0])).not.toMatch(/\[Here: [^\]]*Marta/);

  // A mere mention brings nobody up. Whoever the user speaks to can be let in.
  service.answers = [say("“Marta would know,” Osric says.", YOURS), say("Only the wind answers.", YOURS)];
  await write(page, "I think of what Marta said.");
  await expect(newest(page)).toContainText("Marta would know");
  await expect(page.getByText("Marta Quill was called.")).toHaveCount(0);
  await write(page, '"Marta, come here!"');
  await expect(newest(page)).toContainText("Only the wind answers.");
  await expect(page.getByText("Marta Quill was called.")).toBeVisible();
  await button(page, "Bring in Marta Quill").click();
  await expect(page.getByText("Marta Quill was called.")).toHaveCount(0);
  await button(page, "Here").click();
  await expect(inScene.getByRole("listitem").filter(marta)).toBeVisible();
  expect(said.join("\n")).not.toMatch(/Marta|Osric/);
});

test("whoever is in the scene stands whole beside the story, in each look and with a long name of a model", async ({ page }) => {
  await play(page, "Lamps of the North: Lantern 5.3 Evenings");
  const card = page.getByRole("region", { name: "Here now" });
  const out = button(page, "Send out Marta Quill");
  for (const look of looks) {
    await page.evaluate((look) => (document.documentElement.dataset.look = look), look);
    await settled(page);
    expect(await cutOff(page), look).toEqual([]);
    expect(await card.evaluate((one) => one.scrollWidth - one.clientWidth), look).toBeLessThanOrEqual(0);
    expect(await out.evaluate((one) => one.scrollWidth - one.clientWidth), look).toBeLessThanOrEqual(0);
    const [button, around] = [(await out.boundingBox())!, (await card.boundingBox())!];
    expect(button.x + button.width, look).toBeLessThanOrEqual(around.x + around.width);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/here-now-${look}.png` });
  }
});

test("a story without a picture has the painted room on Home too", async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 801 });
  await play(page);
  await page.evaluate(async () => {
    const { data } = window as unknown as { data: Data };
    const [story] = await data.list<SavedRoleplay>("chat");
    if (story?.state === "open") await data.save({ id: story.id, collection: "chat", content: { ...story.content, picture: null } });
  });
  await page.goto("/#/");
  await expect(heading(page, "Snowed In at the Lantern")).toBeVisible();
  const front = page.getByRole("main").locator(".front .art");
  await expect(front.locator("img")).toHaveAttribute("src", /inn/);
  const colour = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--hue-room"));
  await expect.poll(colour).not.toBe("");
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/home-no-picture.png` });
});

test("a new story begins at the top of its first text, and goes to its end with the first message", async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 600 });
  await play(page);
  const story = page.getByRole("region", { name: "The story" });
  const left = () => story.evaluate((one) => one.scrollHeight - one.clientHeight - one.scrollTop);
  expect(await left()).toBeGreaterThan(40);
  expect(await story.evaluate((one) => one.scrollTop)).toBe(0);
  // Nothing newer is there yet.
  await expect(button(page, "Newest")).toHaveCount(0);
  await page.reload();
  await expect(box(page)).toBeVisible();
  await settled(page);
  expect(await story.evaluate((one) => one.scrollTop)).toBe(0);
  await write(page, "I shake off the snow.");
  await allow(page);
  await expect(newest(page)).toContainText("She nods.");
  await expect.poll(left).toBeLessThan(2);
});

test("the services that read a story are listed, and one can be taken back", async ({ page }) => {
  await play(page);
  service.answers = [say("“Yes?”", YOURS)];
  await write(page, "Marta?");
  await allow(page);
  await expect(newest(page)).toContainText("“Yes?”");
  await quiet(page);
  await button(page, "Turns and settings").first().click();
  await unfold(page, "Who may read it");
  await button(page, "Take it back from Lamp under the stairs").click();
  await expect(page.getByText("None yet. You are asked before the first one reads anything.")).toBeVisible();
  await page.keyboard.press("Escape");
  await write(page, "Marta, are you still there?");
  await expect(page.getByRole("dialog", { name: "May this AI service read the story?" })).toBeVisible();
  expect(service.asked).toHaveLength(1);
});

test("the user plays somebody else, and answers as the one who stands by", async ({ page }) => {
  await play(page);
  service.answers = [say("“Evening, Sam.”", YOURS), say("“And who is this, Sam?”", "\n[Next: Sam]")];
  await write(page, "Good evening, Marta.");
  await allow(page);
  await expect(newest(page)).toContainText("“Evening, Sam.”");
  await quiet(page);
  await button(page, "You play Sam").click();
  await button(page, "Bring in another of yours").click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Mara");
  await button(page, "Add").click();
  await expect(button(page, "You play Mara. Change")).toBeVisible();
  await write(page, "Good evening too, Marta.");
  await expect(newest(page)).toContainText("“And who is this, Sam?”");
  await expect(page.getByText("asks Sam")).toBeVisible();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/asks-you.png` });
  await button(page, "Answer as Sam").click();
  await expect(button(page, "You play Sam. Change")).toBeVisible();
  await expect(page.getByText("asks Sam")).toBeHidden();
  await button(page, "You play Sam. Change").click();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/two-personas.png` });
  await expect(page.getByText("Is there, sees everything and says nothing.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("article").filter({ hasText: "Good evening, Marta." })).toContainText("Sam");
  await expect(page.getByRole("article").filter({ hasText: "Good evening too" })).toContainText("Mara");
  expect(said.join("\n")).not.toMatch(/Mara|Sam/);
});

test("a scene director picks who is next, and a nudge counts for one reply", async ({ page }) => {
  const picture = async (name: string) => {
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.png` });
  };
  await play(page);
  service.answers = [say("“Evening, Sam.”", YOURS)];
  await write(page, "Good evening, Marta.");
  await allow(page);
  await expect(newest(page)).toContainText("“Evening, Sam.”");
  await quiet(page);
  expect(service.directing).toEqual([]);

  await button(page, "Turns and settings").click();
  await unfold(page, "Who speaks when");
  await page.getByLabel("Scene director").selectOption({ label: "small-compass, run by Lamp under the stairs, made for this" });
  await expect(page.getByLabel("It may nudge a reply")).toBeVisible();
  await expectAccessible(page);
  await picture("director-settings");
  await page.keyboard.press("Escape");

  await button(page, "Nudge the next reply").click();
  await page.getByLabel("Add one").fill("Somebody tells a joke about geese");
  await picture("nudge-own");
  await button(page, "Add and use").click();
  await expect(page.getByText("For the next reply: Somebody tells a joke about geese.")).toBeVisible();
  await picture("nudged");
  await button(page, "Nudge the next reply").click();
  await expect(page.getByLabel("Add one")).toHaveValue("");
  await expect(button(page, "Somebody tells a joke about geese")).toBeVisible();
  await expectAccessible(page);
  await picture("nudges");
  await page.keyboard.press("Escape");

  service.answers = [say("“Two geese walk in,” says Osric."), say("“And out again.”"), say("“Ha.”")];
  service.directions = ["Pim Hallow", "Pim Hallow", "Marta Quill"];
  await button(page, "Osric Vane answers next").click();
  await expect(newest(page)).toContainText("Two geese walk in");
  await quiet(page);
  await expect(page.getByText("For the next reply")).toBeHidden();
  const words = ({ messages }: (typeof service.asked)[number]) =>
    messages.map(({ content }) => content).join("\n");
  expect(words(service.asked[1]!)).toContain("a joke about geese");
  await button(page, "Let them talk").click();
  await expect(newest(page)).toContainText("“And out again.”");
  expect(words(service.asked[2]!)).not.toContain("a joke about geese");
  // Chance decides who began. Its own tests look at whom it picks after that.
  await expect(page.getByText(/ is about to write$/)).toBeVisible();
  await button(page, "Stop").click();
  expect(service.directing.length).toBeGreaterThan(1);
  expect(service.questions).toEqual([]);
  expect(said.join("\n")).not.toMatch(/geese|Sam/);
});

/** A PNG of one colour after another, drawn by the browser. */
const drawn = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [320, 190];
    const paint = canvas.getContext("2d")!;
    const colours = paint.createLinearGradient(0, 0, 320, 190);
    colours.addColorStop(0, "#24384f");
    colours.addColorStop(1, "#c9803a");
    paint.fillStyle = colours;
    paint.fillRect(0, 0, 320, 190);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });

test("the page takes the colours of the story's picture, and nothing of either is left once it locks", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await play(page);
  await page.evaluate(async (picture) => {
    const { data } = window as unknown as { data: Data };
    const [story] = await data.list<SavedRoleplay>("chat");
    if (story?.state !== "open") throw new Error("No story");
    const { id, collection, parent, content } = story;
    const bytes = Uint8Array.from(atob(picture), (sign) => sign.charCodeAt(0));
    await data.save({ id, collection, parent, content: { ...content, picture: await data.savePicture(id, bytes) } });
  }, await drawn(page));

  const taken = () => page.evaluate(() => document.documentElement.getAttribute("style") ?? "");
  await expect.poll(taken).toContain("--hue-room");
  await page.getByRole("link", { name: "Your stories" }).click();
  // Home begins with the story played last, so it takes them too.
  await expect(heading(page, "Snowed In at the Lantern")).toBeVisible();
  await expect.poll(taken).toContain("--hue-room");

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  const back = page.getByRole("banner").getByRole("link", { name: /Snowed In at the Lantern/ });
  await expect(back.locator("img")).toBeVisible();
  expect(await taken()).not.toMatch(/--(hue|lit|vivid)/);
  await expectAccessible(page);
  const address = await back.locator("img").getAttribute("src");
  // The map has them too, and the story still has them after it.
  const link = (await back.getAttribute("href"))!;
  const go = (to: string) => page.evaluate((hash) => void (location.hash = hash), to);
  await go(`${link}/map`);
  await expect(page).toHaveTitle("Map · InnKeeper");
  await expect.poll(taken).toContain("--hue-room");
  await page.goBack();
  await expect(back).toBeVisible();
  expect(await taken()).not.toMatch(/--(hue|lit|vivid)/);
  await back.click();
  await expect.poll(taken).toContain("--hue-room");
  await go(`${link}/map`);
  await expect(page).toHaveTitle("Map · InnKeeper");
  await expect(page.locator("[data-mark]").first()).toBeVisible();
  expect(await taken()).toContain("--hue-room");
  await page.goBack();
  await expect(page.getByRole("textbox", { name: /^Your message/ })).toBeVisible();
  await expect.poll(taken).toContain("--hue-room");
  const story = page.url();
  await page.goto(`${story}/worth`);
  await expect(heading(page, "Worth a look")).toBeVisible();
  await expect.poll(taken).toContain("--hue-room");
  await page.goto(story);
  await page.goto(story.replace(/#.*/, "#/settings"));
  await expect(back).toBeVisible();
  await button(page, "Lock").click();
  await expect(password(page)).toBeVisible();
  expect(await taken()).not.toMatch(/--(hue|lit|vivid)/);
  await expect(page.getByText("Snowed In at the Lantern")).toHaveCount(0);
  const isGone = page.evaluate((src) => fetch(src!).then(() => false, () => true), address);
  expect(await isGone).toBe(true);
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(kept).not.toMatch(/hue|vivid|Lantern/);
});

test("the colours of a story are picked by hand, kept, and given back to its picture", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await play(page);
  const lit = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--lit"));
  await expect.poll(lit).not.toBe("");
  const own = await lit();
  await button(page, "Turns and settings").click();
  await unfold(page, "What you see");
  const group = page.getByRole("group", { name: "Colours of the page" });
  await expect(group.getByRole("slider")).toHaveCount(0);
  await group.getByRole("switch", { name: "From the picture" }).uncheck();
  const light = group.getByRole("slider", { name: "Its light" });
  await light.fill("150");
  await expect(light).toHaveAttribute("aria-valuetext", "Green");
  expect(await lit()).toBe("150");
  await expectAccessible(page);
  const kept = () =>
    page.evaluate(async () => {
      const [story] = await (window as unknown as { data: Data }).data.list<SavedRoleplay>("chat");
      return story?.state === "open" ? story.content.colours : undefined;
    });
  await expect.poll(async () => (await kept())?.light).toBe(150);
  await page.reload();
  await expect(box(page)).toBeVisible();
  await expect.poll(lit).toBe("150");
  // Home begins with this story, so it has them too. On other pages they are the inn's again.
  await page.getByRole("link", { name: "Your stories" }).click();
  await expect(heading(page, "Snowed In at the Lantern")).toBeVisible();
  await expect.poll(lit).toBe("150");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  await expect(heading(page, "Settings")).toBeVisible();
  expect(await lit()).toBe("");
  await page.goBack();
  await expect(heading(page, "Snowed In at the Lantern")).toBeVisible();
  await page.waitForFunction(() => "data" in window);
  await page.goBack();
  await expect.poll(lit).toBe("150");
  await button(page, "Turns and settings").click();
  await unfold(page, "What you see");
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/colours.png` });
  await group.getByRole("switch", { name: "From the picture" }).check();
  await expect.poll(kept).toBeNull();
  await expect.poll(lit).toBe(own);
});

test("a picture of one's own, and one that an AI paints of this moment", async ({ page }) => {
  const picture = async (name: string) => {
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.png` });
  };
  await play(page);
  service.picture = await drawn(page);
  await change(page, "Picture of this moment");
  const file = { name: "door.png", mimeType: "image/png", buffer: Buffer.from(service.picture, "base64") };
  await page.locator("input[type=file]").setInputFiles(file);
  await page.getByLabel("What it shows").fill("The door of the inn");
  await expectAccessible(page);
  await button(page, "Keep this one").click();
  await expect(newest(page).getByRole("button", { name: "Picture: The door of the inn" })).toBeVisible();
  expect(service.painted).toEqual([]);

  service.answers = [say("“Shut that door.”", YOURS)];
  await write(page, "Good evening, Marta.");
  await allow(page);
  await expect(newest(page)).toContainText("Shut that door.");
  await quiet(page);
  await change(page, "Picture of this moment");
  await expect(page.getByText("It reads the newest messages, what people wear")).toBeVisible();
  await button(page, "Describe it for me").click();
  await expect(page.getByLabel("What Lamp under the stairs is told")).toHaveValue(/A low room by lamp light/);
  await expectAccessible(page);
  await picture("paint-moment");
  const told = page.getByLabel("What Lamp under the stairs is told");
  const words = await told.inputValue();
  await told.fill(`${words} Marta Quill stands in it.`);
  await expect(page.getByText("This names Marta Quill")).toBeVisible();
  await expectAccessible(page);
  await picture("paint-named");
  await told.fill(words);
  await expect(page.getByText("This names")).toHaveCount(0);
  await button(page, "Paint it with Lamp under the stairs").click();
  await expect(button(page, "Keep this one")).toBeVisible();
  await picture("painted-moment");
  expect(service.painted).toHaveLength(1);
  expect(service.painted[0]).toContain("A low room by lamp light, with snow on the floor.");
  expect(service.painted[0]).not.toMatch(/Marta|door/);
  await button(page, "Keep this one").click();
  await expect(newest(page).getByRole("button", { name: /^Picture: A low room/ })).toBeVisible();
  await expectAccessible(page);
  await picture("read-back-with-pictures");
  await newest(page).getByRole("button", { name: /^Picture: A low room/ }).click();
  await button(page, "Delete").last().click();
  await button(page, "Delete it for good").click();
  await expect(newest(page).getByRole("button", { name: /^Picture: / })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Picture: The door of the inn" })).toBeVisible();
  expect(said.join("\n")).not.toMatch(/lamp|door|Sam/);
});

test("a suggestion for one's own message goes into the box and is never sent", async ({ page }) => {
  await play(page);
  const shot = async (name: string) => {
    if (!process.env.SHOTS) return;
    for (const [size, viewport] of Object.entries(sizes)) {
      await page.setViewportSize(viewport);
      await page.screenshot({ path: `${process.env.SHOTS}/${name}-${size}.png` });
    }
  };
  await shot("1-suggest");
  await button(page, "Suggest").click();
  await expect(page.getByText("costs about as much as a reply")).toBeVisible();
  await shot("2-first-time");
  expect(service.asked).toEqual([]);
  await button(page, "Suggest").click();
  const question = page.getByRole("dialog", { name: "May this AI service read the story?" });
  await expect(question).toContainText("Your suggestion would come from small-lantern");
  expect(service.asked).toEqual([]);
  service.answers = [say("Sam: I shake off ", "the snow."), say("I ask for soup, and sit down."), say(`She nods.${YOURS}`)];
  await allow(page);
  await expect(box(page)).toHaveValue("I shake off the snow.");
  await expect(box(page)).toBeFocused();
  await expectAccessible(page);
  await shot("3-suggested");
  await expect(page.getByRole("article")).toHaveCount(1);
  await button(page, "Undo").click();
  await expect(box(page)).toHaveValue("");

  // On a phone it stands in the same row as the words, and has a word of its own.
  await page.setViewportSize(sizes.phone);
  await box(page).fill("((slower, please))");
  await expect(button(page, "Write it out")).toHaveCount(0);
  await box(page).fill("soup please");
  const inside = button(page, "Write it out");
  await expect(inside).toBeInViewport({ ratio: 1 });
  await expectAccessible(page);
  await inside.click();
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveValue("I ask for soup, and sit down.");
  expect(service.asked).toHaveLength(2);
  expect(service.asked[1]!.messages.map(({ content }) => content).join("\n")).toContain("soup please");
  await button(page, "Send").click();
  await expect(newest(page)).toContainText("She nods.");
  await quiet(page);
  await expect(page.getByRole("article").nth(-2)).toContainText("I ask for soup, and sit down.");
});

test("a quick reply can be read before the next one comes", async ({ page }) => {
  await play(page);
  const long = (who: string) => `${who} looks at the snow on the window and counts the lamps along the harbour wall. `.repeat(6).trim();
  service.answers = [say(long("Marta"), "\n[Next: Osric Vane]"), say(long("Osric"), YOURS)];
  await write(page, "Marta, what do you see out there?");
  await allow(page);
  await expect(newest(page)).toContainText("Marta looks");
  await expect(newest(page)).not.toContainText("wall. Marta");
  await expect(button(page, "Show all")).toBeVisible();
  await expectAccessible(page);
  await button(page, "Show all").click();
  // The AI has long said all of it, and nobody else has been asked.
  await expect(page.getByText("Osric Vane is about to write", { exact: true })).toBeVisible();
  await expect(newest(page)).toContainText(long("Marta"));
  await page.waitForTimeout(3500);
  await expect(newest(page)).toContainText(long("Marta"));
  expect(service.asked).toHaveLength(1);
  await button(page, "Go on").click();
  await expect(newest(page)).toContainText("Osric looks");

  // Whoever wants everything at once gets that, also in the next story.
  await button(page, "Turns and settings").click();
  await unfold(page, "What you see");
  const pace = page.getByRole("slider", { name: "How fast replies appear" });
  await expect(pace).toHaveAttribute("aria-valuetext", "At reading speed");
  await pace.fill("3");
  await expect(pace).toHaveAttribute("aria-valuetext", "All at once");
  await page.keyboard.press("Escape");
  await expect(newest(page)).toContainText(long("Osric"));
  await page.reload();
  await button(page, "Turns and settings").click();
  await unfold(page, "What you see");
  await expect(pace).toHaveAttribute("aria-valuetext", "All at once");
});

test("the user's message stays until the answer has words, and says how long that takes", async ({ page }) => {
  await play(page);
  const slow = (text: string) => later(5000, say(text, YOURS));
  service.answers = [
    slow("Marta wipes the bar and thinks of the old mill."),
    slow("Marta nods at the clock, which has stopped again."),
    slow("“Tomorrow, if the snow lets us,” says Marta at last."),
  ];
  await write(page, "Marta, what do you see out there?");
  await allow(page);
  const thinking = page.getByText("Marta Quill is thinking…", { exact: true });
  await expect(newest(page)).toContainText("what do you see out there?");
  await expect(thinking).toBeVisible();
  await expect(newest(page)).toContainText("old mill", { timeout: 10_000 });
  await quiet(page);
  await write(page, "Marta, how late is it?");
  await expect(thinking).toBeVisible();
  await expect(page.getByText("Usually about")).toHaveCount(0);
  await expect(newest(page)).toContainText("stopped again", { timeout: 10_000 });
  await quiet(page);
  await write(page, "Marta, when do we go?");
  await expect(newest(page)).toContainText("when do we go?");
  await expect(page.getByText("Usually about 5 seconds.", { exact: true })).toBeVisible();
  await expectAccessible(page);
  await expect(newest(page)).toContainText("“Tomorrow,", { timeout: 10_000 });
  await expect(page.getByText("Usually about")).toHaveCount(0);
});
