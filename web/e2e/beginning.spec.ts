import { expect, type Page, test } from "@playwright/test";
import { button, joinQuiet, QUIET } from "./account/people";
import { beginStory } from "./chat/play";
import { PretendService, say } from "./chat/service";
import { expectAccessible, sizes } from "./gallery/checks";

// What somebody says where a story begins is what the story knows, in the real app.
test.use({ baseURL: QUIET, contextOptions: { reducedMotion: "reduce" } });

let service: PretendService;
test.beforeEach(async () => void (service = await PretendService.start()));
test.afterEach(() => service.stop());

const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
const title = (page: Page) => page.getByLabel("What it is called");
const about = (page: Page) => page.getByLabel("What it is about");
const question = (page: Page) => page.getByRole("dialog", { name: /read the story\?$/ });
const keeper = (page: Page) => page.getByRole("dialog", { name: "Keeper" });
const ABOUT = "The ferry has no captain tonight.";

async function addService(page: Page) {
  await page.goto("/#/services");
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await page.getByLabel("Address").fill(`${service.address}/v1`);
  await button(page, "Connect").click();
  await page.getByRole("checkbox", { name: "small-lantern" }).check();
  await expect(page.getByText("Saved", { exact: true }).or(page.getByRole("article", { name: "Ollama" })).first()).toBeVisible();
}

async function open(page: Page) {
  await joinQuiet(page);
  await addService(page);
  await page.goto("/#/");
  await page.getByRole("link", { name: "Write my own" }).click();
  await button(page, "Add a persona").click();
  const adding = page.getByRole("dialog", { name: "Add a persona" });
  await adding.getByLabel("Name").fill("Sam");
  await adding.getByRole("button", { name: "Add", exact: true }).click();
  await expect(adding).toHaveCount(0);
}

async function send(page: Page, text: string) {
  await box(page).fill(text);
  await button(page, "Send").click();
}

/** On a computer and a phone, in light and dark. With PICTURES, a folder, also as pictures. */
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

for (const [size, viewport] of Object.entries(sizes)) {
  test(`on a ${size}, what it is about and where it starts reach the first reply`, async ({ page }) => {
    test.slow();
    await page.setViewportSize(viewport);
    await open(page);
    // The title is taken over until somebody writes something else.
    await title(page).fill("The Long Ferry");
    await expect(about(page)).toHaveValue("The Long Ferry");
    await about(page).fill(ABOUT);
    await title(page).fill("The Last Ferry");
    await expect(about(page)).toHaveValue(ABOUT);
    await expect(page.getByText("Pick one, and the story starts there.")).toBeVisible();
    await page.getByRole("radio", { name: "A night train" }).check();
    await expect(page.getByText("The story starts here: A night train.")).toBeVisible();
    await looksRight(page, `new-story-${size}`);

    await button(page, "Begin").click();
    await expect(question(page)).toContainText("small-lantern");
    await expect(question(page)).toContainText("Ollama");
    await looksRight(page, `who-may-read-${size}`);
    expect(service.asked).toEqual([]);
    await button(page, "Allow for this story").click();
    service.answers = [say("Rain falls on the rails.")];
    await send(page, "I look around.");
    await expect(page.getByText("Rain falls on the rails.")).toBeVisible();
    await expect(question(page)).toHaveCount(0);
    const sent = JSON.stringify(service.asked[0]!.messages);
    expect(sent).toContain(ABOUT);
    expect(sent).toContain("| A night train]");
    // The title alone is never sent.
    expect(sent).not.toContain("Last Ferry");
  });
}

