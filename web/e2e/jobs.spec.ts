import { expect, test } from "@playwright/test";
import { button, joinQuiet, QUIET } from "./account/people";
import { beginStory } from "./chat/play";
import { PretendService, say } from "./chat/service";
import { unfold } from "./chat/line";
import { expectAccessible, sizes } from "./gallery/checks";

// Everything has to work where whoever runs the server offers no AI at all.
test.use({ baseURL: QUIET, contextOptions: { reducedMotion: "reduce" } });

let service: PretendService;
test.beforeEach(async () => void (service = await PretendService.start()));
test.afterEach(() => service.stop());

test("a model for explicit stories says so where it is picked, and one without the tick says nothing", async ({
  page,
}) => {
  const accepts = { settings: [], tools: true, tools_note: null, low_saves: false, thinks_first: false, can_skip_thinking: false, low_for_replies: false };
  const model = { reader: "r1", local: false, purpose: "chat", service_name: "Attic", context_tokens: null, accepts, starts_as: [] };
  const models = [
    { ...model, id: "m1", name: "Candle", explicit_allowed: false, accepts: { ...accepts, tools: false } },
    { ...model, id: "m2", name: "Hearth", explicit_allowed: true },
  ];
  await page.route("/api/relay/models", (route) => route.fulfill({ json: models }));
  await joinQuiet(page);
  await page.getByRole("main").getByRole("link", { name: "AI services" }).click();
  const jobs = page.getByRole("region", { name: "Which AI does what" });
  const story = jobs.getByRole("combobox", { name: "Writes the story" });
  await expect(story.locator("option")).toHaveText(["Candle, Attic", "Hearth, Attic, explicit stories allowed"]);
  const line = (title: string) =>
    jobs.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title }) });
  await expect(line("Writes the story")).toContainText("The first in this list, until you pick one.");
  await expect(line("Keeper")).toContainText("it needs a model that can use tools");
  await jobs.getByRole("combobox", { name: "Keeper" }).selectOption("Hearth, Attic, explicit stories allowed");
  await expect(line("Keeper")).not.toContainText("can use tools");
  // It blocks nothing: either can be picked.
  await story.selectOption("Candle, Attic");
  await expect(story.locator("option:checked")).toHaveText("Candle, Attic");
});

test("with nothing from the admin, each job leads to an AI of one's own", async ({ page }) => {
  await joinQuiet(page);
  await page.getByRole("main").getByRole("link", { name: "AI services" }).click();
  const jobs = page.getByRole("region", { name: "Which AI does what" });
  // Adding one stands first, and one sentence is in place of the jobs.
  await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText([
    "Your own",
    "Offered by this server",
    "Which AI does what",
  ]);
  await expect(jobs.getByRole("listitem")).toHaveCount(0);
  const look = async (name: string) => {
    for (const [size, viewport] of Object.entries(sizes)) {
      await page.setViewportSize(viewport);
      await expectAccessible(page);
      const folder = process.env.PICTURES;
      if (folder) await page.screenshot({ path: `${folder}/${name}-${size}.png`, fullPage: true });
    }
  };
  await look("jobs-none");
  await button(page, "Add a service").click();
  await expect(page.getByLabel("Service", { exact: true })).toBeFocused();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await page.getByLabel("Address").fill(`${service.address}/v1`);
  await button(page, "Connect").click();
  await page.getByRole("checkbox", { name: "small-lantern" }).check();

  // One model of one's own does four of them. A scene director is a choice.
  const line = (job: string) => jobs.getByRole("combobox", { name: job }).locator("option:checked");
  await expect(line("Writes the story")).toHaveText("small-lantern, Ollama");
  await expect(line("Scene director")).toHaveText("None");
  await expect(line("Scribe")).toHaveText("The same as the story");
  await expect(line("Keeper")).toHaveText("The same as the story");
  await expect(button(page, "Add your own: Makes pictures")).toBeVisible();
  await page.getByLabel("What small-lantern does").selectOption("Only directs scenes");
  await expect(button(page, "Add your own: Writes the story")).toBeVisible();
  await jobs.getByRole("combobox", { name: "Scene director" }).selectOption("small-lantern, Ollama");
  await look("jobs-own");

  // A story takes the scene director along, and asks before it reads anything.
  // On a phone a page in Settings has the way back in place of the bar.
  await page.getByRole("main").getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await page.getByRole("main").getByText("Snowed In at the Lantern").first().click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Sam");
  await button(page, "Add").click();
  service.answers = [say("“Boots off,” says Marta.")];
  await beginStory(page);
  await expect(page.getByText("would read along to pick who speaks next")).toBeVisible();
  expect(service.directing).toEqual([]);
  await button(page, "Turns and settings").click();
  await unfold(page, "Who speaks when");
  await expect(
    page.getByRole("combobox", { name: "Scene director" }).locator("option:checked"),
  ).toHaveText("small-lantern, run by Ollama, made for this");
});

test("an AI of one's own is for one's stories when it is added, unless one had picked before", async ({
  page,
}) => {
  const accepts = { settings: [], tools: true, tools_note: null, low_saves: false, thinks_first: false, can_skip_thinking: false, low_for_replies: false };
  const theirs = { reader: "r1", id: "m1", name: "Candle", local: false, purpose: "chat", service_name: "Attic", context_tokens: null, explicit_allowed: false, accepts, starts_as: ["story"] };
  await page.route("/api/relay/models", (route) => route.fulfill({ json: [theirs] }));
  await joinQuiet(page);
  await page.getByRole("main").getByRole("link", { name: "AI services" }).click();
  const story = page.getByRole("combobox", { name: "Writes the story" }).locator("option:checked");
  await expect(story).toHaveText("As set here: Candle, Attic");

  await button(page, "Add a service").click();
  const kind = page.getByLabel("Service", { exact: true });
  const wanted = page.getByRole("checkbox", { name: "Use it for my stories" });
  // This one makes pictures and nothing else.
  await kind.selectOption("ComfyUI");
  await expect(page.getByLabel("Address")).toBeVisible();
  await expect(wanted).toHaveCount(0);
  await kind.selectOption("Ollama");
  await expect(wanted).toBeChecked();
  for (const [size, viewport] of Object.entries(sizes)) {
    await page.setViewportSize(viewport);
    await expectAccessible(page);
    const folder = process.env.PICTURES;
    await wanted.scrollIntoViewIfNeeded();
    if (folder) await page.screenshot({ path: `${folder}/for-stories-${size}.png` });
  }
  await page.getByLabel("Address").fill(`${service.address}/v1`);
  await button(page, "Connect").click();
  await page.getByRole("checkbox", { name: "small-lantern" }).check();
  await expect(story).toHaveText("small-lantern, Ollama");

  // It is kept, and the next one leaves it alone.
  await page.getByRole("main").getByRole("link", { name: "Settings", exact: true }).click();
  await page.goBack();
  await expect(story).toHaveText("small-lantern, Ollama");
  await button(page, "Add a service").click();
  await kind.selectOption("LM Studio");
  await expect(wanted).not.toBeChecked();
});
