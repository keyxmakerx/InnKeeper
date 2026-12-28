import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { button, heading, join } from "./account/people";
import { beside } from "./chat/line";
import { PretendService, say } from "./chat/service";
import { expectAccessible, sizes } from "./gallery/checks";

// A chat from another program becomes a story, and a story becomes a text.
test.use({
  actionTimeout: 10_000,
  contextOptions: { reducedMotion: "reduce" },
  deviceScaleFactor: process.env.PICTURES ? 2 : 1,
});

let service: PretendService;
test.beforeEach(async () => void (service = await PretendService.start()));
test.afterEach(() => service.stop());

const CHAT = resolve(import.meta.dirname, "../../crates/inn-engine/tests/fixtures/chat.jsonl");

async function look(page: Page, name: string) {
  for (const [size, viewport] of Object.entries(sizes)) {
    await page.setViewportSize(viewport);
    await expectAccessible(page);
    for (const colorScheme of process.env.PICTURES ? (["light", "dark"] as const) : []) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
    }
  }
}

async function addService(page: Page) {
  await page.getByRole("main").getByRole("link", { name: "AI services" }).click();
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await page.getByLabel("Address").fill(`${service.address}/v1`);
  await button(page, "Connect").click();
  await page.getByRole("checkbox", { name: "small-lantern" }).check();
  await page.getByRole("link", { name: "Home", exact: true }).click();
}

const openBring = (page: Page) =>
  page.getByRole("main").getByRole("link", { name: "Bring in a chat from SillyTavern" }).click();

test("a chat comes in, goes on here, and goes out as a text", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.url().startsWith(service.address)) return;
    sent.push(request.url() + (request.postDataBuffer()?.toString("latin1") ?? ""));
  });
  await join(page);
  await addService(page);
  await openBring(page);
  await expect(heading(page, "Bring in a chat")).toBeVisible();
  await look(page, "bring-empty");

  const file = page.locator("input[type=file]");
  await file.setInputFiles({ name: "notes.jsonl", mimeType: "", buffer: Buffer.from("Only notes.") });
  await expect(page.getByText("There is no chat in this file.")).toBeVisible();
  await file.setInputFiles(CHAT);
  await expect(page.getByText("6 messages", { exact: true })).toBeVisible();
  await expect(page.getByText("2 messages hidden from the AI, which stay hidden")).toBeVisible();
  await page.getByLabel("Teodor").selectOption("The narrator");
  await page.getByLabel("Take the note along").check();
  await page.getByLabel("Name of the story").fill("The tape measure");
  await look(page, "bring-found");
  await button(page, "Make it a story").click();

  const box = page.getByRole("textbox", { name: /^Your message/ });
  await expect(box).toBeVisible();
  // Long enough for whatever reads a story by itself to begin.
  await page.waitForTimeout(1500);
  expect(service.asked).toEqual([]);

  service.answers = [say("“Two metres,” says Ilse.")];
  await box.fill("How long is it?");
  await button(page, "Send").click();
  await button(page, "Allow for this story").click();
  await expect(page.getByText("“Two metres,” says Ilse.")).toBeVisible();
  await expect(button(page, "Stop")).toHaveCount(0);
  const asked = JSON.stringify(service.asked[0]!.messages);
  expect(asked).toContain("Hold this end of the tape.");
  expect(asked).toContain("It is late.");
  expect(asked).not.toMatch(/umbrella|Hidden from the AI|He offers food/);

  await beside(page, "What is remembered");
  await expect(page.getByText("Memory begins after the chat you brought in")).toBeVisible();
  await look(page, "bring-memory");
  await page.keyboard.press("Escape");

  await page.goto("/#/");
  await button(page, "Change The tape measure").click();
  await button(page, "Save as text").click();
  await look(page, "save-as-text");
  const save = async () => {
    const waiting = page.waitForEvent("download");
    await button(page, "Save the file").click();
    const download = await waiting;
    return { name: download.suggestedFilename(), text: await readFile(await download.path(), "utf8") };
  };
  const plain = await save();
  // She answered herself, and not a narrator for her.
  expect(plain).toEqual({
    name: "The tape measure.txt",
    text:
      "The tape measure\n\nWith Ilse, Sam\n\nIlse:\n\"Hold this end of the tape.\"\n\nSam:\nHello, both.\n\n" +
      "Narrator:\n\"Rolls, anyone?\"\n\nNarrator:\nThe rain stops.\n\nSam:\nHow long is it?\n\n" +
      "Ilse:\n“Two metres,” says Ilse.\n",
  });
  await page.getByRole("radio", { name: "Markdown" }).check();
  await page.getByLabel("With messages hidden from the AI").check();
  const { name, text } = await save();
  expect(name).toBe("The tape measure.md");
  expect(text).toContain("**Narrator** (hidden from the AI)\n\nRemember the umbrella.");

  // With characters that locked text never has, or chance could spell a word.
  expect(sent.join()).not.toMatch(/tape measure|Hold this|umbrella|chat\.jsonl/);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/tape|Ilse/);
});

