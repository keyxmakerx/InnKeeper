import { type Browser, expect, type Locator, type Page, type Request, test } from "@playwright/test";
import type { LibraryItem } from "../src/protocol/LibraryItem";
import type { LibraryPicture } from "../src/protocol/LibraryPicture";
import { button, join, someone } from "./account/people";
import { cutOff, expectAccessible, sizes } from "./gallery/checks";

// The server of the story tests. Everyone in here shares one library with
// whatever ran before, so every test uses names of its own.
const base = "http://localhost:8094";
test.use({ baseURL: base, contextOptions: { reducedMotion: "reduce" } });

const dialog = (page: Page) => page.getByRole("dialog");
const link = (page: Page, name: string | RegExp) => page.getByRole("link", { name });
const own = () => Math.random().toString(36).slice(2, 8).replace(/\d/g, "x");
const h1 = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });

type Options = NonNullable<Parameters<Browser["newContext"]>[0]>;

async function person(browser: Browser, options: Options = {}) {
  const context = await browser.newContext({ baseURL: base, reducedMotion: "reduce", ...options });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  const { email } = await join(page, someone(), "e2e-story-data");
  return { page, email, problems };
}

/** The first example as a story of the person's own. */
async function writeStory(page: Page, how = "Write a story") {
  await page.goto("/#/");
  await button(page, how).click();
  await expect(page).toHaveURL(/\/write$/);
}

async function pick(page: Page, part: string, name: string) {
  await page.goto("/#/library/publish");
  await page.getByRole("radio", { name: part }).check();
  await page.getByRole("list", { name: "What you have" }).getByRole("button", { name }).click();
}

async function penName(page: Page, name: string) {
  await page.getByRole("textbox", { name: "Pen name" }).fill(name);
  await button(page, "Make this name").click();
  await expect(page.getByRole("combobox", { name: "Published by" })).toContainText(name);
}

async function describe(page: Page, name: string, level = "SFW") {
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await page.getByRole("radio", { name: level }).first().check();
}

/** Until the page shows what would be sent, and has looked through it. */
async function lookedAt(page: Page) {
  // The second step, once everything before it is there.
  const on = button(page, "Look it over");
  await expect(on.or(h1(page, "Look it over"))).toBeVisible();
  if (await on.count()) await on.click();
  await expect(h1(page, "Look it over")).toBeVisible();
  // A change is taken up a moment later.
  await page.waitForTimeout(500);
  await expect(page.getByText("Looking for your private things in it…")).toHaveCount(0);
  await expect(page.getByText("could not be searched")).toHaveCount(0);
}

async function publish(page: Page, what = "Publish") {
  await lookedAt(page);
  const all = page.getByRole("button", { name: /^Leave (it|all)/ });
  while (await all.count()) await all.last().click();
  await page.getByRole("checkbox", { name: "I have looked through it" }).check();
  await button(page, what).click();
  await expect(h1(page, "It is on the shelf")).toBeFocused();
}

/** The browser's storage takes nothing more from now on, or after some more changes. */
const full = (page: Page, on: boolean, after = 0) =>
  page.evaluate(
    ([on, after]) => {
      const store = IDBObjectStore.prototype as IDBObjectStore & { was?: IDBObjectStore["put"] };
      const put = (store.was ??= store.put);
      const changes = new Set<IDBTransaction>();
      store.put = function (...given) {
        if (on && this.name === "pending") {
          changes.add(this.transaction);
          if (changes.size > after) throw new DOMException("full", "QuotaExceededError");
        }
        return put.apply(this, given);
      };
    },
    [on, after] as const,
  );

/** From the page that says it worked to the item. */
const seeIt = (page: Page) => page.getByRole("link", { name: "See it in the library" }).click();

const search = async (page: Page, part: string, words: string) => {
  await page.goto("/#/library");
  await page.getByRole("combobox", { name: "Kind" }).selectOption(part);
  await page.getByRole("searchbox").fill(words);
};

