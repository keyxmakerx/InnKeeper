import { expect, type Page, test } from "@playwright/test";
import { button, join, PASSWORD, password } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";
import { beginStory } from "./chat/play";

// Making a character in three steps, and a new story that begins with a line, in the real app.
test.use({ contextOptions: { reducedMotion: "reduce" } });

/** In both sizes and colours. With PICTURES, a folder, also as pictures in all three looks. */
async function looksRight(page: Page, name: string) {
  const before = page.viewportSize()!;
  for (const viewport of Object.values(sizes)) {
    await page.setViewportSize(viewport);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expectAccessible(page);
    }
    if (!process.env.PICTURES) continue;
    const size = viewport === sizes.phone ? "phone" : "computer";
    for (const look of ["velvet", "block", "ink"]) {
      await page.evaluate((to) => (document.documentElement.dataset.look = to), look);
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${process.env.PICTURES}/${name}-${look}-${size}.png` });
    }
    await page.evaluate(() => (document.documentElement.dataset.look = "velvet"));
  }
  await page.setViewportSize(before);
}

test("somebody is made in three steps, with a painted face, and begins a story", async ({ page }) => {
  test.slow();
  // From the start, because Home shows some of the faces already.
  const asked = new Set<string>();
  page.on("request", (request) => /\/assets\/.*\.webp$/.test(request.url()) && asked.add(request.url()));
  await join(page);
  await page.goto("/#/collection");
  await page.getByRole("main").getByRole("link", { name: "Somebody new" }).click();
  await page.getByLabel("Who is it?").fill("A night watchman who is afraid of the dark.");
  // The log of a proxy does not tell how far somebody scrolled, nor which face it was.
  await expect.poll(() => asked.size, { timeout: 30_000 }).toBeGreaterThanOrEqual(128);
  await page.getByRole("radio", { name: "Face 3", exact: true }).check();
  await looksRight(page, "somebody-1");

  // What was typed is not lost by a tap beside it.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home" }).click();
  await button(page, "Stay here").click();
  await button(page, "Go on").click();
  await page.getByLabel("Name", { exact: true }).fill("Bram Oakes");
  await page.getByLabel("In one line").fill("Walks the wall at night.");
  await page.getByLabel("Age").fill("4o1");
  await expect(page.getByLabel("Age")).toHaveValue("41");
  await page.getByLabel("Appearance").fill("Grey coat, two lanterns.");
  await page.getByLabel("Secrets").fill("Sings so that nobody hears him breathe.");
  await looksRight(page, "somebody-2");
  await button(page, "Go on").click();
  await expect(page.getByRole("heading", { level: 1, name: "Bram Oakes" })).toBeVisible();
  await page.getByLabel("What they say first").fill("“Who’s there? Say it twice.”");
  await looksRight(page, "somebody-3");
  await button(page, "Save").click();

  await expect(page).toHaveURL(/\/change$/);
  await expect(page.getByRole("heading", { level: 1, name: "Bram Oakes" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Appearance, text" })).toHaveValue("Grey coat, two lanterns.");
  await expect(page.getByLabel("Age", { exact: true })).toHaveValue("41");
  await expect(page.locator(".front img")).toBeVisible();

  await button(page, "Begin a story").click();
  await expect(page.getByRole("list", { name: "Who is there" })).toContainText("Bram Oakes");
  await page.getByRole("radio", { name: "A manor in the fog" }).check();
  await page.getByLabel("What the narrator says first").fill("The gate is open, and it never is.");
  await button(page, "Add a persona").click();
  const adding = page.getByRole("dialog", { name: "Add a persona" });
  await adding.getByLabel("Name").fill("Sam");
  await adding.getByRole("button", { name: "Add", exact: true }).click();
  await expect(adding).toHaveCount(0);
  await looksRight(page, "new-story");
  await button(page, "Begin").click();
  await expect(page).toHaveURL(/#\/story\/[^/]+$/);
  await expect(page.getByText("The gate is open, and it never is.")).toBeVisible();

  // Home begins with it, and its picture.
  await page.goto("/#/");
  await expect(page.getByRole("heading", { level: 1, name: "A story with Bram Oakes" })).toBeVisible();
  await expect(page.locator(".front img")).toBeVisible();
  await expect(page.getByRole("list", { name: "Your people" })).toContainText("Bram Oakes");
  await looksRight(page, "home");
  // Another tab locks while Home is open: no name, picture or colour of theirs stays.
  const other = await page.context().newPage();
  await other.goto("/#/settings");
  await button(other, "Lock").click();
  await expect(page.getByRole("heading", { level: 1, name: "Welcome back" })).toBeVisible();
  expect(await page.content()).not.toMatch(/Bram Oakes|blob:|--hue-room/);
  await other.close();
  await password(page).fill(PASSWORD);
  await button(page, "Unlock").click();
  await page.getByRole("link", { name: "Carry on" }).click();
  await expect(page.getByText("The gate is open, and it never is.")).toBeVisible();
});

test("the first sentence is kept as their line, and another one takes its place", async ({ page }) => {
  await join(page);
  await page.goto("/#/collection/new");
  const sentence = page.getByLabel("Who is it?");
  const line = page.getByLabel("In one line");
  await sentence.fill("A night watchman.");
  await button(page, "Go on").click();
  await expect(line).toHaveValue("A night watchman.");
  await button(page, "Back").click();
  await sentence.fill("A night watchman with a grey coat.");
  await button(page, "Go on").click();
  await expect(line).toHaveValue("A night watchman with a grey coat.");
  await button(page, "Go on").click();
  await button(page, "Save").click();
  await expect(page).toHaveURL(/\/change$/);
  await expect(page.getByLabel("In one line")).toHaveValue("A night watchman with a grey coat.");

  // A part that is still empty says so.
  await page.goto("/#/collection");
  await page.getByRole("list", { name: "Characters" }).getByRole("button").first().click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Personality" })).toBeVisible();
  await expect(page.getByRole("dialog").getByText("Nothing written yet.").first()).toBeVisible();
  await looksRight(page, "empty-parts");
  await button(page, "Close").click();

  // What the person wrote there themselves stays.
  await page.goto("/#/collection/new");
  await sentence.fill("A baker.");
  await button(page, "Go on").click();
  await line.fill("Bakes at night.");
  await button(page, "Back").click();
  await sentence.fill("A baker with a secret door.");
  await button(page, "Go on").click();
  await expect(line).toHaveValue("Bakes at night.");
});

test("a ready story asks who one is before it begins, and its own page has its colours", async ({ page }) => {
  await join(page);
  await page.getByRole("button", { name: /Snowed In/ }).click();
  await button(page, "Begin the story").click();
  await expect(page.getByRole("heading", { name: "Who you are" })).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Say who you are first." })).toBeVisible();
  await button(page, "Add a persona").click();
  const adding = page.getByRole("dialog", { name: "Add a persona" });
  await adding.getByLabel("Name").fill("Sam");
  await adding.getByRole("button", { name: "Add", exact: true }).click();
  await beginStory(page);
  await expect(page).toHaveURL(/#\/story\/[^/]+$/);

  await page.goto(`${page.url()}/write`);
  await expect(page.getByRole("region", { name: "Front page" }).locator("img")).toBeVisible();
  const colours = () => page.evaluate(() => document.documentElement.getAttribute("style") ?? "");
  await expect.poll(colours).toContain("--hue-room");
  await looksRight(page, "story-page");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect.poll(colours).not.toContain("--hue-room");
});

test("how open a story is stands on its picture, is chosen there, and shows on Home and in Yours", async ({ page }) => {
  await join(page);
  await page.getByRole("button", { name: /Snowed In/ }).click();
  await expect(page.getByText("As you write", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Change it first" }).click();
  const choice = page.getByRole("dialog", { name: "How open it is" });
  const choose = async (level: string) => {
    await page.getByRole("button", { name: /^How open it is/ }).click();
    await choice.getByRole("radio", { name: level, exact: true }).check();
    await choice.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("button", { name: `How open it is: ${level}` })).toBeFocused();
  };
  await choose("NSFW");
  await looksRight(page, "level-scene");
  await button(page, "Begin a story").click();
  await expect(page.getByRole("main").getByText("NSFW", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("radio", { name: "NSFW" })).toBeChecked();
  await button(page, "Add a persona").click();
  const adding = page.getByRole("dialog", { name: "Add a persona" });
  await adding.getByLabel("Name").fill("Sam");
  await adding.getByRole("button", { name: "Add", exact: true }).click();
  await beginStory(page);
  await expect(page).toHaveURL(/#\/story\/[^/]+$/);

  // The story took it over, and has its own from here on.
  await page.goto(`${page.url()}/write`);
  await expect(page.getByRole("button", { name: "How open it is: NSFW" })).toBeVisible();
  await choose("Edge");
  await page.goto("/#/");
  const tile = page.getByRole("main").getByRole("listitem").filter({ hasText: "Snowed In" }).first();
  await expect(tile.getByText("Edge", { exact: true })).toBeVisible();
  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "Scenes" }).check();
  await expect(page.getByRole("list", { name: "Scenes" }).getByText("NSFW", { exact: true })).toBeVisible();
});

test("where a story is for adults, it says whose age is missing and takes it there", async ({ page }) => {
  await join(page);
  await page.getByRole("button", { name: /Snowed In/ }).click();
  await button(page, "Add a persona").click();
  const adding = page.getByRole("dialog", { name: "Add a persona" });
  await adding.getByLabel("Name").fill("Sam");
  await adding.getByRole("button", { name: "Add", exact: true }).click();
  await beginStory(page);
  await expect(page).toHaveURL(/#\/story\/[^/]+$/);
  await page.goto(`${page.url()}/write`);

  const open = () => page.getByRole("button", { name: /^How open it is/ }).click();
  const choice = page.getByRole("dialog", { name: "How open it is" });
  const missing = choice.getByRole("group", { name: "Whose age is missing" });
  await open();
  await expect(missing).toHaveCount(0);
  await choice.getByRole("radio", { name: "Edge", exact: true }).check();
  await expect(missing.getByRole("textbox")).toHaveCount(1);
  await looksRight(page, "level-ages");

  // The assistant can be asked for them. It gets the words, and the person sends them.
  await choice.getByRole("button", { name: "Ask Keeper for these ages" }).click();
  await expect(choice).toHaveCount(0);
  const keeper = page.getByRole("dialog", { name: "Keeper" });
  await expect(keeper.getByRole("textbox", { name: "Ask Keeper" })).toHaveValue(/^Fill in the missing ages of .*Sam/);
  await keeper.getByRole("button", { name: "Close" }).click();
  await page.goto(page.url().replace(/\/write$/, ""));
  await page.getByRole("button", { name: "Turns and settings" }).click();
  const settings = page.getByRole("dialog", { name: "Turns and settings" });
  await settings.getByText("How it is told", { exact: true }).click();
  await settings.getByRole("button", { name: "Ask Keeper for these ages" }).click();
  await expect(settings).toHaveCount(0);
  await expect(keeper).toBeVisible();
  await keeper.getByRole("button", { name: "Close" }).click();
  await page.goto(`${page.url()}/write`);
  await open();
  await missing.getByLabel("Age of Sam").fill("17");
  await missing.getByLabel("Age of Sam").press("Enter");
  await expect(choice.getByText("Somebody here is under 18.")).toBeVisible();
  await expect(missing).toHaveCount(0);
  await choice.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "How open it is: as you write" })).toBeVisible();
});
