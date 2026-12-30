import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

const HOME = "http://localhost:8094";
test.use({ baseURL: HOME, contextOptions: { reducedMotion: "reduce" } });

/** One pixel. */
const DOT =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQAAAAA3bvkkAAAACklEQVR42mNgAAAAAgAB5Sfe/AAAAABJRU5ErkJggg==";

type Request = { model: string; prompt?: string; messages: { role: string; content: string }[] };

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
    if (request.url!.endsWith("/images/generations")) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: [{ b64_json: DOT }] }));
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
const first = (page: Page) => sections(page).locator("li > section").first();
const text = (page: Page) => first(page).getByRole("textbox", { name: /, text$/ });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Which AI may help?" });

test("an AI writes a section again once the user lets it read the story", async ({ page }) => {
  await open(page);
  const before = await text(page).inputValue();
  // A note of the user's own, which no AI may read.
  await button(page, "Add a section").first().click();
  const note = sections(page).locator("li > section").last();
  await note.getByRole("textbox", { name: "Section name" }).fill("To do");
  await sections(page).getByRole("textbox", { name: "To do, text" }).fill("PRIVATE");
  await sections(page).locator("li > section").last().getByLabel("Read by").selectOption("nobody");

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
  // Leaving for this page saves first.
  await button(page, "Share privately").click();
  await expect(page.getByRole("heading", { name: "Share with one person" })).toBeVisible();
  await page.goBack();
  await expect.poll(() => label(its)).toBe("Large One, The Attic");
  await expect.poll(() => label(narrator)).toBe("Small One, The Attic");
  // Picking a model sends nothing to it.
  expect(asked).toHaveLength(0);

  await page.getByRole("radio", { name: "The narrator plays everyone" }).check();
  await marta(page).click();
  await expect(page.getByText("so its AI writes for them too")).toBeVisible();
});

const sheet = (page: Page) => page.getByRole("dialog", { name: "A picture for Marta Quill" });

test("a portrait is described, painted and kept, and the painter gets only what is shown", async ({ page }) => {
  await open(page);
  await text(page).fill("A tall woman in a grey coat. She keeps a letter for Osric.");
  await button(page, "Choose a picture").click();
  const told = sheet(page).getByRole("textbox", { name: "What The Attic is told" });
  await expect(sheet(page)).toContainText("Always added: “Anyone shown is an adult and wears clothes.");
  await button(page, "Allow and paint with The Attic").click();
  await expect(sheet(page)).toContainText("Write what the picture shows first.");
  await expectAccessible(page);

  answer.text = "Description: A woman in a grey coat, lamp light from the left.";
  // The painter would learn a name, so the page says it, and stops nothing.
  await told.fill("Marta beside Osric.");
  await expect(sheet(page)).toContainText("This names Marta Quill and Osric Vane");
  await expectAccessible(page);
  await told.fill("My own words.");
  await expect(sheet(page)).not.toContainText("This names");
  await button(page, "Describe it for me").click();
  await expect(dialog(page)).toContainText("only what everyone may read");
  await dialog(page).getByRole("button", { name: "Let it read" }).click();
  await expect(told).toHaveValue("A woman in a grey coat, lamp light from the left.");
  expect(asked).toHaveLength(1);
  // Her page speaks of Osric, and the AI that describes her does not learn the name.
  const question = asked[0]!.messages[1]!.content;
  expect(question).toContain("a letter for Person 2");
  expect(question).not.toMatch(/Osric|Marta/);
  // Marta's secret is hers, and the narrator's notes are the narrator's.
  const secrets = await page.locator("[data-open] select").evaluateAll((all: HTMLSelectElement[]) =>
    all.filter(({ value }) => ["character", "narrator", "nobody"].includes(value)).length);
  expect(secrets).toBeGreaterThan(0);
  await button(page, "Put my words back").click();
  await expect(told).toHaveValue("My own words.");
  await told.fill("A woman in a grey coat. Rain.");

  await button(page, "Paint it with The Attic").click();
  await expect(button(page, "Keep this one")).toBeVisible();
  expect(asked).toHaveLength(2);
  expect(asked[1]).toMatchObject({ model: "brush" });
  expect(asked[1]!.prompt).toMatch(/^A woman in a grey coat\. Rain\.\s+Anyone shown is an adult and wears clothes\./);
  expect(JSON.stringify(asked[1])).not.toContain("Marta");
  // A press beside it must not lose what was made.
  await page.mouse.click(4, 4);
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toBeVisible();
  await button(page, "Another").click();
  await expect(sheet(page).getByRole("button", { name: "Number 2" })).toHaveAttribute("aria-pressed", "true");
  await expectAccessible(page);
  await button(page, "Keep this one").click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.locator("[data-open] img").first()).toHaveAttribute("src", /^blob:/);
});