test("a long chat from a file says that the Scribe has not read it, and leads to where it can", async ({ page }) => {
  await join(page);
  await addService(page);
  await openBring(page);
  const lines = Array.from({ length: 120 }, (_, at) =>
    JSON.stringify({ name: at % 2 ? "Sam" : "Ilse", is_user: at % 2 === 1, mes: `Line ${at}. ${"The rain goes on. ".repeat(40)}` }),
  );
  await page.locator("input[type=file]").setInputFiles({ name: "long.jsonl", mimeType: "", buffer: Buffer.from(lines.join("\n")) });
  await button(page, "Make it a story").click();
  service.answers = [say("“Still raining,” says Ilse.")];
  await page.getByRole("textbox", { name: /^Your message/ }).fill("How is the weather?");
  await button(page, "Send").click();
  await button(page, "Allow for this story").click();
  await expect(page.getByText("“Still raining,” says Ilse.")).toBeVisible();
  expect(JSON.stringify(service.asked[0]!.messages)).not.toContain("Line 0.");
  const note = page.getByText("has not read the part that came from a file");
  await expect(note).toBeVisible();
  await expectAccessible(page);
  await button(page, "Have it read").click();
  await expect(page.getByRole("dialog", { name: "What is remembered" }).getByRole("button", { name: "Read the old part too" })).toBeVisible();
  await page.keyboard.press("Escape");
  await button(page, "All right").click();
  await expect(note).toHaveCount(0);
});

test("a chat of 20,000 lines", async ({ page }) => {
  test.setTimeout(240_000);
  await join(page);
  await openBring(page);
  const lines = Array.from({ length: 20_000 }, (_, at) =>
    JSON.stringify({ name: at % 2 ? "Sam" : "Ilse", is_user: at % 2 === 1, mes: `Line ${at}. ${"The rain goes on. ".repeat(20)}` }),
  );
  let from = Date.now();
  const took = (what: string) => {
    console.log(`${what}: ${Date.now() - from} ms`);
    from = Date.now();
  };
  await page.locator("input[type=file]").setInputFiles({ name: "long.jsonl", mimeType: "", buffer: Buffer.from(lines.join("\n")) });
  await expect(page.getByText(/^20.000 messages$/)).toBeVisible({ timeout: 60_000 });
  took("read");
  await button(page, "Make it a story").click();
  await expect(page.getByText("Line 19999.")).toBeVisible({ timeout: 180_000 });
  took("made and opened");
  await page.goto("/#/");
  await button(page, "Change Ilse").click();
  await button(page, "Save as text").click();
  const waiting = page.waitForEvent("download", { timeout: 60_000 });
  await button(page, "Save the file").click();
  const text = await readFile(await (await waiting).path(), "utf8");
  expect(text.match(/Line \d+\./g)).toHaveLength(20_000);
  took("saved as text");
});
