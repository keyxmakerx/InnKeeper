import { expect, type Page, test } from "@playwright/test";
import type { SavedMessage } from "../src/protocol/SavedMessage";
import type { Data, Item } from "../src/app/data";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8095", contextOptions: { reducedMotion: "reduce" } });

const field = (page: Page) => page.getByRole("searchbox", { name: "Search in all stories" });
const newest = (page: Page) => page.getByRole("article").last();

/** Begins the inn story as Sam, and gives it a past with two branches. */
async function play(page: Page) {
  await join(page, someone(), "e2e-chat-data");
  // Nothing to search yet, so nothing to type into.
  await expect(field(page)).toHaveCount(0);
  await page.getByRole("button", { name: /Snowed In at the Lantern/ }).click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Sam");
  await button(page, "Add").click();
  await button(page, "Begin the story").click();
  // Its first words can be read before the story is saved, the message box cannot.
  await expect(page.getByRole("textbox", { name: /^Your message/ })).toBeVisible();
  await expect(page.getByText("The wind slams the door")).toBeVisible();
  await page.evaluate(async () => {
    const { data } = window as unknown as { data: Data };
    const [chat] = (await data.list<{ newest: string }>("chat")) as (Item<{ newest: string }> & { state: "open" })[];
    const [first] = (await data.list<SavedMessage>("message", chat!.id)) as (Item<SavedMessage> & { state: "open" })[];
    const made: SavedMessage[] = [];
    const add = (text: string, after: string, more: Partial<SavedMessage> = {}) => {
      const id = crypto.randomUUID();
      const written = Date.now() + made.length;
      made.push({ ...first!.content, id, after, written, text, stamp: null, opening: null, ...more });
      return id;
    };
    const other = add("The old violin lies under the bed.", first!.id);
    add("Its strings are cut: a violin nobody plays.", other);
    let last = first!.id;
    for (let n = 1; n <= 60; n++) last = add(`Quiet hour ${n}.`, last, n === 5 ? { hidden: true, text: "A secret drawer." } : {});
    last = add("Marta hums a tune about the *brass* key.", last);
    await data.saveAll([
      ...made.map((content) => ({ id: content.id, collection: "message" as const, parent: chat!.id, content })),
      { id: chat!.id, collection: "chat" as const, content: { ...chat!.content, newest: last } },
    ]);
  });
  await expect(newest(page)).toContainText("Marta hums");
}

async function openSearch(page: Page) {
  await button(page, "Turns and settings").click();
  await button(page, "Search this story").click();
  return page.getByRole("dialog", { name: "Search this story" });
}

test("a story is searched, and a hit leads to its message", async ({ page }) => {
  const sent: string[] = [];
  const said: string[] = [];
  page.on("request", (request) => sent.push(request.url(), request.postData() ?? ""));
  page.on("console", (message) => said.push(message.text()));
  await play(page);

  let dialog = await openSearch(page);
  await dialog.getByRole("searchbox").fill("BRASS key");
  await expect(dialog.getByText("Found once.")).toBeVisible();
  await expect(dialog.locator("mark")).toHaveText(["brass", "key"]);
  await dialog.getByRole("searchbox").fill("quiet hour 30");
  await dialog.getByRole("button", { name: /Quiet hour 30/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Quiet hour 30.")).toBeInViewport();

  // What no AI is sent is found too.
  dialog = await openSearch(page);
  await expect(dialog.getByRole("searchbox")).toHaveValue("");
  await dialog.getByRole("searchbox").fill("secret drawer");
  await dialog.getByRole("button", { name: /Hidden from the AI/ }).click();
  await expect(page.getByText("A secret drawer.")).toBeInViewport();
  // It is far above the newest, and the keyboard goes on from there.
  await expect(page.locator("li:focus")).toContainText("A secret drawer.");
  const lit = page.getByRole("region", { name: "The story" }).locator("li.lit");
  await expect(lit).toContainText("A secret drawer.");
  await expect(lit).toHaveCount(0);

  // Another branch comes on screen, says so, and can be left again.
  dialog = await openSearch(page);
  await dialog.getByRole("searchbox").fill("strings violin");
  await dialog.getByRole("button", { name: /Another branch/ }).click();
  await expect(page.getByText("This is on another branch.")).toBeVisible();
  await expect(page.getByText("Its strings are cut")).toBeInViewport();
  await button(page, "Undo").click();
  await expect(page.getByText("Marta hums")).toBeVisible();

  const all = [...sent, ...said, await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))];
  // Not in what is encrypted, where chance can spell a short word.
  const readable = all.join("\n").replace(/[\w+/-]{100,}/g, "");
  expect(readable).not.toMatch(/violin|brass|drawer|quiet( |%20)hour/i);
});

test("all stories are searched from the start page", async ({ page }) => {
  await play(page);
  await page.goto("/#/");
  await field(page).fill("lantern");
  await expect(page.getByRole("status").filter({ hasText: "Found in one story." })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "What was found" }).getByRole("heading", { name: /Snowed In/ }),
  ).toBeVisible();

  await expect(page.getByRole("heading", { name: "Ready to play" })).toHaveCount(0);
  await field(page).fill("quiet hour");
  await button(page, "Show all 59 in this story").click();
  await expect(page.getByRole("button", { name: /Quiet hour/ })).toHaveCount(59);
  await button(page, "Clear the search").click();
  await expect(page.getByRole("link", { name: /Snowed In/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ready to play" })).toBeVisible();

  // The first message of the other branch is another version of one on screen.
  await field(page).fill('"old violin"');
  await page.getByRole("button", { name: /Another version/ }).click();
  await expect(page.getByText("This is another version.")).toBeVisible();
  await expect(page.getByText("The old violin lies under the bed.")).toBeInViewport();
  expect(page.url()).toMatch(/#\/story\/[\da-f-]{36}$/);
  // Its Undo goes with the story.
  await page.goto("/#/");
  await expect(field(page)).toBeVisible();
  await expect(page.getByText("This is another version.")).toHaveCount(0);
});

for (const [name, size] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`what was found can be read, ${name}, ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ colorScheme });
      await play(page);
      const dialog = await openSearch(page);
      await dialog.getByRole("searchbox").fill("violin");
      await expect(dialog.getByText("Found 2 times")).toBeVisible();
      await expectAccessible(page);
      await button(page, "Close").click();
      await page.goto("/#/");
      await field(page).fill("violin");
      await expect(page.getByText("Found in one story.")).toBeVisible();
      await expectAccessible(page);
    });
  }
}
