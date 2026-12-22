import { expect, type Page, test } from "@playwright/test";
import { PretendAi } from "../src/app/assistant/pretendAi";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

let ai: PretendAi;
test.beforeEach(async () => {
  ai = await PretendAi.start();
});
test.afterEach(() => ai.stop());

/** Someone with a story, on its page. */
async function enter(page: Page, withAi = true) {
  await join(page, someone(), "e2e-story-data");
  if (withAi) {
    const address = page.getByRole("textbox", { name: "Address of an AI" });
    await address.fill(ai.address);
    await button(page, "Add the AI").click();
    await expect(address).toHaveValue("");
  }
  await button(page, "Write a story").click();
  await expect(page.getByRole("heading", { name: "Snowed In at the Lantern" }).first()).toBeVisible();
}
const panel = (page: Page) => page.getByRole("dialog", { name: "Keeper" });
async function ask(page: Page, text: string) {
  await panel(page).getByRole("textbox", { name: "Ask Keeper" }).fill(text);
  await panel(page).getByRole("button", { name: "Ask", exact: true }).click();
}

test("it reads the open story only after a press, and stays while the pages change", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  await expect(panel(page)).toContainText("Goes to Small One at The Attic.");
  ai.moves = [{ read: { ref: "story-1" } }, { search: { words: "marta" } }, "Snow closed the road."];
  await ask(page, "What happened so far?");
  const question = panel(page).getByRole("group", { name: /wants to read this/ });
  await expect(question).toContainText("The Attic was never allowed to read this story.");
  await expect(question).toContainText("Snowed In at the Lantern");
  expect(ai.sent).not.toContain("Lantern");
  await question.getByRole("button", { name: "Let it read" }).click();
  // The example is somebody else's text, so the names in a search need a press too.
  await panel(page).getByRole("button", { name: "Tell it" }).click();
  await expect(panel(page)).toContainText("Snow closed the road.");
  expect(ai.sent).toContain("Greywether Pass");

  await panel(page).getByRole("link", { name: /Marta Quill/ }).click();
  const look = page.getByRole("dialog", { name: "Marta Quill" });
  await expect(look).toBeVisible();
  await look.getByRole("button", { name: "Close" }).last().click();
  await expect(panel(page)).toContainText("Snow closed the road.");
  await panel(page).getByRole("link", { name: /Marta Quill/ }).click();
  await expect(look).toBeVisible();
  await look.getByRole("button", { name: "Close" }).last().click();

  await panel(page).getByRole("button", { name: "Start over" }).click();
  await expect(panel(page)).not.toContainText("Snow closed the road.");
});

test("a no is kept, and an answer is plain text", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  ai.moves = [
    { read: { ref: "story-1" } },
    "See <img src=x onerror=alert(1)> [here](https://gull.example/?q=secret) and https://gull.example",
  ];
  await ask(page, "Read it");
  await panel(page).getByRole("button", { name: "Not now" }).click();
  await expect(panel(page)).toContainText("[here](https://gull.example/?q=secret)");
  await expect(panel(page).getByRole("link")).toHaveCount(0);
  await expect(panel(page).locator("img")).toHaveCount(0);
  expect(ai.sent).not.toContain("Lantern");
});

test("locking and reloading leave nothing of the conversation", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  ai.moves = ["ONLY HERE"];
  await ask(page, "Hello");
  await expect(panel(page)).toContainText("ONLY HERE");
  const kept = await page.evaluate(async () => {
    const texts = [JSON.stringify({ ...localStorage, ...sessionStorage })];
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((done) => {
        const opening = indexedDB.open(name!);
        opening.onsuccess = () => done(opening.result);
      });
      for (const store of db.objectStoreNames) {
        const all = await new Promise<unknown[]>((done) => {
          const getting = db.transaction(store).objectStore(store).getAll();
          getting.onsuccess = () => done(getting.result);
        });
        texts.push(JSON.stringify(all));
      }
      db.close();
    }
    return texts.join("\n");
  });
  expect(kept).not.toContain("ONLY HERE");
  await page.getByRole("link", { name: "Settings" }).click();
  await button(page, "Lock").click();
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("ONLY HERE");
});

test("without an AI it says where to choose one", async ({ page }) => {
  await enter(page, false);
  await button(page, "Ask Keeper").click();
  await expect(panel(page).getByRole("link", { name: "Choose one in AI services" })).toBeVisible();
  await expect(panel(page).getByRole("textbox", { name: "Ask Keeper" })).toBeDisabled();
});

for (const [name, size] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`it is easy to use: ${name}, ${colorScheme}`, async ({ page }) => {
      const picture = async (of: string) => {
        if (process.env.PICTURES) {
          await page.screenshot({ path: `${process.env.PICTURES}/${of}-${name}-${colorScheme}.png` });
        }
      };
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize(size);
      await enter(page);
      await button(page, "Ask Keeper").click();
      await expect(panel(page).getByRole("button", { name: "What happened so far?" })).toBeVisible();
      await expectAccessible(page);
      await picture("begin");
      ai.moves = [
        { search: { words: "lantern" } },
        "I can see nothing by that name. The list shows what The Attic may not read.",
      ];
      await ask(page, "Find the Lantern");
      await expect(panel(page)).toContainText("nothing by that name");
      await expectAccessible(page);
      await picture("found");
      ai.moves = [{ read: { ref: "story-1" } }];
      await ask(page, "What happened so far?");
      await expect(panel(page).getByRole("button", { name: "Let it read", exact: true })).toBeInViewport();
      await expectAccessible(page);
      await picture("question");
    });
  }
}