test("a character is published, copied, updated and withdrawn", async ({ browser }) => {
  const ada = await person(browser);
  const sam = await person(browser);
  const name = `Marta ${own()}`;
  const maker = `Ada ${own()}`;

  await writeStory(ada.page);
  await pick(ada.page, "Characters", "Marta Quill");
  await penName(ada.page, maker);
  // Nothing is chosen for her.
  for (const level of ["SFW", "NSFW", "Edge"]) {
    await expect(ada.page.getByRole("radio", { name: level }).first()).not.toBeChecked();
  }
  await expect(button(ada.page, "Look it over")).toBeDisabled();
  await expect(button(ada.page, "Publish")).toHaveCount(0);
  await describe(ada.page, name);
  await ada.page.getByLabel("In a few words").fill("Keeps a chair free for {{user}}.");
  const sent: Request[] = [];
  ada.page.on("request", (request) => {
    if (request.url().includes("/api/library/publish")) sent.push(request);
  });
  await lookedAt(ada.page);
  expect(sent).toHaveLength(0);
  await publish(ada.page);
  // What went out holds neither her account nor whom she plays.
  expect(sent).toHaveLength(1);
  expect(sent[0]!.postData()).not.toContain(ada.email);
  expect(sent[0]!.postData()).not.toContain("wet boots");

  // Sam finds it. The words he searches for go nowhere.
  const asked: string[] = [];
  sam.page.on("request", (request) => asked.push(`${request.url()} ${request.postData() ?? ""}`));
  await search(sam.page, "People", name);
  const about = sam.page.getByText("Keeps a chair free for [your name].");
  await expect(about).toBeVisible();
  await link(sam.page, name).click();
  await expect(h1(sam.page, name)).toBeVisible();
  await expect(about).toBeVisible();
  await expect(sam.page.getByText("{{user}}")).toHaveCount(0);
  if (process.env.PICTURES) await sam.page.screenshot({ path: `${process.env.PICTURES}/filled-in.png`, fullPage: true });
  await expect(link(sam.page, maker)).toBeVisible();
  expect(asked.filter((one) => one.toLowerCase().includes(name.split(" ")[1]!))).toEqual([]);
  await button(sam.page, "Keep for later").click();
  await expect(sam.page.getByText("It is in your collection")).toBeVisible();
  await link(sam.page, "Open your collection").click();
  await expect(
    sam.page.getByRole("list", { name: "Characters" }).getByRole("button", { name }),
  ).toBeVisible();

  // Ada changes the line, and sees only that as a change.
  await ada.page.goto("/#/library/yours");
  await link(ada.page, "Update").click();
  await ada.page.getByLabel("In a few words").fill("Keeps the lamps lit.");
  await lookedAt(ada.page);
  await ada.page.getByLabel("What is new").fill("A shorter line about her.");
  await expect(ada.page.getByRole("region", { name: "What changes" }).getByRole("listitem")).toHaveCount(1);
  await publish(ada.page, "Publish the new version");

  await sam.page.goto("/#/library");
  await expect(sam.page.getByText("which you copied, has a newer version.")).toBeVisible();
  await sam.page.getByRole("listitem").filter({ hasText: "newer version" }).getByRole("link").first().click();
  await button(sam.page, "See what is new").click();
  await expect(dialog(sam.page)).toContainText("A shorter line about her.");
  await expect(dialog(sam.page).locator("ins").first()).toContainText("lamps lit");
  await button(sam.page, "Take the new version").click();
  await expect(sam.page.getByText("The new version stands beside your older copy")).toBeVisible();
  await link(sam.page, "Open your collection").click();
  await expect(
    sam.page.getByRole("list", { name: "Characters" }).getByRole("button", { name }),
  ).toHaveCount(2);
  await sam.page.goto("/#/library");
  await expect(sam.page.getByText("has a newer version.")).toHaveCount(0);

  // Sam reports it, and Ada withdraws it.
  await search(sam.page, "People", name);
  await link(sam.page, name).click();
  await sam.page.getByRole("button", { name: /^Something wrong with it/ }).click();
  await dialog(sam.page).getByRole("radio", { name: "Marked wrongly" }).check();
  await button(sam.page, "Send the report").click();
  await expect(dialog(sam.page)).toHaveCount(0);
  await ada.page.goto("/#/library/yours");
  await button(ada.page, "Withdraw").click();
  await expect(dialog(ada.page)).toContainText("Copies that people took stay theirs.");
  await dialog(ada.page).getByRole("button", { name: "Withdraw" }).click();
  await expect(ada.page.getByText("Nothing yet. What you publish stands here.")).toBeVisible();
  // He still looks for her name. If nobody else published anything, there is nothing to look through.
  await sam.page.goto("/#/library");
  await expect(
    sam.page.getByText(/^(Nothing matches\.|Nobody here has published anything yet\.|Nothing from others to show\.)/),
  ).toBeVisible();
  await expect(link(sam.page, name)).toHaveCount(0);
  expect([...ada.problems, ...sam.problems]).toEqual([]);
});

