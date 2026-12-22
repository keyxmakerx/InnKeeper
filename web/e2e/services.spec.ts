import { expect, type Page, test } from "@playwright/test";
import { button, heading, join, leave, password, PASSWORD } from "./account/people";

// The page for own AI services in the real app. What the page itself does is in
// ai.spec.ts. The moving pictures behind the sign-in page cost a computer
// without a graphics card half a second for each step.
test.use({ contextOptions: { reducedMotion: "reduce" } });

async function open(page: Page) {
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("main").getByRole("link", { name: "AI services" }).click();
}

async function add(page: Page, key: string) {
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await page.getByLabel("Address").fill("http://127.0.0.1:9/v1");
  await page.getByRole("textbox", { name: "Key" }).fill(key);
}

test("an own service is kept, and our server never gets its key or address", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (request) => {
    const body = request.postDataBuffer()?.toString("latin1") ?? "";
    sent.push(request.url() + JSON.stringify(request.headers()) + body);
  });
  await join(page);
  await open(page);
  await expect(heading(page, "AI services")).toBeVisible();
  await add(page, "sk-walrus");
  // Anything else lets a browser put the password for InnKeeper here.
  await expect(page.getByRole("textbox", { name: "Key" })).toHaveAttribute(
    "autocomplete",
    "new-password",
  );
  // The usual address of llama.cpp is ours too in this test.
  await page.getByLabel("Address").fill("http://127.0.0.1:8080/v1");
  await button(page, "Connect").click();
  await expect(page.getByText("This is the address of InnKeeper itself.")).toBeVisible();
  await page.getByLabel("Address").fill("http://127.0.0.1:9/v1");
  await button(page, "Connect").click();
  await button(page, "Save anyway").click();
  const service = page.getByRole("article", { name: "Ollama" });
  await expect(service).toBeVisible();

  await leave(page, "Lock");
  await password(page).fill(PASSWORD);
  await button(page, "Unlock").click();
  await open(page);
  await expect(service).toContainText("127.0.0.1:9");
  const ours = sent.filter((request) => !request.startsWith("http://127.0.0.1:9/"));
  expect(ours.some((request) => request.includes("/api/records"))).toBe(true);
  expect(ours.join()).not.toMatch(/walrus|127\.0\.0\.1:9/);
});

test("a service with a monthly price says what it promises, and is asked to keep nothing", async ({
  page,
}) => {
  const asked: string[] = [];
  await page.route("https://api.redpill.ai/**", async (route) => {
    asked.push(route.request().url());
    const data = [{ id: "a/tale", name: "Tale", output_modalities: ["text"] }];
    await route.fulfill({ json: { data }, headers: { "access-control-allow-origin": "*" } });
  });
  await join(page);
  await open(page);
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("RedPill");
  await expect(page.getByText("RedPill says it stores no text")).toBeVisible();
  await expect(page.getByLabel("Only use companies that do not keep the text")).toBeChecked();
  // In another language it would not hear the wish, so it cannot be saved.
  const service = page.getByLabel("Service", { exact: true });
  await service.selectOption("Another address");
  await page.getByLabel("Speaks the language of").selectOption("Anthropic");
  await page.getByLabel("Address").fill("https://api.redpill.ai");
  await button(page, "Connect").click();
  await expect(page.getByText("only in the language of OpenAI")).toBeVisible();
  await expect(button(page, "Save anyway")).toHaveCount(0);
  // Turning the switch off for one service does not carry over to the next.
  const keeps = page.getByLabel("Only use companies that do not keep the text");
  await service.selectOption("NanoGPT");
  await keeps.uncheck();
  await service.selectOption("RedPill");
  await expect(keeps).toBeChecked();
  await page.getByRole("textbox", { name: "Key" }).fill("sk-walrus");
  await button(page, "Connect").click();
  await expect(page.getByRole("checkbox", { name: "Tale" })).toBeVisible();
  expect(asked).toEqual(["https://api.redpill.ai/v1/models?tee=true&zdr=true"]);
});

test("Lebrel shows the models it runs itself, and others only when asked", async ({ page }) => {
  await page.route("https://attested.lebrel.ai/**", async (route) => {
    // It lets no web page send a key with this question.
    expect(route.request().headers()["authorization"]).toBeUndefined();
    const data = [{ id: "lebrel/tale" }, { id: "other/tale" }];
    await route.fulfill({ json: { data }, headers: { "access-control-allow-origin": "*" } });
  });
  await join(page);
  await open(page);
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Lebrel");
  await expect(page.getByText("which may store the text")).toBeVisible();
  await page.getByRole("textbox", { name: "Key" }).fill("sk-walrus");
  await button(page, "Connect").click();
  await expect(page.getByRole("checkbox", { name: "lebrel/tale" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "other/tale" })).toHaveCount(0);
});

test("locking in another tab takes services and a half-typed key away", async ({ page, context }) => {
  await join(page);
  await open(page);
  await add(page, "sk-first");
  await button(page, "Connect").click();
  await button(page, "Save anyway").click();
  await add(page, "sk-walrus");
  const other = await context.newPage();
  await other.goto("/");
  await leave(other, "Lock");
  await expect(heading(page, "AI services")).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Key" })).toHaveCount(0);
});
