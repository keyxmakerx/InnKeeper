import { expect, test } from "@playwright/test";
import { button, join } from "./account/people";
import { PretendService, say } from "./chat/service";
import { expectAccessible, sizes } from "./gallery/checks";

// Everything has to work where whoever runs the server offers no AI at all.
test.use({ contextOptions: { reducedMotion: "reduce" } });

let service: PretendService;
test.beforeEach(async () => void (service = await PretendService.start()));
test.afterEach(() => service.stop());

const JOBS = ["Writes the story", "Scene director", "Scribe", "Keeper", "Makes pictures"];

test("with nothing from the admin, each job leads to an AI of one's own", async ({ page }) => {
  await join(page);
  await page.getByRole("main").getByRole("link", { name: "AI services" }).click();
  const jobs = page.getByRole("region", { name: "Which AI does what" });
  await expect(jobs.getByRole("listitem").filter({ hasText: "None yet" })).toHaveCount(JOBS.length);
  const look = async (name: string) => {
    for (const [size, viewport] of Object.entries(sizes)) {
      await page.setViewportSize(viewport);
      await expectAccessible(page);
      const folder = process.env.PICTURES;
      if (folder) await jobs.screenshot({ path: `${folder}/${name}-${size}.png` });
    }
  };
  await look("jobs-none");
  await button(page, "Add an AI service").click();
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
  await page.getByRole("link", { name: "Stories", exact: true }).click();
  await page.getByRole("main").getByText("Snowed In at the Lantern").first().click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Sam");
  await button(page, "Add").click();
  service.answers = [say("“Boots off,” says Marta.")];
  await button(page, "Begin the story").click();
  await expect(page.getByText("would read along to pick who speaks next")).toBeVisible();
  expect(service.directing).toEqual([]);
  await button(page, "Turns and settings").click();
  await expect(
    page.getByRole("combobox", { name: "Scene director" }).locator("option:checked"),
  ).toHaveText("small-lantern, run by Ollama, made for this");
});
