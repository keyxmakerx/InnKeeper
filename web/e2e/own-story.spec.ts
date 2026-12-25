import { expect, type Page, test } from "@playwright/test";
import { button, join } from "./account/people";
import { PretendService, say } from "./chat/service";
import { expectAccessible, sizes } from "./gallery/checks";

// Stories that come from no example and no scene, in the real app.
test.use({ contextOptions: { reducedMotion: "reduce" } });

let service: PretendService;
test.beforeEach(async () => void (service = await PretendService.start()));
test.afterEach(() => service.stop());

const dialog = (page: Page) => page.getByRole("dialog", { name: "Write a story of your own" });
const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });

async function addService(page: Page) {
  await page.goto("/#/services");
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await page.getByLabel("Address").fill(`${service.address}/v1`);
  await button(page, "Connect").click();
  await page.getByRole("checkbox", { name: "small-lantern" }).check();
  await expect(page.getByText("Saved", { exact: true }).or(page.getByRole("article", { name: "Ollama" })).first()).toBeVisible();
}

async function addPersona(page: Page, name: string) {
  await dialog(page).getByRole("button", { name: "Add a persona" }).click();
  const adding = page.getByRole("dialog", { name: "Add a persona" });
  await adding.getByLabel("Name").fill(name);
  await adding.getByRole("button", { name: "Add", exact: true }).click();
  await expect(adding).toHaveCount(0);
}

/** In both sizes and colours. */
async function looksRight(page: Page, name: string) {
  const before = page.viewportSize()!;
  for (const [size, viewport] of Object.entries(sizes)) {
    await page.setViewportSize(viewport);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expectAccessible(page);
      if (process.env.PICTURES) {
        await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
      }
    }
  }
  await page.setViewportSize(before);
}

test("a story of one's own begins with nobody in it, and is written and played", async ({ page }) => {
  test.slow();
  await join(page);
  await addService(page);
  await page.goto("/#/");
  await button(page, "Write a story of your own").click();
  await expect(button(page, "Make the story")).toBeDisabled();
  await dialog(page).getByLabel("What it is called").fill("The Long Ferry");
  await addPersona(page, "Sam");
  await looksRight(page, "own-story");
  await button(page, "Make the story").click();

  await expect(page).toHaveURL(/\/write$/);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("The Long Ferry");
  await expect(page.locator('[data-part="you"]')).toContainText("Sam");
  const people = page.locator('[data-part="people"]');
  await expect(people).toContainText("Nobody is in it yet.");
  await people.scrollIntoViewIfNeeded();
  await looksRight(page, "own-story-nobody");
  await button(page, "New character").click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Tobias Fenn");
  await expect(people).not.toContainText("Nobody is in it yet.");
  await button(page, "Done").click();
  await page.getByRole("button", { name: "Add a way in" }).click();
  await page.getByRole("textbox", { name: "How it begins" }).fill("The ferry leaves without its captain.");
  await button(page, "Done").click();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

  await page.getByRole("link", { name: "Start the story" }).click();
  await expect(page.getByText("The ferry leaves without its captain.")).toBeVisible();
  await looksRight(page, "own-story-ways");
  await button(page, "Begin like this").click();
  await expect(button(page, "Begin like this")).toHaveCount(0);
  await expect(page.getByText("The ferry leaves without its captain.")).toBeVisible();
  service.answers = [say("Tobias ties the rope.\n[Next: Sam]")];
  await box(page).fill("Tobias, who steers?");
  await button(page, "Send").click();
  await button(page, "Allow for this story").click();
  await expect(page.getByText("Tobias ties the rope.")).toBeVisible();
  expect(JSON.stringify(service.asked[0]!.messages)).toContain("without its captain");
  // Only a reply that has ended is kept.
  await expect(button(page, "Stop")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Tobias ties the rope.")).toBeVisible();
});

test("without anybody else the narrator answers", async ({ page }) => {
  await join(page);
  await addService(page);
  await page.goto("/#/");
  await button(page, "Write a story of your own").click();
  await addPersona(page, "Sam");
  await button(page, "Make the story").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("A new story");
  await page.getByRole("link", { name: "Start the story" }).click();
  service.answers = [say("Rain falls on the empty quay.")];
  await box(page).fill("I look around.");
  await button(page, "Send").click();
  await button(page, "Allow for this story").click();
  await expect(page.getByText("Rain falls on the empty quay.")).toBeVisible();
});

test("a story whose narrator plays everyone offers once to let them speak", async ({ page }) => {
  test.slow();
  await join(page);
  await addService(page);
  await page.goto("/#/");
  await button(page, "Write a story of your own").click();
  await addPersona(page, "Sam");
  await button(page, "Make the story").click();
  await button(page, "New character").click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Tobias Fenn");
  await button(page, "Done").click();
  await page.getByRole("radio", { name: "The narrator plays everyone" }).check();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.getByRole("link", { name: "Start the story" }).click();
  const offer = page.getByText("The narrator plays everyone in this story");
  await expect(box(page)).toBeVisible();
  await expect(offer).toHaveCount(0);
  service.answers = [say("Tobias ties the rope."), say("“I do,” says Tobias.")];
  await box(page).fill("Tobias, who steers?");
  await button(page, "Send").click();
  await button(page, "Allow for this story").click();
  await expect(offer).toBeVisible();
  await looksRight(page, "narrator-offer");
  await button(page, "Let them speak for themselves").click();
  await expect(offer).toHaveCount(0);
  await box(page).fill("Tobias, are you sure?");
  await button(page, "Send").click();
  await expect(page.getByText("“I do,” says Tobias.")).toBeVisible();
  // The character was asked, and not the narrator.
  expect(service.asked.at(-1)!.messages[0]!.content).toContain("You play Tobias Fenn");
  await expect(button(page, "Stop")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("“I do,” says Tobias.")).toBeVisible();
  await expect(offer).toHaveCount(0);
});

test("a character that was brought in begins a story with their own greeting", async ({ page }) => {
  await join(page);
  await page.goto("/#/collection");
  const card = {
    spec: "chara_card_v2",
    spec_version: "2.0",
    data: {
      name: "Wren",
      description: "Keeps the lamps.",
      first_mes: "{{char}} waves at {{user}}. “You are late.”",
      alternate_greetings: ["{{char}} is asleep on the stairs."],
      personality: "", scenario: "", mes_example: "",
    },
  };
  const file = { name: "wren.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(card)) };
  await page.locator("input[type=file]").setInputFiles(file);
  await button(page, "Done").click();
  const wren = page.getByRole("list", { name: "Characters" }).getByRole("button", { name: "Wren" });
  await wren.click();
  await looksRight(page, "character-look");
  await button(page, "Begin a story").click();
  await expect(dialog(page).getByRole("list", { name: "Who is in it" })).toContainText("Wren");
  await looksRight(page, "own-story-with-character");
  await button(page, "Cancel").click();
  await expect(dialog(page)).toHaveCount(0);

  // From their own page too.
  await page.getByRole("dialog").getByRole("link", { name: "Change" }).click();
  await looksRight(page, "character-page");
  await button(page, "Begin a story").click();
  await addPersona(page, "Sam");
  await button(page, "Make the story").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("A story with Wren");
  await expect(page.locator('[data-part="people"]')).toContainText("Wren");
  await page.getByRole("link", { name: "Start the story" }).click();
  await page.getByRole("radio", { name: /Opening 2/ }).check();
  await button(page, "Begin like this").click();
  await expect(page.getByText("Wren is asleep on the stairs.")).toBeVisible();
});