test("a picture is never asked to be intimate, whatever age is stated", async ({ page }) => {
  await open(page);
  const age = page.getByRole("textbox", { name: "Age" });
  await age.fill("41");
  await age.press("Tab");
  await button(page, "Choose a picture").click();
  await expect(sheet(page)).toContainText("Always added: “");
  await expect(sheet(page).getByRole("switch")).toHaveCount(0);
  await button(page, "Close").first().click();

  await page.locator('[data-part="front"]').getByRole("button", { name: /picture/i }).click();
  const front = page.getByRole("dialog", { name: "A picture for the story" });
  await expect(front.getByRole("textbox", { name: "What The Attic is told" })).toBeVisible();
  await expect(front.getByRole("switch")).toHaveCount(0);
});

test("outside of a story an AI may read until the page is left", async ({ page }) => {
  await open(page);
  const change = async () => {
    await page.goto("/#/collection");
    await page.getByRole("radio", { name: /^In your stories/ }).check();
    await page.getByRole("button", { name: "Marta Quill" }).first().click();
    await page.getByRole("dialog").getByRole("link", { name: "Change" }).click();
    await first(page).getByRole("button", { name: "Adjust with AI" }).click();
    await first(page).getByRole("button", { name: "Shorter" }).click();
    await expect(dialog(page)).toContainText(
      "The Attic will be able to read what you ask about here, until you leave this page.",
    );
  };
  await change();
  expect(asked).toHaveLength(0);
  await dialog(page).getByRole("button", { name: "Let it read" }).click();
  await expect(first(page).getByRole("group", { name: /^New wording/ })).toContainText("A short new text.");
  expect(asked).toHaveLength(1);
  // It asks again, and the story that she is in allows nothing by this.
  await change();
  expect(asked).toHaveLength(1);
});

test("a picture that fails says why, and one can be stopped", async ({ page }) => {
  await open(page);
  await button(page, "Choose a picture").click();
  await sheet(page).getByRole("textbox", { name: "What The Attic is told" }).fill("A lamp.");
  answer = { ...answer, status: 500 };
  await button(page, "Allow and paint with The Attic").click();
  await expect(sheet(page)).toContainText("The AI service could not answer.");
  let go = () => {};
  answer = { ...answer, status: 200, after: new Promise((resolve) => (go = resolve)) };
  await button(page, "Paint it with The Attic").click();
  await sheet(page).getByRole("button", { name: "Stop" }).click();
  await expect(button(page, "Paint it with The Attic")).toBeEnabled();
  go();
  await expect(button(page, "Keep this one")).toHaveCount(0);
});

for (const [name, viewport] of Object.entries(sizes)) {
  test(`painting fits: ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await open(page);
    await button(page, "Choose a picture").click();
    await sheet(page).getByRole("textbox", { name: "What The Attic is told" }).fill("A lamp.");
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/paint-${name}.png` });
    await button(page, "Allow and paint with The Attic").click();
    await expect(button(page, "Keep this one")).toBeVisible();
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/painted-${name}.png` });
  });
}
