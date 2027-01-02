import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { FakeComfy, WORKFLOW } from "../src/app/ai/comfy.fake";
import type {} from "./ai/main";
import { expectAccessible, open, sizes } from "./gallery/checks";

// What only a real browser shows: the content policy, and the rules for calls
// from a page to another address.
test.use({ baseURL: "http://localhost:8092" });

/** One grey dot. */
const DOT = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==",
  "base64",
);

let server: Server;
let address: string;
let welcome: string;
let models: { id: string }[];
let keys: Set<string | undefined>;
let cookies: Set<string | undefined>;
/** Whether the picture program writes descriptions down. */
let notes: boolean;
let comfy: FakeComfy;

test.beforeEach(async () => {
  welcome = "http://localhost:8092";
  models = [{ id: "small" }, { id: "large" }];
  keys = new Set();
  cookies = new Set();
  notes = true;
  comfy = new FakeComfy(DOT, (origin) => origin === welcome);
  server = createServer((request, response) => {
    // Ollama and its like answer only the addresses they were told about.
    if (request.headers.origin !== welcome) {
      response.writeHead(403).end();
      return;
    }
    response.setHeader("access-control-allow-origin", welcome);
    if (request.method === "OPTIONS") {
      const headers = request.headers["access-control-request-headers"] ?? "";
      response.setHeader("access-control-allow-headers", headers);
      response.writeHead(204).end();
      return;
    }
    expect(request.headers.referer).toBeUndefined();
    keys.add(request.headers.authorization);
    cookies.add(request.headers.cookie);
    response.setHeader("set-cookie", "seen=1");
    if (request.url?.endsWith("/models")) {
      response.end(JSON.stringify({ data: models }));
      return;
    }
    if (request.url === "/sdapi/v1/sd-models") {
      response.end("[]");
      return;
    }
    if (request.url?.startsWith("/api/")) {
      let body = "";
      request.on("data", (piece) => (body += piece));
      request.on("end", () => response.end(comfy.answer(request.url!, body)));
      return;
    }
    if (request.url === "/sdapi/v1/cmd-flags") {
      response.end(JSON.stringify({ no_prompt_history: !notes }));
      return;
    }
    if (request.url?.endsWith("/systemone")) {
      response.end(JSON.stringify({ answers: { q1: { type: "noul", noul: 0.9 } } }));
      return;
    }
    response.write('data: {"choices":[{"delta":{"content":"Come "}}]}\n\n');
    response.write('data: {"choices":[{"delta":{"content":"in"},"finish_reason":"stop"}]}\n\n');
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterEach(() => {
  server.close();
});

/** Asks for a reply and returns its text, or the name of the problem. */
async function ask(page: Page, base_url: string): Promise<string> {
  await page.goto("/");
  await page.waitForFunction(() => "ai" in window);
  return page.evaluate(async (base_url) => {
    const own = {
      id: "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11",
      kind: "openai_compatible",
      base_url,
      key: "sk-test",
      model: "small",
      no_retention: true,
    } as const;
    const chat = { messages: [{ role: "user", content: "Any rooms?" } as const], params: {} };
    let text = "";
    try {
      for await (const event of window.ai.stream({ own }, chat, [{ own: own.id }])) {
        if (event.type === "delta") text += event.text;
      }
    } catch (error) {
      return error instanceof window.ai.AiError ? error.problem : String(error);
    }
    return text;
  }, base_url);
}

test("a page reaches a model on the same computer, and our server does not hear of it", async ({
  page,
}) => {
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") calls.push(new URL(request.url()).origin);
  });
  expect(await ask(page, address)).toBe("Come in");
  expect(new Set(calls)).toEqual(new Set([address]));
});

test("a service on the same host gets no cookie and cannot leave one", async ({ page, context }) => {
  await context.addCookies([{ name: "session", value: "lantern", url: "http://localhost:8092" }]);
  expect(await ask(page, address.replace("127.0.0.1", "localhost"))).toBe("Come in");
  expect([...cookies]).toEqual([undefined]);
  expect((await context.cookies()).map(({ name }) => name)).toEqual(["session"]);
});

test("a refusal by the browser is told apart from silence", async ({ page }) => {
  expect(await ask(page, "https://not-allowed.example/v1")).toBe("address_not_allowed");
  expect(await ask(page, "http://127.0.0.1:9/v1")).toBe("local_silent");
  welcome = "http://somewhere-else.example";
  expect(await ask(page, address)).toBe("local_silent");
});

const offered = {
  id: "m1",
  reader: "r1",
  service_name: "Home server",
  local: true,
  name: "House model",
  purpose: "chat",
  context_tokens: null,
  explicit_allowed: true,
  accepts: { settings: [], tools: true, tools_note: null, low_saves: false, thinks_first: false, can_skip_thinking: false, low_for_replies: false },
  starts_as: [],
};

async function openPage(page: Page, models: object[] = []) {
  await page.route("/api/relay/models", (route) => route.fulfill({ json: models }));
  return open(page, "/#page");
}

/** Fills in the form for the pretend service. */
async function add(page: Page, at = address) {
  await page.getByRole("button", { name: "Add a service" }).click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await page.getByLabel("Address").fill(at);
  await page.getByRole("button", { name: "Connect" }).click();
}

for (const [size, viewport] of Object.entries(sizes)) {
  test(`someone adds a service of their own, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const problems = await openPage(page);
    await expectAccessible(page);
    await page.getByRole("button", { name: "Add a service" }).click();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Cancel" }).click();
    await add(page);

    const service = page.getByRole("article", { name: "Ollama" });
    await expect(service).toContainText("Your phone cannot");
    await expect(service).toContainText("Some models think before they answer.");
    await service.getByRole("checkbox", { name: "large" }).check();
    await service.getByRole("checkbox", { name: "small" }).check();
    await service.getByRole("button", { name: "Test small" }).click();
    await expect(service).toContainText("It works. The answer: “Come in”");
    await expectAccessible(page);
    await service.getByRole("button", { name: "Done" }).click();

    const picker = page.getByRole("combobox", { name: "Writes the story" });
    await expect(picker.locator("option:checked")).toHaveText("large, Ollama");
    await picker.selectOption({ label: "small, Ollama" });
    // The test before counts, also after a reload. The rest is folded away.
    await expect(service).toContainText("1 reply");
    await page.reload();
    await expect(picker.locator("option:checked")).toHaveText("small, Ollama");
    const line = service.getByRole("button", { name: "Ollama 1 reply" });
    await expectAccessible(page);
    await line.click();
    await expect(service).toContainText("The service doesn’t say how much is left.");
    await service.getByRole("button", { name: "Today: 1" }).click();

    const tune = service.getByRole("button", { name: "How it writes: small" });
    await tune.click();
    const temperature = service.getByRole("slider", { name: "Temperature" });
    await expect(temperature).toHaveValue("1");
    await temperature.press("ArrowLeft");
    await temperature.press("ArrowLeft");
    await expect(service).toContainText("Set here.");
    await expectAccessible(page);
    // Closing it saves at once.
    await tune.click();
    await page.reload();
    await line.click();
    await tune.click();
    await expect(temperature).toHaveValue("0.9");
    await service.getByRole("button", { name: "Use the usual setting: Temperature" }).click();
    await expect(temperature).toHaveValue("1");
    await tune.click();

    // What is set can be kept under a name, and used for another model.
    await tune.click();
    await temperature.press("ArrowLeft");
    await service.getByRole("button", { name: "Keep these settings" }).click();
    await service.getByLabel("Keep these settings as").fill("Slow burn");
    await expectAccessible(page);
    await service.getByRole("button", { name: "Keep", exact: true }).click();
    const kept = service.getByRole("combobox", { name: "Kept settings" });
    await expect(kept.locator("option:checked")).toHaveText("Slow burn");
    await tune.click();
    const other = service.getByRole("button", { name: "How it writes: large" });
    await other.click();
    await expect(temperature).toHaveValue("1");
    await kept.selectOption("Slow burn");
    await expect(temperature).toHaveValue("0.95");
    if (process.env.PICTURES) {
      await kept.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/kept-${size}.png` });
    }
    await service.getByRole("button", { name: "Delete “Slow burn”" }).click();
    await expect(kept).toHaveCount(0);
    // It was a copy, so the model writes on as it did.
    await expect(temperature).toHaveValue("0.95");
    await other.click();

    // One that only directs scenes writes nothing, so it is no default.
    await service.getByLabel("What large does").selectOption("Only directs scenes");
    await expect(picker.locator("option")).toHaveText(["small, Ollama"]);
    await service.getByRole("button", { name: "Test large" }).click();
    await expect(service).toContainText("It works.");
    await expectAccessible(page);
    await service.getByLabel("What large does").selectOption("Writes");

    // A default that is gone is asked for again and not replaced.
    await service.getByRole("button", { name: "Stop using small" }).click();
    await expect(picker.locator("option:checked")).toHaveText("Not there any more");
    await service.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(service).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your own" })).toBeVisible();
    await expect(service).toHaveCount(0);
    expect(problems).toEqual([]);
  });
}

