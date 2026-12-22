import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

const HOME = "http://localhost:8094";
test.use({ baseURL: HOME, contextOptions: { reducedMotion: "reduce" } });

type Request = { model: string; messages: { role: string; content: string }[] };

/** A pretend AI service on this computer. */
let server: Server;
let asked: Request[];
let answer: { status: number; text: string; end: string; after?: Promise<void> };

test.beforeEach(async () => {
  asked = [];
  answer = { status: 200, text: "A short new text.", end: "stop" };
  server = createServer(async (request, response) => {
    response.setHeader("access-control-allow-origin", HOME);
    if (request.method === "OPTIONS") {
      response.setHeader(
        "access-control-allow-headers",
        request.headers["access-control-request-headers"] ?? "",
      );
      response.writeHead(204).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    asked.push(JSON.parse(Buffer.concat(chunks).toString()) as Request);
    await answer.after;
    if (answer.status !== 200) {
      response.writeHead(answer.status).end("{}");
      return;
    }
    const event = (content: object) => response.write(`data: ${JSON.stringify(content)}\n\n`);
    event({ choices: [{ delta: { content: answer.text } }] });
    event({ choices: [{ delta: {}, finish_reason: answer.end }] });
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

test.afterEach(() => {
  server.closeAllConnections();
  server.close();
});

/** Opens Marta's page in a new story, with the pretend AI added first. */
async function open(page: Page, withAi = true) {
  await join(page, someone(), "e2e-story-data");
  if (withAi) {
    const { port } = server.address() as AddressInfo;
    const address = page.getByRole("textbox", { name: "Address of an AI" });
    await address.fill(`http://127.0.0.1:${port}/v1`);
    await button(page, "Add the AI").click();
    await expect(address).toHaveValue("");
  }
  await button(page, "Write a story").click();
  await marta(page).click();
}
const marta = (page: Page) =>
  page.locator("button[data-row]").filter({ hasText: "Marta Quill" }).first();
const sections = (page: Page) => page.getByRole("list", { name: "Sections" }).first();
const first = (page: Page) => sections(page).getByRole("region").first();
const text = (page: Page) => first(page).getByRole("textbox", { name: /, text$/ });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Which AI may help?" });

test("an AI writes a section again once the user lets it read the story", async ({ page }) => {
  await open(page);
  const before = await text(page).inputValue();
  // A note of the user's own, which no AI may read.
  await button(page, "Add a section").first().click();
  const note = sections(page).getByRole("region").last();
  await note.getByRole("textbox", { name: "Section name" }).fill("To do");
  await sections(page).getByRole("textbox", { name: "To do, text" }).fill("PRIVATE");
  await sections(page).getByRole("region").last().getByLabel("Read by").selectOption("nobody");

  await first(page).getByRole("button", { name: "Adjust with AI" }).click();
  await expect(first(page).getByText("Goes to Small One at The Attic.")).toBeVisible();
  await first(page).getByRole("button", { name: "Shorter" }).click();
  await expect(dialog(page)).toContainText("The Attic will be able to read this story and its chat.");
  await dialog(page).getByRole("button", { name: "Not now" }).click();
  await expect(dialog(page)).toBeHidden();
  expect(asked).toHaveLength(0);
  await expect(text(page)).toHaveValue(before);

  await first(page).getByRole("button", { name: "Shorter" }).click();
  await dialog(page).getByLabel("AI model").selectOption({ label: "Large One, The Attic" });
  await dialog(page).getByRole("button", { name: "Let it read" }).click();
  const proposal = first(page).getByRole("group", { name: /^New wording/ });
  await expect(proposal).toContainText("A short new text.");
  await expect(text(page)).toHaveValue(before);
  expect(asked).toHaveLength(1);
  expect(asked[0]!.model).toBe("large");
  const sent = JSON.stringify(asked[0]);
  expect(sent).toContain(JSON.stringify(before).slice(1, -1));
  expect(sent).toContain("The wish: Shorter");
  expect(sent).not.toContain("PRIVATE");

  await proposal.getByRole("button", { name: "Keep" }).click();
  await expect(text(page)).toHaveValue("A short new text.");
  await first(page).getByRole("button", { name: /^Undo/ }).click();
  await expect(text(page)).toHaveValue(before);

  // The story remembers who may read it.
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.reload();
  await marta(page).click();
  await first(page).getByRole("button", { name: "Adjust with AI" }).click();
  await first(page).getByRole("button", { name: "Darker" }).click();
  await expect(proposal).toBeVisible();
  expect(asked).toHaveLength(2);
});

test("the page says why the AI gave no text, and keeps yours", async ({ page }) => {
  await open(page);
  const before = await text(page).inputValue();
  await first(page).getByRole("button", { name: "Adjust with AI" }).click();
  answer.status = 401;
  await first(page).getByRole("button", { name: "Shorter" }).click();
  await dialog(page).getByRole("button", { name: "Let it read" }).click();
  await expect(first(page).getByText("did not accept the key")).toBeVisible();
  answer = { status: 200, text: "Half a", end: "length" };
  await first(page).getByRole("button", { name: "Shorter" }).click();
  await expect(first(page).getByText("stopped before it was done")).toBeVisible();
  answer = { status: 200, text: " ", end: "stop" };
  await first(page).getByRole("button", { name: "Shorter" }).click();
  await expect(first(page).getByText("sent back nothing to use")).toBeVisible();
  await expect(text(page)).toHaveValue(before);
});

test("a text written for other readers is not offered", async ({ page }) => {
  await open(page);
  const before = await text(page).inputValue();
  let goOn = () => {};
  answer.after = new Promise((resolve) => (goOn = resolve));
  await first(page).getByRole("button", { name: "Adjust with AI" }).click();
  await first(page).getByRole("button", { name: "Shorter" }).click();
  await dialog(page).getByRole("button", { name: "Let it read" }).click();
  await expect.poll(() => asked.length).toBe(1);
  await first(page).getByLabel("Read by").selectOption("narrator");
  goOn();
  await expect(first(page).getByText("Writing…")).toHaveCount(0);
  await expect(first(page).getByRole("group", { name: /^New wording/ })).toHaveCount(0);
  await expect(text(page)).toHaveValue(before);
});

test("without an AI the page says where to choose one", async ({ page }) => {
  await open(page, false);
  await first(page).getByRole("button", { name: "Adjust with AI" }).click();
  await expect(first(page).getByRole("link", { name: "Choose one" })).toHaveAttribute(
    "href",
    "#/services",
  );
  await first(page).getByRole("button", { name: "Shorter" }).click();
  await expect(first(page).getByText("Choose an AI in the settings first.")).toBeVisible();
});

for (const [name, size] of Object.entries(sizes)) {
  test(`asking is easy to use: ${name}`, async ({ page }) => {
    const picture = async (of: string) => {
      if (process.env.PICTURES) {
        await page.screenshot({ path: `${process.env.PICTURES}/${of}-${name}.png` });
      }
    };
    await page.setViewportSize(size);
    await open(page);
    await first(page).getByRole("button", { name: "Adjust with AI" }).click();
    await expect(first(page).getByText("Goes to Small One")).toBeVisible();
    await expectAccessible(page);
    await picture("ask");
    await first(page).getByRole("button", { name: "Use another" }).click();
    await expect(dialog(page)).toBeVisible();
    await expectAccessible(page);
    await picture("which-ai");
  });
}

test("a story, its narrator and a character each get an AI model", async ({ page }) => {
  await open(page);
  const speaks = page.getByLabel("Speaks through");
  const its = page.getByLabel("AI model of this story");
  const label = (field: Locator) => field.evaluate((one: HTMLSelectElement) => one.selectedOptions[0]!.label);
  expect(await label(speaks)).toBe("Your usual one: Small One");
  await speaks.selectOption({ label: "Large One, The Attic" });
  await expect(page.getByText("The Attic has not read anything of this story yet.")).toBeVisible();
  await expectAccessible(page);
  await page.locator('[data-part="people"]').getByRole("button", { name: /^Undo/ }).click();
  expect(await label(speaks)).toBe("Your usual one: Small One");

  await its.selectOption({ label: "Large One, The Attic" });
  await expect.poll(() => label(speaks)).toBe("As the story: Large One");
  const narrator = page.getByLabel("The narrator writes with");
  expect(await label(narrator)).toBe("As the story: Large One");
  await narrator.selectOption({ label: "Small One, The Attic" });
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect.poll(() => label(its)).toBe("Large One, The Attic");
  await expect.poll(() => label(narrator)).toBe("Small One, The Attic");
  // Picking a model sends nothing to it.
  expect(asked).toHaveLength(0);

  await page.getByRole("radio", { name: "The narrator plays everyone" }).check();
  await marta(page).click();
  await expect(page.getByText("so its AI writes for them too")).toBeVisible();
});
