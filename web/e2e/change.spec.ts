import { type Browser, expect, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

// The server of the story tests.
test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const dialog = (page: Page) => page.getByRole("dialog");
const list = (page: Page, name: string) => page.getByRole("list", { name, exact: true });
const nameField = (page: Page) => page.getByRole("textbox", { name: "Name", exact: true });
const show = (page: Page, part: string) => page.getByRole("radio", { name: part, exact: true }).check();
const back = (page: Page) => page.getByRole("main").getByRole("link", { name: "Yours", exact: true }).click();
async function newCharacter(page: Page) {
  await page.getByRole("main").getByText("Somebody new", { exact: true }).click();
  await button(page, "Write it all myself").click();
}
/** The page says so only when the server has every change. */
const saved = (page: Page) => expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

async function collection(page: Page, filled = false) {
  await join(page, someone(), "e2e-story-data");
  if (filled) await button(page, "Fill the collection").click();
  else await page.goto("/#/collection");
  await expect(page.getByRole("heading", { name: "Yours", exact: true })).toBeVisible();
}

test("a new character is written without a story, with a lorebook and tags", async ({ page }) => {
  await collection(page);
  await show(page, "Lore");
  await button(page, "New lorebook").click();
  await page.getByRole("textbox", { name: "Name of the lorebook" }).fill("Harbour");
  await button(page, "New place").click();
  // Its name is selected, so typing takes the place of it.
  await page.keyboard.type("The pier");
  await expect(nameField(page)).toHaveValue("The pier");
  await expect(page.getByText("Comes in", { exact: true })).toBeVisible();
  await saved(page);
  await back(page);

  await show(page, "Characters");
  await newCharacter(page);
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type("Wren");
  await expect(page.getByRole("heading", { level: 1, name: "Wren" })).toBeVisible();
  // Nothing that only a story can decide.
  for (const part of ["Where they are", "Group", "AI model", "In this story"]) {
    await expect(page.getByText(part, { exact: true })).toHaveCount(0);
  }
  await page.getByRole("textbox", { name: "Tags" }).fill("lamps");
  await page.keyboard.press("Enter");
  await button(page, "Give them a lorebook").click();
  await dialog(page).getByText("Harbour").click();
  await dialog(page).getByRole("button", { name: /^Add/ }).click();
  await expect(page.getByRole("link", { name: "Harbour" })).toBeVisible();
  await saved(page);
  await page.reload();
  await page.goto("/#/collection");
  await list(page, "Characters").getByRole("button", { name: "Wren" }).click();
  await expect(dialog(page)).toContainText("lamps");
  await dialog(page).getByRole("link", { name: "Change" }).click();
  await page.getByRole("link", { name: "Harbour" }).click();
  await expect(list(page, "In this lorebook").getByRole("button", { name: "The pier" })).toBeVisible();
});

test("going back without writing leaves nobody empty behind", async ({ page }) => {
  await collection(page);
  await newCharacter(page);
  await expect(nameField(page)).toHaveValue("New person");
  await expect(nameField(page)).toBeFocused();
  await back(page);
  await expect(page.getByRole("heading", { name: "Yours", exact: true })).toBeVisible();
  await expect(page.getByText("New person")).toHaveCount(0);
});

test("a character that a story uses says so, and the change shows there", async ({ page }) => {
  await collection(page, true);
  await page.getByRole("searchbox").fill("marta");
  await list(page, "Characters").getByRole("button", { name: "Marta Quill" }).click();
  await dialog(page).getByRole("link", { name: "Change" }).click();
  await expect(page.getByText("One story uses this. Changes show there too.")).toBeVisible();
  await nameField(page).fill("Marta the Elder");
  await saved(page);
  await back(page);
  await page.getByRole("searchbox").fill("marta");
  await expect(list(page, "Characters").getByRole("button", { name: "Marta the Elder" })).toBeVisible();
});

test("whom you play is made, changed and deleted", async ({ page }) => {
  await collection(page, true);
  await show(page, "You play");
  await list(page, "You play").getByRole("button", { name: "Robin" }).click();
  await expect(button(page, "Save as a file")).toHaveCount(0);
  await button(page, "Delete").click();
  await expect(dialog(page)).toContainText("One story uses it, and keeps a copy of its own.");
  await button(page, "Delete for good").click();
  await expect(page.getByText("Nobody yet.")).toBeVisible();

  await button(page, "Somebody new").click();
  await nameField(page).fill("Sam");
  await expect(page.getByText("How much they say", { exact: true })).toHaveCount(0);
  await saved(page);
  await back(page);
  await show(page, "You play");
  await expect(list(page, "You play").getByRole("button", { name: "Sam" })).toBeVisible();
});

test("an entry of lore is opened from the collection and deleted", async ({ page }) => {
  await collection(page, true);
  await show(page, "Lore");
  await page.getByRole("searchbox").fill("room 1000");
  await list(page, "Lore").getByRole("button", { name: "Room 1000" }).click();
  await dialog(page).getByRole("link", { name: "Change" }).click();
  // Among a thousand, and open.
  await expect(nameField(page)).toHaveValue("Room 1000");
  expect(await list(page, "In this lorebook").getByRole("listitem").count()).toBeLessThan(80);
  // The page is that of the entry, and still says what is wrong with the lorebook.
  const book = page.getByRole("textbox", { name: "Name of the lorebook" });
  const name = await book.inputValue();
  await book.fill("");
  await expect(page.getByText("Changes to the lorebook itself are not saved")).toBeVisible();
  await book.fill(name);
  await expect(page.getByText("Changes to the lorebook itself are not saved")).toHaveCount(0);
  await button(page, "Delete this entry").click();
  await button(page, "Delete for good").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Name of the lorebook" })).toBeVisible();
  await page.getByRole("searchbox").fill("room 1000");
  await expect(page.getByText(/^0 of 10\d\d found$/)).toBeVisible();
});

test("a scene is looked at and deleted, and its people stay", async ({ page }) => {
  await collection(page, true);
  await show(page, "Scenes");
  const scenes = list(page, "Scenes").getByRole("button");
  await expect(scenes).toHaveCount(1);
  await scenes.first().click();
  await expect(dialog(page).getByRole("list", { name: "Who is in it" })).toContainText("Marta Quill");
  await button(page, "Delete").click();
  await button(page, "Delete for good").click();
  await expect(scenes).toHaveCount(0);
  await show(page, "Characters");
  await page.getByRole("searchbox").fill("marta");
  await expect(list(page, "Characters").getByRole("button", { name: "Marta Quill" })).toBeVisible();
});

async function lookAt(browser: Browser, size: keyof typeof sizes, colorScheme: "light" | "dark") {
  const context = await browser.newContext({
    viewport: sizes[size],
    colorScheme,
    reducedMotion: "reduce",
    deviceScaleFactor: process.env.PICTURES ? 2 : 1,
  });
  const page = await context.newPage();
  const look = async (name: string) => {
    await expectAccessible(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    if (process.env.PICTURES) {
      await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
    }
  };
  await collection(page, true);
  await show(page, "Scenes");
  await list(page, "Scenes").getByRole("button").first().click();
  await look("one-scene");
  await button(page, "Done").click();
  await show(page, "You play");
  await look("you-play");
  await show(page, "Characters");
  await page.getByRole("searchbox").fill("marta");
  await list(page, "Characters").getByRole("button", { name: "Marta Quill" }).click();
  await dialog(page).getByRole("link", { name: "Change" }).click();
  await expect(nameField(page)).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Yours", exact: true })).toBeInViewport();
  await look("change-character");
  await back(page);
  await show(page, "Lore");
  await page.getByRole("combobox", { name: "Lorebook" }).selectOption({ index: 1 });
  await button(page, "Open the lorebook").click();
  await dialog(page).getByRole("link", { name: "Change" }).click();
  await expect(page.getByRole("textbox", { name: "Name of the lorebook" })).toBeVisible();
  await expect(list(page, "In this lorebook").getByRole("listitem").last()).toContainText(/Room \d\d\b/);
  await look("change-lorebook");
  await context.close();
}

for (const size of ["computer", "phone"] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`changing things outside a story is easy to use: ${size}, ${colorScheme}`, ({ browser }) =>
      lookAt(browser, size, colorScheme));
  }
}