/** Three services of their own, two of which say how much is used. */
async function useSome(page: Page) {
  const own = (id: string, name: string, base_url: string) => ({
    id,
    collection: "provider",
    state: "open",
    content: {
      name,
      kind: "openai_compatible",
      base_url,
      key: "sk-walrus",
      no_retention: true,
      models: [{ id: "small", name: "small", context_tokens: null }],
    },
  });
  const day = (ago: number) => new Date(Date.now() - ago * 864e5).toLocaleDateString("en-CA");
  const counts = [37, 23, 58, 66, 0, 12, 41];
  const days = counts.map((count, ago) => [
    day(ago),
    { "own redpill": count, "own router": count >> 1, "own arli": count >> 2, "offered m1": count >> 3 },
  ]);
  const use = { about: "ai_use", browser: "attic", days: Object.fromEntries(days) };
  const items = [
    own("redpill", "RedPill", "https://api.redpill.ai/v1"),
    own("router", "OpenRouter", "https://openrouter.ai/api/v1"),
    own("arli", "Arli AI", "https://api.arliai.com/v1"),
    { id: "use", collection: "settings", state: "open", content: use },
  ];
  await page.addInitScript((records) => {
    sessionStorage.setItem("records", records);
  }, JSON.stringify(items.map((item) => [item.id, item])));
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  const limit = { window: "7d", limit: 100, used: 46, reset_at: new Date(Date.now() + 4 * 864e5) };
  await page.route("https://api.redpill.ai/v1/usage", (route) =>
    route.fulfill({ headers, json: { isValid: true, planName: "Lite", rate_limits: [limit, { ...limit, used: 40 }] } }),
  );
  const spent = { usage_daily: 0.2, usage_weekly: 6.35, usage_monthly: 9 };
  await page.route("https://openrouter.ai/api/v1/key", (route) =>
    route.fulfill({ headers, json: { data: { ...spent, limit_remaining: 1.9 } } }),
  );
  await page.route("/api/relay/usage", (route) =>
    route.fulfill({ json: { tokens: { used: 74_000, daily: 80_000 }, pictures: null } }),
  );
}

