import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import {
  button,
  heading,
  join,
  leave,
  openSecurity,
  PASSWORD,
  pretendDevice,
  press,
  signIn,
} from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

// Saving everything to a file, and bringing it back.
test.use({ actionTimeout: 10_000, contextOptions: { reducedMotion: "reduce" } });

const ROW = "Save everything to a file";

async function openServices(page: Page) {
  const main = page.getByRole("navigation", { name: "Main" });
  await main.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("main").getByRole("link", { name: "AI services" }).click();
}

async function addService(page: Page) {
  await openServices(page);
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await page.getByLabel("Address").fill("http://127.0.0.1:9/v1");
  await button(page, "Connect").click();
  await button(page, "Save anyway").click();
  await expect(page.getByRole("article", { name: "Ollama" })).toBeVisible();
}

const looksRight = async (page: Page) => {
  for (const viewport of Object.values(sizes)) {
    await page.setViewportSize(viewport);
    await expectAccessible(page);
  }
};

async function saveFile(page: Page, path: string) {
  const waiting = page.waitForEvent("download");
  await page.getByRole("link", { name: "Save the file" }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toMatch(/^innkeeper-\d{4}-\d\d-\d\d\.innkeeper$/);
  await download.saveAs(path);
}

test("a copy opens in another account with the password from then", async ({ browser }, info) => {
  const page = await (await browser.newContext()).newPage();
  await join(page);
  await addService(page);
  await openSecurity(page);
  await press(page, ROW);
  await looksRight(page);
  await button(page, "Save a copy").click();
  await page.getByLabel("Your password now", { exact: true }).fill("not my password at all");
  await button(page, "Put my copy together").click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await button(page, "Put my copy together").click();
  await expect(page.getByText("Your copy is ready.")).toBeVisible();
  await expect(page.getByText("your password or your recovery code of today")).toBeVisible();
  await looksRight(page);
  const file = info.outputPath("mine.innkeeper");
  await saveFile(page, file);

  const other = await (await browser.newContext()).newPage();
  await join(other);
  await openSecurity(other);
  await press(other, ROW);
  await button(other, "Bring one back").click();
  await looksRight(other);
  const choose = other.getByLabel("Choose your file");
  await choose.setInputFiles({ name: "x.innkeeper", mimeType: "", buffer: Buffer.from("a picture") });
  await expect(other.getByText("This is not a copy from InnKeeper")).toBeVisible();
  await choose.setInputFiles(file);
  await other.getByLabel("Your recovery code").fill("AAAA");
  await button(other, "Open").click();
  await expect(other.getByRole("alert").first()).toBeVisible();
  await button(other, "Use the password from the day you saved it").click();
  const secret = other.getByLabel("Your password from the day you saved it", { exact: true });
  await expect(secret).toHaveAttribute("autocomplete", "new-password");
  await secret.fill("something else entirely here");
  await button(other, "Open").click();
  await expect(other.getByText("That is not the password")).toBeVisible();
  await secret.fill(PASSWORD);
  await button(other, "Open").click();
  await expect(other.getByText("It opens.")).toBeVisible();
  await expect(other.getByText("This file is not whole")).toHaveCount(0);
  await expect(other.getByRole("listitem").filter({ hasText: "Ollama" })).toContainText("127.0.0.1:9");
  await looksRight(other);
  await other.getByLabel("These are all mine").check();
  await button(other, "Bring it back").click();
  await expect(other.getByText("It is back.")).toBeVisible();
  await looksRight(other);
  await button(other, "Done").click();
  await openServices(other);
  await expect(other.getByRole("article", { name: "Ollama" })).toBeVisible();
});

test("a file made with a passkey opens with the code, and a cut one says so", async ({
  page,
}, info) => {
  await pretendDevice(page);
  const { email, code } = await join(page);
  await openSecurity(page);
  await button(page, "Add a passkey").click();
  await page.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
  await button(page, "Make a passkey").click();
  await button(page, "Try the passkey").click();
  await expect(page.getByText("Your passkey is ready")).toBeVisible();
  await leave(page, "Sign out");
  await expect(heading(page, "Sign in")).toBeVisible();
  await signIn(page, email);
  await openSecurity(page);
  await press(page, ROW);
  await button(page, "Save a copy").click();
  await button(page, "Use a passkey instead").click();
  await expect(page.getByText("only your recovery code opens the file")).toBeVisible();
  await button(page, "Put my copy together").click();
  await expect(page.getByText("It opens with your recovery code of today")).toBeVisible();
  const file = info.outputPath("mine.innkeeper");
  await saveFile(page, file);
  await button(page, "Done").click();

  const whole = await readFile(file);
  await press(page, ROW);
  await button(page, "Bring one back").click();
  await page.getByLabel("Choose your file").setInputFiles({
    name: "cut.innkeeper",
    mimeType: "application/octet-stream",
    buffer: whole.subarray(0, whole.length - 20),
  });
  await expect(button(page, "Use the password from the day you saved it")).toHaveCount(0);
  await page.getByLabel("Your recovery code").fill(code);
  await button(page, "Open").click();
  await expect(page.getByText("This file is not whole")).toBeVisible();
  await button(page, "Bring it back").click();
  await expect(page.getByText("were here already").or(page.getByText("0 entries"))).toBeVisible();
});