test("what somebody wears when a story begins, and their outfits, are kept", async ({ page }) => {
  await collection(page, true);
  await page.getByRole("searchbox").fill("marta");
  await list(page, "Characters").getByRole("button", { name: "Marta Quill" }).click();
  await dialog(page).getByRole("link", { name: "Change" }).click();
  const starts = page.getByRole("article", { name: /begins a story$/ });
  const name = starts.getByRole("textbox", { name: "What it is" });

  await button(page, "Add a piece").click();
  // Not there yet, so nothing is wrong with it either.
  await expect(page.getByText("Not all of this is saved")).toHaveCount(0);
  await name.fill("Green dress");
  await name.press("Tab");
  await saved(page);
  // The usual lines wait there to be filled in, and one that is typed anew takes its place.
  await expect(starts.getByText("Nothing yet")).toHaveCount(4);
  await starts.getByRole("button", { name: /^Feeling/ }).click();
  await starts.getByRole("combobox", { name: "Feeling" }).fill("Homesick");
  await starts.getByRole("combobox", { name: "Feeling" }).press("Tab");
  await starts.getByRole("textbox", { name: "Add a line" }).fill("carries");
  await starts.getByRole("textbox", { name: "Add a line" }).press("Enter");
  await starts.getByRole("textbox", { name: "carries" }).fill("A lamp");
  await starts.getByRole("textbox", { name: "carries" }).press("Tab");
  await expect(starts.getByText("Nothing yet")).toHaveCount(2);
  await starts.getByRole("button", { name: "Outfits" }).click();
  await starts.getByRole("textbox", { name: /^Save what/ }).fill("Working day");
  await starts.getByRole("button", { name: "Save", exact: true }).click();
  await saved(page);
  await expectAccessible(page);

  await page.reload();
  await expect(starts).toContainText("Green dress");
  await expect(starts).toContainText("Homesick");
  await expect(starts).toContainText("A lamp");
  await expect(starts.getByText("Nothing yet")).toHaveCount(2);
  await expect(page.getByText("Working day")).toBeVisible();
  await expect(page.getByText("Green dress").first()).toBeVisible();

  // Twice the same piece cannot be stored, and the page says so.
  await button(page, "Add a piece").last().click();
  await name.fill("green dress");
  await name.press("Tab");
  await expect(page.getByText("is there twice")).toBeVisible();
  await starts.getByRole("button", { name: "Remove green dress" }).click();
  await expect(page.getByText("is there twice")).toHaveCount(0);
});