for (const [size, viewport] of Object.entries(sizes)) {
  test(`each service shows how much is used, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await useSome(page);
    const problems = await openPage(page, [offered]);
    const line = (name: string) => page.getByRole("button", { name, exact: true });
    await expect(line("RedPill 54% left")).toBeVisible();
    await expect(line("OpenRouter $1.90 left")).toBeVisible();
    await expect(line("Arli AI 57 replies")).toBeVisible();
    await expect(line("Your daily limit 7% left")).toBeVisible();
    await expect(line("House model 27 replies")).toBeVisible();
    await expectAccessible(page);
    const picture = async (name: string) => {
      const folder = process.env.USAGE_PICTURES;
      if (folder) await page.screenshot({ path: `${folder}/${name}-${size}.png`, fullPage: true });
    };
    await picture("closed");
    await line("RedPill 54% left").click();
    await expect(page.getByRole("article", { name: "RedPill" })).toContainText("237 replies in 7 days");
    await line("Arli AI 57 replies").click();
    await expect(page.getByText("The service doesn’t say how much is left.")).toBeVisible();
    await line("Your daily limit 7% left").click();
    await expect(page.getByText("Whoever runs it could look that up.")).toBeVisible();
    await line("House model 27 replies").click();
    await expect(page.getByRole("button", { name: "How it writes: House model" })).toBeVisible();
    await expectAccessible(page);
    await picture("open");
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(wide).toBeLessThanOrEqual(viewport.width);
    expect(problems).toEqual([]);
  });
}

test("a picture program that writes things down is told apart", async ({ page }) => {
  await openPage(page);
  await page.getByRole("button", { name: "Add a service" }).click();
  await page.getByLabel("Service", { exact: true }).selectOption("AUTOMATIC1111");
  await expect(page.getByText(`--cors-allow-origins=${welcome}`)).toBeVisible();
  await page.getByLabel("Address").fill(address);
  await page.getByRole("button", { name: "Connect" }).click();
  const service = page.getByRole("article", { name: "AUTOMATIC1111" });
  await service.getByRole("button", { name: "Test" }).click();
  await expect(service).toContainText("writes down what you ask it for");
  notes = false;
  await service.getByRole("button", { name: "Test" }).click();
  await expect(service).toContainText("can be asked for a picture");

  await service.getByRole("button", { name: "Set up" }).click();
  await service.getByLabel("Size it was made for").selectOption("512");
  await service.getByLabel("Steps").fill("400");
  await service.getByLabel("Steps").press("Tab");
  await expect(service.getByLabel("Steps")).toHaveValue("150");
  await expectAccessible(page);
  await page.reload();
  await service.getByRole("button", { name: "AUTOMATIC1111" }).click();
  await service.getByRole("button", { name: "Set up" }).click();
  await expect(service.getByLabel("Size it was made for")).toHaveValue("512");
  await expect(service.getByLabel("Steps")).toHaveValue("150");
  // It writes nothing, so it is no default for stories.
  await expect(page.getByRole("combobox", { name: "Writes the story" })).toHaveCount(0);
});

test("ComfyUI is set up with a workflow and sends its picture over a socket", async ({ page }) => {
  comfy.listen(server);
  const problems = await openPage(page);
  await page.getByRole("button", { name: "Add a service" }).click();
  await page.getByLabel("Service", { exact: true }).selectOption("ComfyUI");
  await expect(page.getByText(`--enable-cors-header ${welcome}`)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Key" })).toHaveCount(0);
  await page.getByLabel("Address").fill(address);
  await page.getByRole("button", { name: "Connect" }).click();
  const service = page.getByRole("article", { name: "ComfyUI" });
  await service.getByRole("button", { name: "Test" }).click();
  await expect(service).toContainText("Now paste a workflow");

  await service.getByRole("button", { name: "Set up" }).click();
  const workflow = service.getByLabel("Workflow", { exact: true });
  await workflow.fill('{"nodes":[],"links":[]}');
  await workflow.blur();
  await expect(service).toContainText("This cannot be used");
  await workflow.fill(WORKFLOW);
  await workflow.blur();
  const goes = service.getByLabel("The description goes to");
  await expect(goes.locator("option:checked")).toHaveText("Good: text (a cat)");
  await expect(service.getByLabel("What to leave out goes to").locator("option:checked")).toHaveText(
    "Bad: text (blur)",
  );
  await service.getByLabel("Seed").selectOption("As in the workflow");
  await expectAccessible(page);
  await page.reload();
  await service.getByRole("button", { name: "ComfyUI" }).click();
  await service.getByRole("button", { name: "Set up" }).click();
  await expect(goes.locator("option:checked")).toHaveText("Good: text (a cat)");
  await expect(service.getByLabel("Seed").locator("option:checked")).toHaveText("As in the workflow");
  expect(problems).toEqual([]);

  // The policy of the page lets the socket through.
  const saved = await page.evaluate(() => sessionStorage.getItem("records")!);
  const made = (stay: boolean) =>
    page.evaluate(
      async ([saved, stay]) => {
        const items = JSON.parse(saved as string) as [string, { content: { models?: object[] } }][];
        const mine = items.map(([, { content }]) => content).find(({ models }) => models) as never as {
          id: string;
          models: { picture_setup: object }[];
        };
        const own = { ...mine, model: "workflow", picture_setup: mine.models[0]!.picture_setup };
        const picture = { description: "A lamp", shape: "wide" } as const;
        const asked = window.ai.makePicture({ own } as never, picture, [{ own: mine.id }]);
        return stay ? [(await asked).type, (await asked).size] : [];
      },
      [saved, stay] as const,
    );
  expect(await made(true)).toEqual(["image/png", DOT.length]);
  await expect.poll(() => comfy.history.size).toBe(0);

  // Closing the page stops a job.
  comfy.mood = "hangs";
  await made(false);
  await expect.poll(() => comfy.running).toBeDefined();
  await page.goto("about:blank");
  await expect.poll(() => comfy.running).toBeUndefined();
});

test("a key stays with the address it was entered for", async ({ page }) => {
  const heard: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(address)) heard.push(JSON.stringify([request.url(), request.headers()]));
  });
  models = [{ id: "small" }];
  await openPage(page);
  await page.getByRole("button", { name: "Add a service" }).click();
  await page.getByLabel("Service", { exact: true }).selectOption("other");
  await page.getByLabel("Address").fill(address);
  await page.getByRole("textbox", { name: "Key" }).fill("sk-walrus");
  await page.getByRole("button", { name: "Connect" }).click();

  // The only model is picked by itself.
  const service = page.getByRole("article", { name: new URL(address).host });
  await expect(service.getByRole("button", { name: "Test small" })).toBeVisible();
  await service.getByRole("button", { name: "Change" }).click();
  await service.getByLabel("Name").fill("Attic");
  await service.getByRole("button", { name: "Connect" }).click();
  const attic = page.getByRole("article", { name: "Attic" });
  await expect(attic).toBeVisible();
  expect([...keys]).toEqual(["Bearer sk-walrus"]);

  await attic.getByRole("button", { name: "Change" }).click();
  await attic.getByLabel("Address").fill("http://127.0.0.1:9/v1");
  await attic.getByRole("button", { name: "Connect" }).click();
  await expect(attic).toContainText("counts as another service");
  await expect(attic).toContainText("enter its key again");
  expect(heard.join()).not.toContain("walrus");
});

test("the page says what to do when a service does not answer", async ({ page }) => {
  await openPage(page, [offered]);
  await expect(page.getByRole("combobox", { name: "Writes the story" }).locator("option:checked")).toHaveText(
    "House model, Home server, explicit stories allowed",
  );
  welcome = "http://somewhere-else.example";
  await add(page);
  await expect(page.getByRole("alert").filter({ hasText: "OLLAMA_ORIGINS" })).toContainText(
    "http://localhost:8092",
  );
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save anyway" }).click();
  const service = page.getByRole("article", { name: "Ollama" });
  await service.getByLabel("Name of the model").fill("small");
  await service.getByRole("button", { name: "Add", exact: true }).click();
  await expect(service.getByRole("button", { name: "Test small" })).toBeVisible();
});
