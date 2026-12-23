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
  // As a password field, browsers and managers would offer the password for InnKeeper.
  const key = page.getByRole("textbox", { name: "Key" });
  await expect(key).toHaveAttribute("type", "text");
  await expect(key).toHaveAttribute("autocomplete", "off");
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
    const right = route.request().headers()["authorization"] === "Bearer sk-walrus";
    const headers = { "access-control-allow-origin": "*" };
    const status = right || !route.request().url().endsWith("/usage") ? 200 : 401;
    const limit = { window: "7d", limit: 100, used: 34, reset_at: new Date(Date.now() + 2 * 864e5) };
    const usage = { isValid: true, planName: "Lite", rate_limits: [limit] };
    const data = [{ id: "a/tale", name: "Tale", output_modalities: ["text"] }];
    // The list is public, so only the question about the plan shows a wrong key.
    await route.fulfill({ status, json: { data, ...usage }, headers });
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
  await page.getByRole("textbox", { name: "Key" }).fill("sk-otter");
  await button(page, "Connect").click();
  await expect(page.getByText("did not accept the key")).toBeVisible();
  await page.getByRole("textbox", { name: "Key" }).fill("sk-walrus");
  await button(page, "Connect").click();
  await expect(page.getByRole("checkbox", { name: "Tale" })).toBeVisible();
  const redpill = page.getByRole("article", { name: "RedPill" });
  await expect(redpill.getByRole("button", { name: "RedPill 66% left" })).toBeVisible();
  await expect(redpill).toContainText("Starts again on");
  expect(new Set(asked)).toEqual(
    new Set([
      "https://api.redpill.ai/v1/models?tee=true&zdr=true",
      "https://api.redpill.ai/v1/usage",
    ]),
  );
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

test("Maple goes only through a program on this computer, and is named as the reader", async ({
  page,
}) => {
  const keys = new Set<string | undefined>();
  await page.route("http://127.0.0.1:9/**", async (route) => {
    keys.add(route.request().headers()["authorization"]);
    await route.fulfill({
      json: { data: [{ id: "tale" }] },
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await join(page);
  await open(page);
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Maple");
  await expect(page.getByText("sends what you write on to Maple")).toBeVisible();
  await expect(page.getByText("does not work on a phone")).toBeVisible();
  const address = page.getByLabel("Address");
  await expect(address).toHaveValue("http://127.0.0.1:8080/v1");
  await address.fill("http://192.168.1.5:8080/v1");
  await button(page, "Connect").click();
  await expect(page.getByText("Enter the key from your account there.")).toBeVisible();
  await page.getByRole("textbox", { name: "Key" }).fill("sk-walrus");
  await button(page, "Connect").click();
  await expect(page.getByText("has to run on this computer")).toBeVisible();
  await expect(button(page, "Save anyway")).toHaveCount(0);
  await address.fill("http://127.0.0.1:9/v1");
  await button(page, "Connect").click();
  await page.getByRole("checkbox", { name: "tale" }).check();
  const maple = page.getByRole("article", { name: "Maple" });
  await expect(maple).toContainText("sends what you write on to Maple");
  expect(keys).toEqual(new Set(["Bearer sk-walrus"]));
  // Later changes keep to the same rule.
  await button(page, "Done").click();
  await maple.getByRole("button", { name: "Change" }).click();
  await address.fill("http://192.168.1.5:8080/v1");
  await page.getByRole("textbox", { name: "Key" }).fill("sk-walrus");
  await button(page, "Connect").click();
  await expect(page.getByText("has to run on this computer")).toBeVisible();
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