test("an emptied box and a place that is only a picture say nothing, and a yes can wait", async ({ page }) => {
  test.slow();
  await open(page);
  await title(page).fill("The Long Ferry");
  await about(page).fill("");
  await page.getByRole("radio", { name: "A night train" }).check();
  await button(page, "Use only the picture").click();
  await expect(page.getByText("“A night train” is only the picture.")).toBeVisible();

  // Closing the question leads back to the page, and nothing has begun.
  await button(page, "Begin").click();
  await expect(question(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  await expect(title(page)).toHaveValue("The Long Ferry");

  await beginStory(page, "Begin");
  await expect(box(page)).toBeVisible();
  service.answers = [say("Rain falls on the rails.")];
  await send(page, "I look around.");
  await expect(button(page, "Allow for this story")).toBeVisible();
  expect(service.asked).toEqual([]);
  await button(page, "Allow for this story").click();
  await expect(page.getByText("Rain falls on the rails.")).toBeVisible();
  const sent = JSON.stringify(service.asked[0]!.messages);
  for (const kept of ["Long Ferry", "night train", "What it is about"]) expect(sent).not.toContain(kept);
});

test("Keeper gets the words of the page, and they are still there afterwards", async ({ page }) => {
  test.slow();
  await open(page);
  await title(page).fill("Erase the past");
  await about(page).fill(ABOUT);
  await page.getByRole("radio", { name: "A night train" }).check();
  await page.getByLabel("What the narrator says first").fill("The gate is open.");
  await button(page, "Let Keeper write it").click();
  const asks = keeper(page).getByRole("textbox", { name: "Ask Keeper" });
  await expect(asks).toHaveValue(
    [
      "Write a scene for this story.",
      "Title: Erase the past",
      `What it is about: ${ABOUT}`,
      "Where it begins: A night train",
      "The first line: The gate is open.",
      "Whom I play: Sam",
    ].join("\n"),
  );
  // Nothing goes out before somebody presses.
  expect(service.asked).toEqual([]);
  // The browser keeps none of it, and the address does not tell.
  const kept = await page.evaluate(() => JSON.stringify([location.href, history.state, { ...localStorage }, { ...sessionStorage }]));
  for (const word of ["Erase", "captain", "night train", "The gate"]) expect(kept).not.toContain(word);

  await page.goto("/#/collection");
  await expect(about(page)).toHaveCount(0);
  await page.goto("/#/");
  await page.getByRole("link", { name: "Write my own" }).click();
  await expect(page.getByText("What you had here before is still here.")).toBeVisible();
  await expect(title(page)).toHaveValue("Erase the past");
  await expect(about(page)).toHaveValue(ABOUT);
  await expect(page.getByLabel("What the narrator says first")).toHaveValue("The gate is open.");
  await button(page, "Start over").click();
  await expect(title(page)).toHaveValue("");
  await expect(about(page)).toHaveValue("");
});

test("the level is picked where a story begins, and a missing age is asked for once", async ({ page }) => {
  test.slow();
  await open(page);
  const level = page.getByRole("region", { name: "How open it is" });
  await expect(level).toContainText("The characters never make the first move.");
  await expect(level.getByRole("textbox")).toHaveCount(0);
  const again = page.getByText("With Keeper, pick how open it is again where the story begins.");
  await expect(again).toHaveCount(0);
  await level.getByRole("radio", { name: "NSFW" }).check();
  await expect(again).toBeVisible();
  const age = level.getByRole("textbox", { name: "Age of Sam" });
  await expect(age).toHaveValue("");
  await looksRight(page, "new-story-level");
  // Asked here, so the story does not ask again.
  await beginStory(page, "Begin");
  await expect(box(page)).toBeVisible();
  await expect(page.getByText("an age is missing")).toHaveCount(0);
});

test("a story for adults says once that an age is missing, with a box for it", async ({ page }) => {
  test.slow();
  await open(page);
  const level = page.getByRole("region", { name: "How open it is" });
  await level.getByRole("radio", { name: "NSFW" }).check();
  await level.getByRole("textbox", { name: "Age of Sam" }).fill("34");
  await level.getByRole("textbox", { name: "Age of Sam" }).press("Enter");
  await expect(level.getByRole("textbox")).toHaveCount(0);
  await button(page, "Set it up first").click();
  await button(page, "New character").click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Tobias Fenn");
  await button(page, "Done").click();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.getByRole("link", { name: "Start the story" }).click();

  const note = page.getByText("This story is for adults, and an age is missing");
  await expect(note).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Age of Tobias Fenn" })).toHaveValue("");
  await looksRight(page, "age-missing");
  await button(page, "Leave it like this").click();
  await expect(note).toHaveCount(0);
  await page.reload();
  await expect(box(page)).toBeVisible();
  await expect(note).toHaveCount(0);
});

test("both pages ask, also the one of a scene that is there", async ({ page }) => {
  test.slow();
  await open(page);
  await page.goto("/#/");
  await page.getByRole("main").getByText("Snowed In at the Lantern").first().click();
  const level = page.getByRole("region", { name: "How open it is" });
  await expect(level).toContainText("The characters never make the first move.");
  await level.scrollIntoViewIfNeeded();
  await looksRight(page, "scene-level");
  await button(page, "Begin the story").click();
  await expect(question(page)).toContainText("small-lantern");
  await looksRight(page, "scene-who-may-read");
  await button(page, "Allow for this story").click();
  service.answers = [say("“Boots off,” says Marta.\n[Next: Sam]")];
  await send(page, "I shake off the snow.");
  await expect(page.getByText("“Boots off,” says Marta.")).toBeVisible();
});

test("what only the narrator knows can be told to everyone, in the story that begins", async ({ page }) => {
  test.slow();
  await open(page);
  await page.goto("/#/");
  const scene = () => page.getByRole("main").getByText("Low Season").first().click();
  await scene();
  const situation = page.getByRole("region", { name: "The situation" });
  await expect(situation).toContainText("Only the narrator knows this.");
  await expect(situation).not.toContainText("Rona wants");
  await situation.getByRole("button", { name: "Read it" }).click();
  await expect(situation).toContainText("Rona wants");
  await situation.getByRole("heading", { name: "Who wants what" }).scrollIntoViewIfNeeded();
  await looksRight(page, "narrator-knows");
  await situation.getByRole("button", { name: "Tell everyone in the story" }).click();
  await expect(situation).toContainText("Everyone in the story is told this.");
  await button(page, "Begin the story").click();
  await button(page, "Allow for this story").click();
  service.answers = [say("“Morning.”\n[Next: Sam]")];
  await send(page, "Good morning, Rona.");
  await expect(page.getByText("“Morning.”")).toBeVisible();
  const sent = JSON.stringify(service.asked[0]!.messages);
  expect(sent).toContain("You play ");
  expect(sent).toContain("Rona wants");

  // The next story from it begins as the scene has it.
  await page.goto("/#/collection");
  await page.getByRole("radio", { name: "Scenes" }).check();
  await page.getByRole("main").getByRole("button", { name: /Low Season/ }).click();
  await page.getByRole("dialog", { name: "Low Season" }).getByRole("link", { name: "Begin a story" }).click();
  await expect(situation).toContainText("Only the narrator knows this.");
  await expect(situation).not.toContainText("Rona wants");
});