test("an empty library says so, and each page asks once for what is new", async ({ browser }) => {
  // The server of the email tests, where nothing is ever published.
  const context = await browser.newContext({ baseURL: "http://localhost:8097" });
  const page = await context.newPage();
  await join(page, someone(), "e2e-email-data");
  let asked = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/library/catalogue") asked += 1;
  });
  const opens = async (where: string, shows: Locator) => {
    asked = 0;
    await page.goto(where);
    await expect(shows).toBeVisible();
    // Long enough for hundreds more, if a page asks again after each answer.
    await page.waitForTimeout(1000);
    expect(asked, where).toBe(1);
  };
  const empty = page.getByText("Nobody here has published anything yet.");
  await opens("/#/library", empty);
  await opens("/#/library/yours", h1(page, "What you published"));
  await opens("/#/library/publish", h1(page, "Publish something"));
  // No page is blank: each has something to play, or says what belongs there and how to make it.
  const fits = async (name: string) => {
    for (const look of ["velvet", "block", "ink"]) {
      for (const [size, box] of Object.entries(sizes)) {
        await page.setViewportSize(box);
        await page.evaluate((look) => (document.documentElement.dataset.look = look), look);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(150);
        expect(await cutOff(page), `${name}, ${look}, ${size}`).toEqual([]);
        const beside = await page.locator("main").evaluate((main) => main.scrollWidth - main.clientWidth);
        expect(beside, `${name}, ${look}, ${size}`).toBeLessThanOrEqual(0);
        await expectAccessible(page);
        if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/empty-${name}-${look}-${size}.png` });
      }
    }
  };
  await expect(page.getByText("No characters yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Somebody new" })).toBeVisible();
  await fits("publish");
  await opens("/#/library", empty);
  await expect(page.getByRole("searchbox")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Publish something" })).toHaveCount(1);
  await fits("find");
  // The ready stories are played from here, too.
  const ready = page.getByRole("region", { name: "From InnKeeper, ready to play" });
  await ready.getByRole("button", { name: /Snowed In at the Lantern/ }).click();
  await expect(page).toHaveURL(/#\/begin\//);
  await context.close();
});

test("an item that changed after the list came is fetched once", async ({ browser }) => {
  const { page } = await person(browser);
  const name = `Marta ${own()}`;
  await writeStory(page);
  await pick(page, "Characters", "Marta Quill");
  await penName(page, `Ada ${own()}`);
  await describe(page, name);
  await publish(page);
  await search(page, "People", name);
  let asked = 0;
  await page.route("**/api/library/item", async (route) => {
    asked += 1;
    const answer = await route.fetch();
    const item = (await answer.json()) as LibraryItem;
    item.entry.revision += 1;
    await route.fulfill({ response: answer, json: item });
  });
  await link(page, name).click();
  await expect(button(page, "Keep for later")).toBeVisible();
  await page.waitForTimeout(1000);
  expect(asked).toBe(1);
});

test("what is published once stays published once, also if the browser cannot save", async ({ browser }) => {
  const ada = await person(browser);
  const sam = await person(browser);
  const { page } = ada;
  await writeStory(page);
  await pick(page, "Characters", "Marta Quill");
  await penName(page, `Ada ${own()}`);
  const name = `Marta ${own()}`;
  await describe(page, name);

  let sent = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/library/publish")) sent += 1;
  });
  await full(page, true);
  await publish(page);
  await expect(page.getByText("could not note what it was made from")).toBeVisible();
  await expect(button(page, "Publish")).toHaveCount(0);
  await full(page, false);
  await button(page, "Try again").click();
  await expect(page.getByText("could not note what it was made from")).toHaveCount(0);
  expect(sent).toBe(1);

  // The note was saved, so an update starts from what is there.
  await link(page, "What you published").last().click();
  await link(page, "Update").click();
  await lookedAt(page);
  await expect(page.getByText("Nothing in the texts, the settings or the pictures.")).toBeVisible();

  // A copy that is there is not copied again only because the note failed.
  await search(sam.page, "People", name);
  await link(sam.page, name).click();
  await expect(button(sam.page, "Keep for later")).toBeEnabled();
  await full(sam.page, true, 1);
  await button(sam.page, "Keep for later").click();
  await expect(sam.page.getByText("could not note where it came from")).toBeVisible();
  await expect(button(sam.page, "Keep for later")).toHaveCount(0);

  await page.goto("/#/library/yours");
  await full(page, true);
  await button(page, "Withdraw").click();
  await dialog(page).getByRole("button", { name: "Withdraw" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText("Nothing yet. What you publish stands here.")).toBeVisible();
  expect([...ada.problems, ...sam.problems]).toEqual([]);
});

test("a story becomes a scene, with its lorebook only if ticked", async ({ browser }) => {
  const { page, problems } = await person(browser);
  await writeStory(page);
  await pick(page, "Stories", "Snowed In at the Lantern");
  await penName(page, `Ines ${own()}`);
  const name = `Lantern ${own()}`;
  await describe(page, name);
  // It has no picture, so one that comes with the app can stand on its card.
  await page.getByRole("radio", { name: "The inn in the snow" }).check();
  await lookedAt(page);
  const lore = page.getByRole("switch", { name: /Greywether Pass/ });
  await expect(lore).not.toBeChecked();
  const all = page.getByRole("region", { name: "Everything that goes along" });
  await expect(all.getByRole("button", { name: /3 characters/ })).toBeVisible();
  await expect(all.getByRole("button", { name: /Greywether Pass/ })).toHaveCount(0);
  await lore.check();
  await expect(all.getByRole("button", { name: /Greywether Pass/ })).toBeVisible();
  await publish(page);

  // Someone who wants to play it is not told how it ends.
  const reader = await person(browser);
  await search(reader.page, "Scenes", name);
  await link(reader.page, name).click();
  await expect(reader.page.getByRole("heading", { name: "Who you meet" })).toBeVisible();
  await expect(reader.page.locator("article header img")).toBeVisible();
  await reader.page.getByRole("button", { name: /Osric Vane/ }).click();
  const texts = dialog(reader.page).getByRole("heading", { level: 3 });
  await expect(texts.first()).toBeVisible();
  const before = await texts.count();
  await expect(dialog(reader.page).getByRole("heading", { name: "The truth" })).toHaveCount(0);
  await button(reader.page, "Done").click();
  await button(reader.page, "Show anyway").click();
  await reader.page.getByRole("button", { name: /Osric Vane/ }).click();
  await expect(dialog(reader.page).getByRole("heading", { name: "The truth" })).toBeVisible();
  expect(await texts.count()).toBeGreaterThan(before);
  await button(reader.page, "Done").click();
  await button(reader.page, "Keep for later").click();
  await expect(reader.page.getByText("It is in your collection")).toBeVisible();

  // An update finds the same picture again, and sends no second one.
  await page.goto("/#/library/yours");
  await link(page, "Update").click();
  await expect(page.getByRole("radio", { name: "The inn in the snow" })).toBeChecked();
  await lookedAt(page);
  await expect(page.getByText("Nothing in the texts, the settings or the pictures.")).toBeVisible();
  expect([...problems, ...reader.problems]).toEqual([]);
});

test("nobody runs into NSFW or Edge without turning it on", async ({ browser }) => {
  const { page } = await person(browser);
  // The item and its pictures. The wall may fetch what other tests published.
  const hers: string[] = [];
  page.on("response", async (response) => {
    if (/library\/pictures$/.test(response.url())) hers.push(((await response.json()) as LibraryPicture).id);
  });
  await writeStory(page);
  await pick(page, "Characters", "Marta Quill");
  await penName(page, `Tolly ${own()}`);
  const name = `Dread ${own()}`;
  const theme = `dread ${own()}`;
  await describe(page, name, "Edge");
  await expect(button(page, "Look it over")).toBeDisabled();
  await page.getByLabel(/^Themes/).fill(theme.toUpperCase());
  await page.keyboard.press("Enter");
  await page.getByRole("checkbox", { name: /^Everyone in it is an adult/ }).check();
  await lookedAt(page);
  await expect(button(page, "Publish")).toBeDisabled();
  await publish(page);
  await seeIt(page);
  await expect(page.getByText("You chose not to see things like this")).toBeVisible();
  await expect(page.locator(".gate").getByText("Edge", { exact: true })).toBeVisible();
  const address = page.url();
  hers.push(address.split("/").at(-1)!);

  const reader = await person(browser);
  const fetched: string[] = [];
  reader.page.on("request", (request) => {
    if (!/library\/(item|picture)$/.test(request.url())) return;
    if (hers.some((id) => request.postData()?.includes(id))) fetched.push(request.url());
  });
  await search(reader.page, "People", name);
  await expect(reader.page.getByText(/hidden by what you chose/)).toBeVisible();
  await expect(link(reader.page, name)).toHaveCount(0);
  await reader.page.goto(address);
  await expect(h1(reader.page, name)).toBeVisible();
  await expect(reader.page.getByText(theme)).toBeVisible();
  await expect(reader.page.getByText("You chose not to see things like this")).toBeVisible();
  expect(fetched).toEqual([]);
  await button(reader.page, "Open it this once").click();
  await expect(button(reader.page, "Keep for later")).toBeEnabled();
  expect(fetched).not.toEqual([]);

  await search(reader.page, "People", name);
  await reader.page.getByRole("button", { name: /^You see/ }).click();
  await dialog(reader.page).getByRole("switch", { name: "Edge" }).check();
  await dialog(reader.page).getByRole("button", { name: /^Show/ }).click();
  await expect(link(reader.page, name)).toBeVisible();
  // Kept, and still there after a new start.
  await reader.page.waitForTimeout(300);
  await reader.page.getByRole("button", { name: /^You see/ }).click();
  await dialog(reader.page).getByLabel("Hide these themes everywhere").fill(theme);
  await reader.page.keyboard.press("Enter");
  await dialog(reader.page).getByRole("button", { name: /^Show/ }).click();
  await expect(link(reader.page, name)).toHaveCount(0);
});

test("what the assistant wrote after reading private things is read over first", async ({ browser }) => {
  const { page, problems } = await person(browser);
  await writeStory(page, "Write a story with the assistant");
  await pick(page, "Stories", "Snowed In at the Lantern");
  await penName(page, `Ines ${own()}`);
  const name = `Lantern ${own()}`;
  await describe(page, name);
  await lookedAt(page);
  await page.getByRole("checkbox", { name: "I have looked through it" }).check();
  const read = page.getByRole("button", { name: "I have read it, nothing private is in it" });
  // Marta and the story itself. The lorebook only counts once it goes along.
  await expect(read).toHaveCount(2);
  await expect(button(page, "Publish")).toBeDisabled();
  await expect(page.getByText("Still to do: Read over what the assistant wrote.")).toBeVisible();
  await page.getByRole("switch", { name: /Greywether Pass/ }).check();
  await expect(read).toHaveCount(3);
  await expectAccessible(page);
  for (const left of [2, 1, 0]) {
    await read.first().click();
    await expect(read).toHaveCount(left);
  }
  await publish(page);
  await seeIt(page);
  await expect(h1(page, name)).toBeVisible();
  expect(problems).toEqual([]);
});

test("the names someone plays under are pointed out before anything is sent", async ({ browser }) => {
  const { page, email } = await person(browser);
  await writeStory(page);
  await pick(page, "Characters", "Marta Quill");
  await penName(page, `Yun ${own()}`);
  await describe(page, "Marta");
  await page.getByLabel("In a few words").fill(`Old friend of Robin. Ask ${email}.`);
  // Nothing of this is kept before it is published, so a link away asks first.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home" }).click();
  await expect(page.getByRole("dialog", { name: "Leave this page?" })).toBeVisible();
  await button(page, "Stay here").click();
  await expect(page.getByLabel("In a few words")).toHaveValue(`Old friend of Robin. Ask ${email}.`);
  await lookedAt(page);
  const first = page.getByRole("region", { name: "Look at this first" });
  await expect(first).toContainText("A name you play under stands");
  await expect(first.locator("mark").filter({ hasText: email })).toBeVisible();
  await page.getByRole("checkbox", { name: "I have looked through it" }).check();
  await expect(button(page, "Publish")).toBeDisabled();
  await button(page, "Name whoever plays instead").click();
  await lookedAt(page);
  await expect(first).not.toContainText("A name you play under stands");
  const all = page.getByRole("region", { name: "Everything that goes along" });
  await expect(all.getByText(`Old friend of {{user}}. Ask ${email}.`)).toBeVisible();
  // What was looked through before has changed since.
  await expect(page.getByRole("checkbox", { name: "I have looked through it" })).not.toBeChecked();
  // Going back asks for another look, also when the text stays the same.
  await page.getByRole("checkbox", { name: "I have looked through it" }).check();
  await button(page, "Change how it is described").click();
  await lookedAt(page);
  await expect(page.getByRole("checkbox", { name: "I have looked through it" })).not.toBeChecked();
});

async function lookAt(browser: Browser, size: keyof typeof sizes, colorScheme: "light" | "dark") {
  const { page } = await person(browser, {
    viewport: sizes[size],
    colorScheme,
    deviceScaleFactor: process.env.PICTURES ? 2 : 1,
  });
  const look = async (name: string) => {
    await expectAccessible(page);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(wide, name).toBeLessThanOrEqual(0);
    if (process.env.PICTURES) {
      await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
    }
  };
  await writeStory(page);
  await page.goto("/#/library/publish");
  await expect(page.getByRole("list", { name: "What you have" })).toBeVisible();
  await look("publish-pick");
  await pick(page, "Stories", "Snowed In at the Lantern");
  await penName(page, `Noor ${own()}`);
  const name = `The Lantern ${own()}`;
  await describe(page, name, "NSFW");
  await look("publish-describe");
  await page.getByRole("radio", { name: "SFW" }).first().check();
  await lookedAt(page);
  await page.getByRole("region", { name: "Look at this first" }).scrollIntoViewIfNeeded();
  await look("publish-look");
  await publish(page);
  await look("published");
  await seeIt(page);
  await expect(page.getByRole("heading", { name: "Who you meet" })).toBeVisible();
  await look("item");
  await page.goto("/#/library/yours");
  await expect(link(page, "Update")).toBeVisible();
  await look("yours");
  await search(page, "Scenes", "");
  await expect(link(page, name)).toBeVisible();
  await look("browse");
  await page.getByRole("button", { name: /^You see/ }).click();
  await look("choices");
  await dialog(page).getByRole("button", { name: /^Show/ }).click();
  await link(page, name).click();
  await link(page, /^Noor/).click();
  await expect(h1(page, /^Noor/)).toBeVisible();
  await look("creator");
}

for (const size of ["computer", "phone"] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`the library is easy to use: ${size}, ${colorScheme}`, ({ browser }) =>
      lookAt(browser, size, colorScheme));
  }
}
