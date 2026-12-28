import { readFileSync } from "node:fs";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import type { SavedService } from "../src/app/ai/mine.svelte";
import type { Data } from "../src/app/data";
import type { Piece } from "../src/protocol/Piece";
import type { SavedMessage } from "../src/protocol/SavedMessage";
import type { SavedRoleplay } from "../src/protocol/SavedRoleplay";
import { button, heading, join, leave, openSecurity, PASSWORD, press, someone } from "./account/people";
import { beginStory } from "./chat/play";
import { change, talk, touch } from "./chat/line";
import { PretendService, say } from "./chat/service";
import { looks } from "../src/ui/theme";
import { cutOff, expectAccessible } from "./gallery/checks";

const ORIGIN = "http://localhost:8095";
test.use({ baseURL: ORIGIN });
test.setTimeout(150_000);

let service: PretendService;
test.beforeEach(async () => {
  service = await PretendService.start();
});
test.afterEach(() => service.stop());

const main = (page: Page) => page.getByRole("main");
const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
const newest = (page: Page) => page.getByRole("article").last();
const playedBy = (page: Page) => page.getByRole("list", { name: "Who plays" }).getByRole("listitem");

async function picture(page: Page, name: string) {
  if (!process.env.PICTURES) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${process.env.PICTURES}/${name}.png`, fullPage: true });
}

/** In each look: nothing cut off, outside the screen or hard to read, on a computer and on a phone. */
async function expectWhole(page: Page) {
  const before = page.viewportSize()!;
  for (const viewport of [before, before.width > 640 ? { width: 411, height: 801 } : { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    for (const look of looks) {
      await page.evaluate((look) => {
        document.documentElement.dataset.look = look;
        return document.fonts.ready;
      }, look);
      await test.step(`${look}, ${viewport.width} wide`, async () => {
        await expectAccessible(page);
        expect(await cutOff(page), "words that are cut off").toEqual([]);
        const wide = await main(page).evaluate((main) => main.scrollWidth - main.clientWidth);
        expect(wide, "scrolls sideways").toBe(0);
      });
    }
  }
  await page.evaluate(() => delete document.documentElement.dataset.look);
  await page.setViewportSize(before);
}

/** Whether the page has taken colours from a picture. */
const colours = (page: Page) => page.evaluate(() => document.documentElement.style.getPropertyValue("--lit"));

/** What went out of a guest's browser to anywhere but this server. */
const outside: string[] = [];

async function person(browser: Browser, viewport = { width: 1280, height: 900 }): Promise<Page> {
  const context = await browser.newContext({
    reducedMotion: "reduce",
    permissions: ["clipboard-read", "clipboard-write"],
    viewport,
  });
  const page = await context.newPage();
  await join(page, someone(), "e2e-chat-data");
  return page;
}

async function addPersona(page: Page, name: string) {
  await button(page, "Add a persona").click();
  const form = page.getByRole("dialog", { name: "Add a persona" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Description").fill(`${name} wears a green scarf.`);
  await button(page, "Add").click();
  await expect(form).toHaveCount(0);
}

const ownService = (): SavedService => ({
  name: "Lamp under the stairs",
  kind: "openai_compatible",
  base_url: `${service.address}/v1`,
  key: null,
  models: [{ id: "small-lantern", name: "small-lantern", context_tokens: 8000 }],
  no_retention: true,
});

/** Gives the story a picture of its own, and the page its colours. */
async function paint(page: Page) {
  const bytes = [...readFileSync("e2e/gallery/art/inn.webp")];
  await page.evaluate(async (bytes) => {
    const { data } = window as unknown as { data: Data };
    const [story] = await data.list<SavedRoleplay>("chat");
    if (story?.state !== "open") throw new Error("There is no story");
    const picture = await data.savePicture(story.id, new Uint8Array(bytes));
    await data.save({ id: story.id, collection: "chat", parent: null, content: { ...story.content, picture } });
  }, bytes);
  await expect.poll(() => colours(page)).not.toBe("");
}

/** Begins the inn story as Sam, with one answer in it. */
async function begin(page: Page) {
  await page.waitForFunction(() => "data" in window);
  await page.evaluate(
    (content) => (window as unknown as { data: Data }).data.save({ collection: "provider", parent: null, content }),
    ownService(),
  );
  await page.getByRole("button", { name: /Snowed In at the Lantern/ }).click();
  await addPersona(page, "Sam");
  await beginStory(page);
  await expect(box(page)).toBeVisible();
  service.answers = [say("“Boots off,” says Marta.")];
  await write(page, "I shake off the snow.");
  await button(page, "Allow for this story").click();
  await expect(newest(page)).toContainText("Boots off");
  await paint(page);
}

async function write(page: Page, text: string) {
  await box(page).fill(text);
  await button(page, "Send").click();
}

/** For whoever spoke in the message on screen, who then answers next. */
async function chooseModel(page: Page, speaker: string, name: string) {
  await page.getByRole("button", { name: `Change the model for ${speaker}` }).click();
  await page.getByRole("dialog").getByRole("radio", { name: new RegExp(name) }).check();
  await button(page, "Use this model").click();
  await button(page, `${speaker} answers next`).click();
}

/** Searches the story on screen. The host has it in the settings, and a guest under the story. */
async function searchFor(page: Page, words: string): Promise<Locator> {
  if (!(await button(page, "Search this story").isVisible())) await button(page, "Turns and settings").click();
  await button(page, "Search this story").click();
  const search = page.getByRole("dialog", { name: "Search this story" });
  await search.getByRole("searchbox").fill(words);
  return search;
}

/** The story's settings offer the taste, or not. */
async function expectTaste(host: Page, isOffered: boolean) {
  await button(host, "Turns and settings").click();
  const settings = host.getByRole("dialog", { name: "Turns and settings" });
  await settings.getByRole("button", { name: /^How it is told/ }).click();
  await expect(settings.getByRole("switch", { name: "Skip dull parts" })).toBeVisible();
  await expect(settings.getByRole("switch", { name: "Use my taste" })).toHaveCount(isOffered ? 1 : 0);
  await settings.getByRole("button", { name: "Close", exact: true }).click();
}

/** From the playing screen to the page for inviting. */
async function toInvites(host: Page) {
  await button(host, "Turns and settings").click();
  await host.getByRole("link", { name: "Play it with others" }).click();
  await expect(heading(host, "Play it with others")).toBeVisible();
}

async function linkFrom(host: Page, label: string): Promise<string> {
  await host.getByLabel("Who is it for?").fill(label);
  await host.getByRole("button", { name: /^(Make a link|A link for somebody else)$/ }).click();
  await expect(main(host)).toContainText(`For ${label}`);
  await button(host, "Copy link").last().click();
  const link = await host.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/^http:\/\/localhost:8095\/#join=/);
  await expect(main(host)).not.toContainText(link.split("=")[1]!);
  return link;
}

/** Follows the link and asks, as somebody who plays `persona`. Gives the code. */
async function knock(page: Page, link: string, name: string, persona: string, age?: number): Promise<string> {
  page.on("request", (request) => {
    if (!request.url().startsWith(ORIGIN) && !/^(data|blob):/.test(request.url())) outside.push(request.url());
  });
  await page.goto(link);
  await expect(heading(page, "Snowed In at the Lantern")).toBeVisible();
  expect(page.url()).not.toContain("join");
  await addPersona(page, persona);
  await page.getByLabel("What the others call you").fill(name);
  await expect(button(page, "Ask to join")).toBeDisabled();
  await page.getByLabel(/may read what I write here/).check();
  if (age !== undefined) {
    await page.getByLabel("I am 18 or older, and so is whom I play").check();
    await expect(button(page, "Ask to join")).toBeDisabled();
    await page.getByLabel(`Age of ${persona}`).fill(String(age));
    await expectWhole(page);
    await picture(page, "invited");
  }
  await button(page, "Ask to join").click();
  await expect(page.getByRole("heading", { name: "Waiting for Robin to let you in" })).toBeVisible();
  return codeOn(page);
}
/** The same for somebody who has a persona from before. */
async function knockAgain(page: Page, link: string, name: string): Promise<string> {
  await page.goto(link);
  await page.getByLabel("What the others call you").fill(name);
  await page.getByLabel(/may read what I write here/).check();
  await button(page, "Ask to join").click();
  await expect(page.getByRole("heading", { name: "Waiting for Robin to let you in" })).toBeVisible();
  return codeOn(page);
}
const codeOn = async (page: Page) => (await page.getByText(/^Code: /).textContent())!;

async function letIn(host: Page, name: string, code: string) {
  const door = host.getByRole("region", { name: `${name} asks to join` });
  await expect(door).toContainText(code, { timeout: 15_000 });
  await expect(door.getByRole("button", { name: "Let them in" })).toBeDisabled();
  await door.getByLabel("They told me the same code").check();
  await door.getByRole("button", { name: "Let them in" }).click();
  await expect(playedBy(host).filter({ hasText: name })).toBeVisible({ timeout: 15_000 });
}

/** Gives the box about their stories with other people a look before they go on. */
async function changeLock(page: Page, look: (box: Locator) => Promise<void>) {
  await openSecurity(page);
  await press(page, "Change your lock");
  await page.getByLabel("This is all mine").check();
  await look(main(page));
  await button(page, "Change my lock").click();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill("eleven copper kettles behind the orchard");
  await button(page, "Next").click();
  await page.getByLabel("I have saved this code").check();
  await button(page, "Change my lock").click();
  await expect(page.getByText("The lock on your stories was changed")).toBeVisible({ timeout: 20_000 });
}

async function sit(page: Page) {
  await page.getByRole("link", { name: "Play", exact: true }).click({ timeout: 25_000 });
  await expect(box(page)).toBeVisible({ timeout: 15_000 });
}

test("three people play one story, one leaves with a copy, and the host ends it", async ({ browser }) => {
  const [host, tom, una] = await Promise.all([person(browser), person(browser), person(browser, { width: 411, height: 801 })]);
  await begin(host);
  await expectTaste(host, true);
  await toInvites(host);
  await expect(button(host, "Make a link")).toBeDisabled();
  await expectWhole(host);
  await button(host, "What they may see").click();
  await expect(host.getByRole("dialog", { name: "What they may see" })).toContainText("all memories and your notes stay with you");
  await expectAccessible(host);
  await button(host, "Close").click();
  await host.getByLabel("What the others call you").fill("Robin");
  await host.getByRole("radio", { name: "No", exact: true }).check();
  await host.getByLabel("What happened so far").fill("Snow has closed the road.");
  await picture(host, "invite");
  const forTom = await linkFrom(host, "Tom");
  const forUna = await linkFrom(host, "Una");
  await picture(host, "links");

  const [tomsCode, unasCode] = [await knock(tom, forTom, "Tom", "Tam"), await knock(una, forUna, "Una", "Ilse")];
  await picture(una, "waiting-phone");
  await expectWhole(tom);
  await expect(host.getByRole("region", { name: "Una asks to join" })).toBeVisible({ timeout: 15_000 });
  await picture(host, "door");
  await expectWhole(host);
  expect(tomsCode).not.toBe(unasCode);
  await letIn(host, "Tom", tomsCode);
  await letIn(host, "Una", unasCode);

  await host.getByRole("link", { name: "Snowed In at the Lantern" }).click();
  await expect(box(host)).toBeVisible();
  await Promise.all([sit(tom), sit(una)]);
  // Nothing from before, but what the host wrote about it.
  await expect(tom.getByText("Snow has closed the road.").first()).toBeVisible();
  await expect(tom.getByText("Boots off")).toHaveCount(0);

  service.answers = [say("“Another one?” says Marta.\n[Next: Sam]")];
  await write(tom, "Tam stamps the snow from his boots.");
  await expect(newest(host)).toContainText("Tam stamps", { timeout: 15_000 });
  for (const page of [host, tom, una]) await expect(newest(page)).toContainText("“Another one?”", { timeout: 25_000 });
  await picture(tom, "playing");
  await picture(una, "playing-phone");
  await picture(host, "playing-host");
  await expectWhole(tom);
  await expectAccessible(una);
  // A guest's page takes its colours from the picture that came along.
  for (const page of [tom, una]) await expect.poll(() => colours(page)).toBe(await colours(host));
  expect(service.asked.at(-1)!.messages.map(({ content }) => content).join("\n")).toContain("Tam stamps");

  // Tom changes his own words for everybody, and nobody else's.
  await touch(tom, tom.getByRole("article").filter({ hasText: "Another one?" }));
  await expect(button(tom, "Change the words")).toHaveCount(0);
  await expect(button(tom, "Delete")).toHaveCount(0);
  await button(tom, "Close").click();
  await change(tom, "Change the words", tom.getByRole("article").filter({ hasText: "Tam stamps" }));
  await picture(tom, "own-line");
  await expectAccessible(tom);
  await tom.getByLabel("Edit this message").fill("Tam stamps the snow from both boots.");
  await button(tom, "Save").click();
  for (const page of [host, tom, una]) await expect(page.getByText("from both boots")).toBeVisible({ timeout: 15_000 });
  // On a phone a tap on a face says who plays them, and another who is here.
  await una.getByRole("group", { name: "Who is here" }).getByRole("button", { name: "Tam, played by Tom" }).click({ force: true });
  await expect(una.getByRole("group", { name: "Who is here" }).getByRole("status")).toContainText("played by Tom");
  await button(una, "Here").click();
  await expect(una.getByRole("dialog", { name: "Here" })).toContainText("The Lantern Inn, the common room");
  await expect(una.getByRole("dialog", { name: "Here" })).toContainText("You play Ilse");
  await expect(una.getByRole("dialog", { name: "Here" }).getByRole("listitem").filter({ hasText: "Tam" })).toContainText(/Played by\s*Tom/);
  await picture(una, "here-phone");
  await expectWhole(una);
  await button(una, "Close").click();

  // Each searches the story as they have it, and a hit leads there.
  service.answers = [say("“Shut the door!” says Marta.\n[Next: Sam]")];
  await write(una, "Ilse hangs up her lute.");
  for (const page of [host, tom, una]) await expect(newest(page)).toContainText("Shut the door", { timeout: 25_000 });
  const search = await searchFor(una, "“another one”");
  await expect(search.getByRole("listitem")).toHaveCount(1);
  await picture(una, "search-phone");
  await expectAccessible(una);
  await search.getByRole("button", { name: /Another one/ }).click();
  await expect(search).toHaveCount(0);
  await expect(una.getByRole("article").filter({ hasText: "“Another one?”" })).toBeInViewport();
  await una.reload();
  await expect(box(una)).toBeVisible({ timeout: 15_000 });
  // On a phone the box makes room while they read back, and a press brings it up again.
  await una.setViewportSize({ width: 411, height: 600 });
  await una.getByRole("article").last().hover();
  await una.mouse.wheel(0, -200);
  const handle = button(una, "Swipe up to write");
  await expect(handle).toBeInViewport({ ratio: 1 });
  await expect(box(una)).not.toBeInViewport();
  await picture(una, "reading-back-phone");
  await expectAccessible(una);
  await handle.click();
  await expect(box(una)).toBeInViewport();
  await una.setViewportSize({ width: 411, height: 801 });

  // What the host finds on another branch takes everybody there, so they are asked.
  service.answers = [say("“Close it!” says Marta.\n[Next: Sam]")];
  await change(host, "Write again");
  for (const page of [host, tom, una]) await expect(newest(page)).toContainText("Close it", { timeout: 25_000 });
  const found = await searchFor(host, "shut the door");
  await found.getByRole("button", { name: /Another version/ }).click();
  const question = host.getByRole("dialog", { name: "Go there with everybody?" });
  await picture(host, "search-asks");
  await expectAccessible(host);
  await question.getByRole("button", { name: "Stay here" }).click();
  await expect(found.getByRole("button", { name: /Another version/ })).toBeVisible();
  await expect(newest(tom)).toContainText("Close it");
  await found.getByRole("button", { name: /Another version/ }).click();
  await question.getByRole("button", { name: "Go there" }).click();
  await expect(question).toHaveCount(0);
  for (const page of [host, tom, una]) await expect(newest(page)).toContainText("Shut the door", { timeout: 15_000 });
  // The others have one version of it, and nothing to go to.
  await searchFor(tom, "close it");
  await expect(tom.getByText("Nothing found.")).toBeVisible();
  await button(tom, "Close").click();

  await box(una).pressSequentially("Ilse", { delay: 50 });
  await expect(tom.getByText("Una is writing")).toBeVisible({ timeout: 10_000 });
  await box(una).fill("");

  // Tom leaves and keeps what he could read.
  await tom.getByRole("button", { name: /^Who plays/ }).click();
  await picture(tom, "who-plays");
  await button(tom, "Leave the story").click();
  await expectAccessible(tom);
  await button(tom, "Leave").click();
  await tom.getByRole("link", { name: "Open my copy" }).click({ timeout: 20_000 });
  await expect(newest(tom)).toContainText("“Shut the door!”");

  // The host's browser changes the lock, and the two of them go on.
  service.answers = [say("“Sit,” says Osric.\n[Next: Sam]")];
  await expect(una.getByText("Waiting for Robin.")).toHaveCount(0, { timeout: 15_000 });
  await write(una, "Ilse looks for a chair.");
  for (const page of [host, una]) await expect(newest(page)).toContainText("“Sit,”", { timeout: 25_000 });

  // An AI answers what is asked out of character once the host says so.
  await una.getByRole("button", { name: "OOC" }).click();
  await expect(una.getByText("An AI outside it answers once Robin asks it to.")).toBeVisible();
  await box(una).fill("How long do we play today?");
  await button(una, "Send").click();
  await expect(una.getByText("Waiting for Robin to ask for a reply.")).toBeVisible();
  await picture(una, "question-phone");
  await expect(host.getByText("Una asked something out of character.")).toBeVisible({ timeout: 15_000 });
  await picture(host, "question-host");
  await expectAccessible(host);
  service.answers = [say("As long as you like.")];
  await button(host, "Ask for a reply").click();
  await expect(newest(una)).toContainText("As long as you like.", { timeout: 25_000 });
  // The host has it beside the story, with a dot until it is read.
  await host.getByRole("button", { name: /^Talk about the story.*Something new was said/ }).click({ timeout: 15_000 });
  await expect(talk(host).getByRole("article").last()).toContainText("As long as you like.");
  await picture(host, "answer-host");
  await expectAccessible(host);
  await talk(host).getByRole("button", { name: "Close", exact: true }).click();
  await expect(host.getByText("Una asked something")).toHaveCount(0);
  await una.getByRole("button", { name: "OOC" }).click();

  await toInvites(host);
  await button(host, "End it for everyone").click();
  await button(host, "End it").click();
  await expect(button(host, "Make a link")).toBeVisible({ timeout: 15_000 });
  await una.getByRole("link", { name: "Keep a copy" }).click({ timeout: 20_000 });
  // The screen before says it too.
  await expect(button(una, "Keep a copy")).toBeVisible();
  await expect(main(una)).toContainText("Robin has ended this story.");
  await picture(una, "ended-phone");
  await expectWhole(una);
  await button(una, "Keep a copy").click();
  await una.getByRole("link", { name: "Open my copy" }).click({ timeout: 20_000 });
  await button(una, "Talk on").click();
  await expect(talk(una).getByRole("article").last()).toContainText("As long as you like.");
  // The host's story goes on without them.
  await host.getByRole("link", { name: "Snowed In at the Lantern" }).click();
  await button(host, "Talk on").click();
  await expect(talk(host).getByRole("article").last()).toContainText("As long as you like.");
  await talk(host).getByRole("button", { name: "Close", exact: true }).click();
  // It would do nothing where somebody else has played.
  await expectTaste(host, false);
  // Only the host's browser speaks with an AI.
  expect(outside).toEqual([]);
});

test("a sexual story asks for ages, shows the past covered, and somebody is taken out", async ({ browser }) => {
  const [host, tom] = await Promise.all([person(browser), person(browser)]);
  await tom.goto("/#join=abc");
  await expect(main(tom)).toContainText("A part of the link is missing.");
  await expectAccessible(tom);
  await button(tom, "Close").click();
  await expect(heading(tom, "Your stories")).toBeVisible();

  await begin(host);
  await toInvites(host);
  await host.getByLabel("What the others call you").fill("Robin");
  await host.getByRole("radio", { name: "Yes", exact: true }).check();
  await expect(button(host, "Make a link")).toBeDisabled();
  for (const field of await host.getByRole("textbox", { name: /^Age of / }).all()) {
    if (!(await field.inputValue())) await field.fill("30");
  }
  await host.getByRole("radio", { name: /^Everything/ }).check();
  await host.getByText("Read over what they get").click();
  await expect(host.getByRole("listitem").filter({ hasText: "Boots off" })).toBeVisible();
  await expectWhole(host);
  await picture(host, "invite-everything");
  const first = await linkFrom(host, "Tom");
  await button(host, "Stop it").click();
  await expect(main(host)).not.toContainText("For Tom");
  await tom.goto(first);
  await tom.reload();
  await tom.goto(first);
  await expect(main(tom)).toContainText("Somebody has used it already");

  const link = await linkFrom(host, "Tom again");
  const code = await knock(tom, link, "Tom", "Tam", 25);
  await letIn(host, "Tom", code);
  await picture(host, "let-in");

  await sit(tom);
  // Tam was not there yet.
  await expect(tom.getByText("Tam wasn’t there")).toBeVisible();
  await expect(tom.getByText("Boots off")).toHaveCount(0);
  await expectWhole(tom);
  await picture(tom, "covered");
  await expect(tom.getByRole("article")).toHaveCount(0);
  const search = await searchFor(tom, "boots");
  await expect(search.getByText("Something that is covered for you has this too.")).toBeVisible();
  await expect(search).not.toContainText(/Boots off|Marta|Found/);
  await expect(search.getByRole("listitem")).toHaveCount(0);
  await picture(tom, "search-covered");
  await expectAccessible(tom);
  await button(tom, "Close").click();
  await button(tom, "Read it anyway").click();
  await expect(tom.getByText("Boots off")).toBeVisible();
  // Only his own device may read to him, and this one has no voice.
  await change(tom, "Read aloud");
  const voices = tom.getByRole("dialog", { name: "Voices" });
  await expect(voices).toContainText("no service can read aloud");
  await button(tom, "Close").click();
  await picture(tom, "covered-opened");
  await expectWhole(tom);
  // All that happened without Tam in a row is one, open or covered on both screens.
  await expect(tom.getByText("Elsewhere, 3 messages")).toBeVisible();
  await button(tom, "Cover it").click();
  await expect(tom.getByText("Boots off")).toHaveCount(0);

  // The host is gone for a while, and Tom writes on.
  await host.goto("about:blank");
  await expect(tom.getByText("Robin is away.")).toBeVisible({ timeout: 20_000 });
  await write(tom, "Tam waits by the door.");
  await expect(newest(tom)).toContainText("Tam waits by the door.");
  await picture(tom, "host-away");
  service.answers = [say("“Come in,” says Marta.\n[Next: Sam]")];
  await host.goto("/");
  await host.getByRole("link", { name: /Snowed In at the Lantern/ }).click();
  await expect(newest(tom)).toContainText("“Come in,”", { timeout: 30_000 });

  await host.getByRole("button", { name: /^Who plays/ }).click();
  await picture(host, "who-plays-host");
  await expectWhole(host);
  await button(host, "Take out: Tom").click();
  await host.getByRole("dialog", { name: "Take Tom out?" }).getByRole("button", { name: "Take Tom out" }).click();
  await expect(playedBy(host)).toHaveCount(1, { timeout: 15_000 });
  await tom.goto("/");
  await expect(main(tom)).toContainText("You are no longer in it", { timeout: 15_000 });
  // The card shows only their own persona, so it counts nobody.
  await expect(tom.getByRole("link", { name: /Snowed In at the Lantern/ })).not.toContainText("cast of");
  await picture(tom, "stories");
  await tom.getByRole("link", { name: /Snowed In at the Lantern/ }).click();
  await expectAccessible(tom);
  await button(tom, "Delete what I wrote").click();
  await expect(button(tom, "Delete what I wrote")).toHaveCount(0);
  await button(tom, "Take it off my stories").click();
  await expect(heading(tom, "Your stories")).toBeVisible();
});

test("somebody takes their request back, reports a message, and locks the app", async ({ browser }) => {
  const [host, tom] = await Promise.all([person(browser), person(browser)]);
  await begin(host);
  await toInvites(host);
  await host.getByLabel("What the others call you").fill("Robin");
  await host.getByRole("radio", { name: "No", exact: true }).check();
  await knock(tom, await linkFrom(host, "Tom"), "Tom", "Tam");
  await expect(host.getByRole("region", { name: "Tom asks to join" })).toBeVisible({ timeout: 15_000 });
  // The link is used, so there is nothing to copy any more.
  await expect(main(host)).toContainText("Somebody has used it. They wait for you to let them in.");
  await expect(button(host, "Copy link")).toHaveCount(0);
  await expect(main(host)).not.toContainText("Opens once");
  if (process.env.PICTURES) await host.screenshot({ path: `${process.env.PICTURES}/link-used.png`, fullPage: true });
  await button(tom, "Take it back").click();
  await expect(heading(tom, "Your stories")).toBeVisible();
  await expect(tom.getByRole("link", { name: /Snowed In at the Lantern/ })).toHaveCount(0);
  await expect(host.getByRole("region", { name: "Tom asks to join" })).toHaveCount(0, { timeout: 15_000 });
  await expect(main(host)).not.toContainText("For Tom");

  const code = await knockAgain(tom, await linkFrom(host, "Tom again"), "Tom");
  await letIn(host, "Tom", code);
  // Requests for news that are open in Tom's browser now.
  const open = new Set<unknown>();
  tom.on("request", (one) => void (one.url().endsWith("/news") && open.add(one)));
  for (const end of ["requestfinished", "requestfailed"] as const) tom.on(end as "requestfailed", (one) => void open.delete(one));
  await sit(tom);
  await host.getByRole("link", { name: "Snowed In at the Lantern" }).click();
  service.answers = [say("“Mind your tongue,” says Marta.\n[Next: Sam]")];
  await write(host, "Sam says something rude.");
  await expect(newest(tom)).toContainText("“Mind your tongue,”", { timeout: 20_000 });
  expect(open.size).toBe(1);

  // Nobody sees any more that Tom is here.
  await host.getByRole("button", { name: /^Who plays/ }).click();
  await expect(playedBy(host).filter({ hasText: "Tom" })).toContainText("Here");
  await tom.getByRole("button", { name: /^Who plays/ }).click();
  const seen = tom.getByRole("switch", { name: "The others see when I am here" });
  await seen.uncheck();
  await expect(playedBy(host).filter({ hasText: "Tom" })).toContainText("Away");
  await expect.poll(() => open.size).toBe(1);

  await button(tom, "Report messages").click();
  const report = tom.getByRole("dialog", { name: "Report messages" });
  await expect(report.getByRole("button", { name: "Report", exact: true })).toBeDisabled();
  await report.getByRole("checkbox", { name: "Sam" }).check();
  await picture(tom, "report");
  await expectWhole(tom);
  const answer = tom.waitForResponse("**/api/together/report");
  await report.getByRole("button", { name: "Report 1" }).click();
  expect((await answer).ok()).toBe(true);
  await expect(tom.getByText("Reported. Thank you.")).toBeVisible();

  // Everything of the story goes from the screen at once, and nothing listens any more.
  await box(tom).fill("Half a thought");
  await tom.evaluate(() => (location.hash = "#/settings"));
  await expect.poll(() => open.size).toBe(0);
  // So do the colours of its picture.
  await expect.poll(() => colours(tom)).toBe("");
  await tom.goBack();
  await expect(newest(tom)).toContainText("“Mind your tongue,”", { timeout: 15_000 });
  await expect(box(tom)).toHaveValue("");
  await expect.poll(() => colours(tom)).not.toBe("");
  await box(tom).fill("Half a thought");
  await leave(tom, "Lock");
  await expect.poll(() => open.size).toBe(0);
  expect(await colours(tom)).toBe("");
  expect(await tom.content()).not.toMatch(/Mind your tongue|something rude|Half a thought|Lantern/);
  await button(host, "Close").click();
  await leave(host, "Lock");
  await expect(heading(host, "Welcome back")).toBeVisible();
  await expect.poll(() => host.content()).not.toMatch(/Mind your tongue|something rude|Lantern/);
});

test("the host keeps somebody out of sight, and asks for another AI and for ages", async ({ browser }) => {
  const [host, tom] = await Promise.all([person(browser), person(browser)]);
  await begin(host);
  // Another window has the story open since before anybody else was in it.
  const other = await host.context().newPage();
  await other.goto(host.url());
  await expect(box(other)).toBeVisible();
  await expect(other.getByRole("button", { name: /^Who plays/ })).toHaveCount(0);
  await toInvites(host);
  await host.getByLabel("What the others call you").fill("Robin");
  await host.getByRole("radio", { name: "No", exact: true }).check();
  const code = await knock(tom, await linkFrom(host, "Tom"), "Tom", "Tam");
  // It knows now that others are in it. Which of the two plays is a matter of moments.
  await expect(other.getByRole("button", { name: /^Who plays/ })).toBeVisible({ timeout: 15_000 });
  await other.close();
  await letIn(host, "Tom", code);
  await host.getByRole("link", { name: "Snowed In at the Lantern" }).click();
  await sit(tom);

  await host.getByRole("button", { name: /^Who plays/ }).click();
  await button(host, "Keep out of sight: Osric Vane").click();
  await expect(host.getByText("The others do not know that they are there")).toBeVisible();
  await button(host, "Pause: Tom").click();
  await expect(button(host, "Unpause: Tom")).toBeVisible();
  await expectAccessible(host);
  await picture(host, "known");
  await button(host, "Close").click();
  // Tom is paused, so his words set nothing off.
  const asked = service.asked.length;
  await write(tom, "Tam coughs.");
  await expect(newest(host)).toContainText("Tam coughs.", { timeout: 15_000 });
  await host.waitForTimeout(6500);
  expect(service.asked).toHaveLength(asked);
  await host.getByRole("button", { name: /^Who plays/ }).click();
  await button(host, "Unpause: Tom").click();
  await button(host, "Close").click();

  // Another AI has to wait for Tom's yes.
  await host.evaluate(
    (content) => (window as unknown as { data: Data }).data.save({ collection: "provider", parent: null, content }),
    { ...ownService(), name: "Lamp in the attic", models: [{ id: "tall-lantern", name: "tall-lantern", context_tokens: 8000 }] },
  );
  await chooseModel(host, "Marta Quill", "tall-lantern");
  service.answers = [say("“Bless you,” says Marta.\n[Next: Sam]")];
  await write(host, "Sam looks around.");
  await button(host, "Allow for this story").click();
  await expect(host.getByText(/Waiting for Tom to allow/)).toBeVisible({ timeout: 15_000 });
  await expect(tom.getByText("Robin wants to use another AI.")).toBeVisible({ timeout: 15_000 });
  await picture(tom, "another-ai");
  await picture(host, "another-ai-host");
  await expectWhole(tom);
  expect(service.asked).toHaveLength(asked);
  await button(tom, "Allow it").click();
  await expect(host.getByText(/Waiting for Tom to allow/)).toHaveCount(0, { timeout: 15_000 });

  // It turns sexual, and the host thinks better of it.
  await toInvites(host);
  const part = host.getByRole("region", { name: "Sexual content" });
  await part.getByRole("radio", { name: "Yes" }).check();
  await expect(button(host, "Ask everybody")).toBeDisabled();
  for (const field of await part.getByRole("textbox", { name: /^Age of / }).all()) {
    if (!(await field.inputValue())) await field.fill("30");
  }
  await button(host, "Ask everybody").click();
  await expect(part).toContainText("Waiting for Tom to say that they are 18 or older.");
  await expectWhole(host);
  await picture(host, "sexual-later");
  await expect(tom.getByText("Robin says that this story will be sexual.")).toBeVisible({ timeout: 15_000 });
  await picture(tom, "sexual-asked");
  await button(host, "Don’t ask any more").click();
  await expect(tom.getByText("Robin says that this story will be sexual.")).toHaveCount(0, { timeout: 15_000 });
  // Asked again, Tom says yes, and how old Tam is.
  await part.getByRole("radio", { name: "Yes" }).check();
  await button(host, "Ask everybody").click();
  await button(tom, "We are both 18 or older").click({ timeout: 15_000 });
  const age = tom.getByRole("dialog", { name: "How old is Tam?" });
  await age.getByLabel("Age of Tam").fill("17");
  await expect(age.getByRole("button", { name: "We are both 18 or older" })).toBeDisabled();
  await expectAccessible(tom);
  await age.getByLabel("Age of Tam").fill("27");
  await age.getByRole("button", { name: "We are both 18 or older" }).click();
  await expect(part).toContainText("You said that this story is sexual.", { timeout: 15_000 });
});

test("a new lock takes a player out with their words, and ends what a host has opened", async ({ browser }) => {
  test.setTimeout(150_000);
  const [host, tom, una] = await Promise.all([person(browser), person(browser), person(browser)]);
  await begin(host);
  await toInvites(host);
  await host.getByLabel("What the others call you").fill("Robin");
  await host.getByRole("radio", { name: "No", exact: true }).check();
  await letIn(host, "Tom", await knock(tom, await linkFrom(host, "Tom"), "Tom", "Tam"));
  await letIn(host, "Una", await knock(una, await linkFrom(host, "Una"), "Una", "Ilse"));
  await host.getByRole("link", { name: "Snowed In at the Lantern" }).click();
  await Promise.all([sit(tom), sit(una)]);
  service.answers = [say("“Another one?” says Marta.\n[Next: Sam]")];
  await write(tom, "Tam stamps the snow from his boots.");
  await expect(newest(host)).toContainText("“Another one?”", { timeout: 25_000 });
  await expect(host.getByText("Tam stamps")).toBeVisible();

  await changeLock(tom, async (page) => {
    await expect(page).toContainText("You leave Snowed In at the Lantern with Robin.");
    await page.getByLabel("Delete what I wrote in the stories of others").check();
    await picture(tom, "lock-player");
    await expectAccessible(tom);
  });
  await expect(host.getByText("Tam stamps")).toHaveCount(0, { timeout: 20_000 });
  await tom.goto("/");
  await expect(main(tom)).toContainText("You are no longer in it", { timeout: 15_000 });

  // Una writes on while the host is away.
  await expect(una.getByText("Waiting for Robin.")).toHaveCount(0, { timeout: 15_000 });
  await host.goto("/#/settings");
  await expect(una.getByText("Robin is away.")).toBeVisible({ timeout: 25_000 });
  await write(una, "Ilse hums an old song.");
  await expect(newest(una)).toContainText("Ilse hums");
  await changeLock(host, async (page) => {
    await expect(page).toContainText("Snowed In at the Lantern ends for the others.");
    await expect(page.getByLabel("Delete what I wrote in the stories of others")).toHaveCount(0);
    await picture(host, "lock-host");
  });
  await una.goto("/");
  await una.getByRole("link", { name: /Snowed In at the Lantern/ }).click();
  await expect(main(una)).toContainText("Robin has ended this story.", { timeout: 20_000 });
  // The host's own story is all there, and theirs alone.
  await host.goto("/");
  await host.getByRole("link", { name: /Snowed In at the Lantern/ }).click();
  await expect(newest(host)).toContainText("Ilse hums", { timeout: 20_000 });
  await expect(host.getByText("“Another one?”")).toBeVisible();
});

test("each sees the host's map as their persona knows it, and the host can show everyone", async ({ browser }) => {
  const [host, tom, una] = await Promise.all([person(browser), person(browser), person(browser, { width: 411, height: 801 })]);
  await begin(host);
  await toInvites(host);
  await host.getByLabel("What the others call you").fill("Robin");
  await host.getByRole("radio", { name: "No", exact: true }).check();
  await letIn(host, "Tom", await knock(tom, await linkFrom(host, "Tom"), "Tom", "Tam"));
  await letIn(host, "Una", await knock(una, await linkFrom(host, "Una"), "Una", "Ilse"));
  await host.getByRole("link", { name: "Snowed In at the Lantern" }).click();
  await Promise.all([sit(tom), sit(una)]);
  await expect(main(una)).toContainText("Nothing has been said yet.");
  await expect(main(una)).not.toContainText("{{");
  await expectAccessible(una);
  await picture(una, "first-look-phone");
  service.answers = [say("[Now: First evening | The common room]\n“Another one?” says Marta.\n[Next: Sam]")];
  await write(tom, "Tam stamps the snow from his boots.");
  await expect(newest(tom)).toContainText("“Another one?”", { timeout: 25_000 });
  await picture(una, "first-words-phone");

  // They know only where they have been, though the story has more places.
  const mark = (page: Page, name: string) => page.locator("[data-mark]").filter({ hasText: name });
  for (const page of [tom, una]) {
    await page.getByRole("link", { name: "Map", exact: true }).click();
    await expect(page.locator("[data-mark]")).toHaveCount(1);
    await expect(mark(page, "The Lantern Inn")).toBeVisible();
  }
  await expect(tom.getByText("As Tam knows it")).toBeVisible();
  for (const name of ["Draw", "Add"]) await expect(button(tom, name)).toHaveCount(0);

  // The host draws a place that nobody has heard of, and somebody speaks of another.
  await host.getByRole("button", { name: /^Place: / }).click();
  await host.getByRole("dialog", { name: "Here" }).getByRole("button", { name: "Whole map" }).click();
  await button(host, "Add").click();
  await button(host, "Place").click();
  await host.getByRole("group", { name: "New place", exact: true }).getByRole("button", { name: "Name" }).click();
  await host.getByRole("textbox", { name: "Name", exact: true }).fill("Old Mill");
  await host.keyboard.press("Enter");
  await button(host, "Done").click();
  await mark(host, "Old Mill").click();
  await button(host, "Make it a place of this story").click();
  await expect(button(host, "Make it a place of this story")).toHaveCount(0);
  await picture(host, "map-host");
  await host.locator(".way-back").click();
  service.answers = [say("“Greywether Pass is closed,” says Osric.\n[Next: Sam]")];
  await write(host, "Sam asks about the road.");
  for (const page of [tom, una]) await expect(mark(page, "Greywether Pass")).toBeVisible({ timeout: 25_000 });
  await expect(tom.locator("[data-mark]")).toHaveCount(2);
  await expectAccessible(tom);
  await expectAccessible(una);
  await picture(tom, "map-player");
  await picture(una, "map-player-phone");

  service.answers = [say("“Then the Old Mill it is,” says Osric.\n[Next: Sam]")];
  await write(host, "Sam asks for another way.");
  await expect(mark(tom, "Old Mill")).toBeVisible({ timeout: 25_000 });
  await mark(tom, "Old Mill").click();
  await button(tom, "Go there").click();
  await expect(box(tom)).toHaveValue("I go to Old Mill.");
  for (const one of ["Sam", "Ilse"]) await button(tom, `${one} comes along`).click();
  await button(tom, "Send").click();
  await expect(newest(host)).toContainText("I go to Old Mill.", { timeout: 15_000 });

  // Everyone shows for all of them, and all are told.
  const settings = async (page: Page) => {
    await button(page, "Settings of the map").click();
    return page.getByRole("dialog", { name: "The map" });
  };
  await expect(await settings(una)).toContainText("You see what your character knows.");
  await host.getByRole("button", { name: /^Place: / }).click();
  await host.getByRole("dialog", { name: "Here" }).getByRole("button", { name: "Whole map" }).click();
  const everyone = (await settings(host)).getByRole("switch", { name: "Show everyone" });
  await everyone.click();
  const sure = host.getByRole("dialog", { name: "Show everyone to all of you?" });
  await expectAccessible(host);
  await picture(host, "map-everyone");
  await sure.getByRole("button", { name: "Cancel" }).click();
  await expect(everyone).not.toBeChecked();
  await everyone.click();
  await sure.getByRole("button", { name: "Show everyone" }).click();
  await expect(una.getByText("Whoever began the story shows everyone")).toBeVisible({ timeout: 15_000 });
  await picture(una, "map-everyone-phone");
  await everyone.click();
  await expect(una.getByText("You see what your character knows.")).toBeVisible({ timeout: 15_000 });
});

const TUNE = "somebody hums a dance tune";

/** Sam wishes for something, and enough has been said for its first hint. */
async function wish(page: Page) {
  await page.evaluate(async (text) => {
    const { data } = window as unknown as { data: Data };
    const open = async <T>(collection: "chat" | "persona" | "message", parent: string | null = null) =>
      (await data.list<T>(collection, parent)).flatMap((one) => (one.state === "open" ? [{ ...one, content: one.content }] : []));
    const [sam] = await open<Piece>("persona");
    const hints = [text, "somebody asks for a dance"].map((of) => ({ id: crypto.randomUUID(), text: of }));
    const wishes = [{ id: crypto.randomUUID(), text: "To be asked to dance", on: true, covered: true, hints }];
    await data.save({ id: sam!.id, collection: "persona", parent: null, content: { ...sam!.content, wishes } });
    const [story] = await open<SavedRoleplay>("chat");
    const said = await open<SavedMessage>("message", story!.id);
    let newest = story!.content.newest;
    const last = said.find(({ id }) => id === newest)!.content;
    for (let at = 0; at < 12; at++) {
      const id = crypto.randomUUID();
      const content = { ...last, id, after: newest, text: `“Still snowing,” says Marta, ${at}.` };
      await data.save({ id, collection: "message", parent: story!.id, content });
      newest = id;
    }
    await data.save({ id: story!.id, collection: "chat", parent: null, content: { ...story!.content, newest } });
  }, TUNE);
  await page.reload();
  await expect(newest(page)).toContainText("Still snowing");
}

for (const isOpened of [false, true]) {
  test(`a hint of a secret wish is ${isOpened ? "kept back once the story is opened, before anybody is in it" : "given in a story of one's own"}`, async ({ browser }) => {
    const host = await person(browser);
    await begin(host);
    await wish(host);
    if (isOpened) {
      await toInvites(host);
      await host.getByLabel("What the others call you").fill("Robin");
      await host.getByRole("radio", { name: "No", exact: true }).check();
      await linkFrom(host, "Tom");
      await host.getByRole("link", { name: "Snowed In at the Lantern" }).click();
      await expect(host.getByRole("button", { name: "Who plays, 1" })).toBeVisible({ timeout: 15_000 });
    }
    const before = service.asked.length;
    service.answers = [say("“Then stay,” says Marta.\n[Next: Sam]")];
    await write(host, "Sam looks out of the window.");
    await expect(newest(host)).toContainText("Then stay", { timeout: 15_000 });
    const sent = JSON.stringify(service.asked.slice(before));
    expect(sent).toContain("Sam looks out of the window.");
    expect(sent.includes(TUNE)).toBe(!isOpened);
    expect(sent).not.toContain("To be asked to dance");
  });
}

test("one goes up to the pass alone, each place goes on by itself, and they meet again", async ({ browser }) => {
  const [host, tom, una] = await Promise.all([person(browser), person(browser), person(browser, { width: 411, height: 801 })]);
  await begin(host);
  await toInvites(host);
  await host.getByLabel("What the others call you").fill("Robin");
  await host.getByRole("radio", { name: "No", exact: true }).check();
  await letIn(host, "Tom", await knock(tom, await linkFrom(host, "Tom"), "Tom", "Tam"));
  await letIn(host, "Una", await knock(una, await linkFrom(host, "Una"), "Una", "Ilse"));
  await host.getByRole("link", { name: "Snowed In at the Lantern" }).click();
  await Promise.all([sit(tom), sit(una)]);
  service.answers = [say("[Now: First evening | The common room]\n“Greywether Pass is closed,” says Marta.\n[Next: Sam]")];
  await write(tom, "Tam stamps the snow from his boots.");
  for (const page of [host, tom, una]) await expect(newest(page)).toContainText("Pass is closed", { timeout: 25_000 });

  const goAlone = async (page: Page, to: string) => {
    await page.getByRole("link", { name: "Map", exact: true }).click();
    await page.locator("[data-mark]").filter({ hasText: to }).click();
    await button(page, "Go there").click();
    await expect(page.getByText(`Going to ${to}`)).toBeVisible();
    for (const one of ["Sam", "Tam", "Ilse"]) await expect(page.getByRole("button", { name: `${one} comes along`, pressed: true })).toHaveCount(0);
    const along = page.getByRole("button", { name: /comes along$/, pressed: true });
    while ((await along.count()) > 0) await along.first().click();
  };
  await goAlone(tom, "Greywether Pass");
  await picture(tom, "apart-going");
  await expectAccessible(tom);
  service.answers = [say("The wind howls up there.\n[Next: Tam]")];
  await button(tom, "Send").click();
  await expect(newest(tom)).toContainText("The wind howls", { timeout: 25_000 });
  // It stands covered below what she reads, and takes her away from nothing.
  await expect(una.getByText("Tam leaves.")).toBeVisible({ timeout: 15_000 });
  await expect(newest(una)).toContainText("Pass is closed");
  await picture(una, "apart-stays-phone");
  await expect(una.getByText("Ilse wasn’t there")).toBeVisible({ timeout: 15_000 });
  // The host's page does the same.
  await expect(newest(host)).toContainText("Pass is closed");
  await expect(host.getByText("Tam leaves.")).toBeVisible();
  await picture(host, "apart-stays-host");
  await expect(host.getByText("Sam wasn’t there")).toBeVisible();
  for (const page of [host, una]) await expect(page.getByText("The wind howls")).toHaveCount(0);
  await expect(host.getByRole("button", { name: "Place: The common room" })).toBeVisible();
  await picture(host, "apart-host");
  await picture(una, "apart-phone");
  // What is told under the button has room.
  for (const page of [host, una]) {
    const [above, under] = [await button(page, "Read it anyway").boundingBox(), await page.getByText("Tam leaves.").boundingBox()];
    expect(under!.y - above!.y - above!.height).toBeGreaterThanOrEqual(6);
  }
  await expectAccessible(una);

  service.answers = [say("Marta shrugs.\n[Next: Ilse]")];
  await write(una, "Ilse asks where he went.");
  for (const page of [host, una]) await expect(newest(page)).toContainText("Marta shrugs.", { timeout: 25_000 });
  const asked = service.asked.at(-1)!.messages.map(({ content }) => content).join("\n");
  expect(asked).toContain("Ilse asks where he went.");
  expect(asked).not.toMatch(/The wind howls|I go to Greywether/);
  await expect(tom.getByText("Tam wasn’t there")).toBeVisible({ timeout: 15_000 });
  await expect(newest(tom)).toContainText("The wind howls");
  await expect(tom.getByText("Marta shrugs.")).toHaveCount(0);

  // It is covered for the suspense, and one may look.
  await expect(una.getByText("The wind howls")).toHaveCount(0);
  await button(una, "Read it anyway").click();
  await expect(una.getByText("The wind howls")).toBeVisible();
  await picture(una, "apart-opened-phone");
  await expectWhole(una);
  // It says where it goes on for her, and not where she was not.
  await expect(una.getByText("First evening, The common room")).toHaveCount(1);
  await expect(una.getByText("First evening, Greywether Pass")).toHaveCount(0);
  await expect(tom.getByText("First evening, The common room")).toHaveCount(1);
  await expect(tom.getByText("First evening, Greywether Pass")).toHaveCount(1);
  await picture(tom, "apart-opened");

  service.answers = [say("Snow falls off his coat.\n[Next: Sam]")];
  await goAlone(tom, "The Lantern Inn");
  await button(tom, "Send").click();
  for (const page of [host, tom, una]) await expect(newest(page)).toContainText("Snow falls off his coat.", { timeout: 25_000 });
  await picture(host, "apart-met");

  // What he missed stays covered in his copy too.
  await tom.getByRole("button", { name: /^Who plays/ }).click();
  await button(tom, "Leave the story").click();
  await button(tom, "Leave").click();
  await tom.getByRole("link", { name: "Open my copy" }).click({ timeout: 20_000 });
  await expect(newest(tom)).toContainText("Snow falls off his coat.");
  await expect(tom.getByText("Tam wasn’t there")).toBeVisible();
  await expect(tom.getByText("The wind howls")).toBeVisible();
  await expect(tom.getByText("Marta shrugs.")).toHaveCount(0);
});
