import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import type {} from "./ai/main";

// What only a real browser shows: the content policy, and the rules for calls
// from a page to another address.
test.use({ baseURL: "http://localhost:8092" });

let server: Server;
let address: string;
let welcome: string;

test.beforeEach(async () => {
  welcome = "http://localhost:8092";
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

test("a refusal by the browser is told apart from silence", async ({ page }) => {
  expect(await ask(page, "https://not-allowed.example/v1")).toBe("address_not_allowed");
  expect(await ask(page, "http://127.0.0.1:9/v1")).toBe("local_silent");
  welcome = "http://somewhere-else.example";
  expect(await ask(page, address)).toBe("local_silent");
});
