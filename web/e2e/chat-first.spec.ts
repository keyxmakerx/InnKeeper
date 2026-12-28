import { expect, type Request, test } from "@playwright/test";
import { button, joinQuiet, leave, password, PASSWORD, QUIET } from "./account/people";
import { beginStory } from "./chat/play";
import { PretendService, say } from "./chat/service";

// The whole way in the real app, with nothing put in place by a test page.
test.use({ baseURL: QUIET, contextOptions: { reducedMotion: "reduce" } });

let service: PretendService;
test.beforeEach(async () => void (service = await PretendService.start()));
test.afterEach(() => service.stop());

test("from an invite to two replies, and our server never sees a word", async ({ page }) => {
  const said: string[] = [];
  page.on("console", (message) => said.push(message.text()));
  const sent: string[] = [];
  // The page may ask for something while the test ends, and then the service has none.
  const { address } = service;
  const note = (request: Request) => {
    if (request.url().startsWith(address)) return;
    const body = request.postDataBuffer()?.toString("latin1") ?? "";
    sent.push(request.url() + JSON.stringify(request.headers()) + body);
  };
  page.on("request", note);
  page.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => sent.push(payload.toString())),
  );
  await joinQuiet(page);

  await page.getByRole("main").getByRole("link", { name: "AI services" }).click();
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await page.getByLabel("Address").fill(`${service.address}/v1`);
  await button(page, "Connect").click();
  await page.getByRole("checkbox", { name: "small-lantern" }).check();
  await button(page, "How it writes: small-lantern").click();
  await page.getByRole("slider", { name: "Temperature" }).fill("0.4");

  await page.getByRole("link", { name: "Home", exact: true }).click();
  await page.getByRole("main").getByText("Snowed In at the Lantern").first().click();
  // What is in it stands there before it begins.
  await expect(page.getByRole("region", { name: "The situation" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Who is there" })).toContainText("Marta");
  const start = page.getByRole("region", { name: "How it begins" });
  await expect(start).not.toContainText("{{");
  await expect(start).toContainText("The wind slams the door behind you");
  await expect(page.getByRole("main").getByRole("link", { name: "Yours", exact: true })).toBeVisible();
  // It can be changed first, and the way back leads here.
  await page.getByRole("link", { name: "Change it first" }).click();
  await expect(page.getByText("Marta Quill").first()).toBeVisible();
  await expect(start).toHaveCount(0);
  await page.goBack();
  await expect(start).toBeVisible();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Sam");
  await button(page, "Add").click();
  await beginStory(page);

  const box = page.getByRole("textbox", { name: /^Your message/ });
  await expect(box).toBeVisible();
  service.answers = [say("“Boots off,” says Marta."), say("“Soup?”\n[Next: Sam]")];
  await box.fill("I shake the walnuts off my coat.");
  await button(page, "Send").click();
  await button(page, "Allow for this story").click();
  await expect(page.getByText("“Boots off,” says Marta.")).toBeVisible();
  await expect(page.getByText("“Soup?”")).toBeVisible();
  await expect(button(page, "Stop")).toHaveCount(0);
  expect(service.asked).toHaveLength(2);
  expect(service.asked.map(({ temperature }) => temperature)).toEqual([0.4, 0.4]);
  expect(JSON.stringify(service.asked[1]!.messages)).toContain("walnuts");

  // It is all still there after the vault was locked.
  await leave(page, "Lock");
  await password(page).fill(PASSWORD);
  await button(page, "Unlock").click();
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await page.getByRole("main").getByRole("link", { name: /Snowed In at the Lantern/ }).click();
  await expect(page.getByText("“Soup?”")).toBeVisible();
  await expect(page.getByText("I shake the walnuts off my coat.")).toBeVisible();

  expect(sent.some((request) => request.includes("/api/records"))).toBe(true);
  // With characters that locked text never has, or chance could spell a word.
  expect(sent.join()).not.toMatch(/walnuts off|Boots off|Soup\?|Snowed In|small-lantern/);
  expect(said.join()).not.toMatch(/walnuts off|Boots off|Soup\?/);
});