test("traits are picked by typing, changed, and offered to the next character", async ({ page }) => {
  await collection(page);
  await newCharacter(page);
  await nameField(page).fill("Wren");
  const one = page.getByRole("group", { name: "Personality", exact: true });
  const typed = one.getByRole("combobox", { name: /^Add a/ });
  const suggested = one.getByRole("option");
  await typed.click();
  expect(await suggested.count()).toBeGreaterThan(60);
  await typed.fill("joking");
  await expect(suggested.first()).toContainText("Dry humour");
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/traits-typing.png` });
  await typed.press("Enter");
  const picked = one.getByRole("list", { name: "Traits in Personality" }).getByRole("listitem");
  await expect(picked).toHaveCount(1);
  await one.getByRole("textbox", { name: "What Dry humour means" }).fill("Jokes only when it is serious.");

  // What is not on the list becomes one of their own, and asks what it means.
  await typed.fill("hums");
  await one.getByRole("option", { name: /Use “hums” as your own/ }).click();
  const hums = one.getByRole("textbox", { name: "What Hums means" });
  await expect(hums).toBeFocused();
  await hums.fill("Hums while thinking.");
  await expect(one.getByText(/tokens to every reply/)).toHaveCount(0);
  await typed.fill("blunt");
  await typed.press("Enter");
  await expect(one.getByText(/^3 traits\. .* tokens to every reply\.$/)).toBeVisible();
  await expectAccessible(page);
  if (process.env.PICTURES) {
    for (const [size, width, height] of [["phone", 411, 801], ["computer", 1280, 900]] as const) {
      await page.setViewportSize({ width, height });
      await typed.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/traits-${size}.png` });
    }
  }
  await one.getByRole("button", { name: "Take off Blunt" }).click();
  await expect(picked).toHaveCount(2);
  await saved(page);
  await page.reload();
  await expect(one.getByRole("textbox", { name: "What Dry humour means" })).toHaveValue("Jokes only when it is serious.");

  await page.goto("/#/collection");
  await newCharacter(page);
  await nameField(page).fill("Teodor");
  await typed.fill("hum");
  await expect(suggested.first()).toContainText(/Hums.*Yours.*Hums while thinking\./s);
});

test("a personality shows as a hint until the user says otherwise", async ({ page }) => {
  await collection(page);
  await newCharacter(page);
  await nameField(page).fill("Wren");
  const one = page.getByRole("group", { name: "Personality", exact: true });
  await expect(one.getByRole("textbox", { name: "Personality, text" })).toHaveAttribute("placeholder", /who gets the softer one/);
  await one.getByRole("textbox", { name: "Personality, text" }).fill("Calm, and short with whoever is late.");
  const line = one.getByRole("button", { name: /^Personality shows/ });
  await expect(line).toHaveText(/Shows: a hint/);
  await line.click();
  await expectAccessible(page);
  await one.getByRole("radio", { name: "Strong" }).check();
  await expect(line).toHaveText(/Shows: strong/);

  // The others keep it folded away, and what no AI reads has none.
  const other = page.getByRole("group", { name: "Profile", exact: true });
  await expect(other.getByText("Shows:")).toHaveCount(0);
  await other.getByRole("button", { name: "More for Profile" }).click();
  await expect(other.getByRole("button", { name: /^Profile shows/ })).toHaveText(/as written/);
  await other.getByLabel("Read by").selectOption("nobody");
  await expect(other.getByText("Shows:")).toHaveCount(0);
  await expect(other.getByRole("button", { name: "More for Profile" })).toHaveCount(0);
  await saved(page);
  await page.reload();
  await expect(line).toHaveText(/Shows: strong/);

  // A place has no personality.
  await page.goto("/#/collection");
  await show(page, "Lore");
  await button(page, "New lorebook").click();
  await button(page, "New place").click();
  await nameField(page).fill("The pier");
  await expect(page.getByText("Read by").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^More for/ })).toHaveCount(0);
  if (process.env.PICTURES) {
    for (const [size, width] of [["pc", 1280], ["phone", 411]] as const) {
      await page.setViewportSize({ width, height: 801 });
      await page.goto("/#/collection");
      await show(page, "Characters");
      await list(page, "Characters").getByRole("button", { name: "Wren" }).click();
      await dialog(page).getByRole("link", { name: "Change" }).click();
      await line.click();
      await one.screenshot({ path: `${process.env.PICTURES}/shows-${size}.png` });
    }
  }
});
