import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { button, join, openDatabase, password, someone } from "./account/people";
import { cutOff, expectAccessible, sizes } from "./gallery/checks";

// The server of the story tests.
test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const fixture = (name: string) =>
  resolve(import.meta.dirname, "../../crates/inn-engine/tests/fixtures", name);
/** A full collection has more than 1,100 records, and a slow machine takes some seconds for them. */
const SLOW = 15_000;
const dialog = (page: Page) => page.getByRole("dialog");
const list = (page: Page, name: string) => page.getByRole("list", { name, exact: true });

async function collection(page: Page, crowded = false) {
  await join(page, someone(), "e2e-story-data");
  if (crowded) await button(page, "Fill the collection").click();
  else await page.goto("/#/collection");
  await expect(page.getByRole("heading", { name: "Yours", exact: true })).toBeVisible();
}

async function bringIn(page: Page, ...files: Parameters<Page["setInputFiles"]>[1][]) {
  await page.locator("input[type=file]").setInputFiles(files.flat() as string[]);
  await expect(dialog(page).getByText(/brought in\.$/)).toBeVisible();
}

const text = (name: string, content: object | string) => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(typeof content === "string" ? content : JSON.stringify(content)),
});

const wren = {
  name: "Wren",
  description: "Keeps the lamps.\u{e0041} <b>Loud</b> <img src=x onerror=alert(1)>",
  personality: "Calm",
  scenario: "",
  first_mes: "Come in!",
  mes_example: "",
};

test("a card is brought in, looked at, saved as a file and brought in again", async ({ page }) => {
  await collection(page);
  await expect(page.getByText("No characters yet.")).toBeVisible();
  await page.locator("input[type=file]").setInputFiles(
    [text("wren.json", wren), text("notes.json", "{}")] as never,
  );
  await expect(dialog(page)).toContainText("1 of 2 files brought in.");
  await expect(dialog(page)).toContainText("It holds neither a character nor a lorebook.");
  await expect(dialog(page)).toContainText("characters that nobody can see");
  await button(page, "Done").click();

  // Nobody chose a colour for Wren, and the stage would show none either.
  await expect(list(page, "Characters").locator(".voice-gray")).toHaveText("W");
  await list(page, "Characters").getByRole("button", { name: "Wren" }).click();
  // Never as HTML, and with what nobody can see.
  await expect(dialog(page)).toContainText("Keeps the lamps.[U+E0041] <b>Loud</b> <img src=x");
  await expect(dialog(page).locator("b, img")).toHaveCount(0);
  await expect(dialog(page)).toContainText("Only this character and the narrator");
  await button(page, "Share, save or delete").click();
  await button(page, "Save as a file").click();
  const download = page.waitForEvent("download");
  await button(page, "Save the file").click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Wren.json");
  await expect(dialog(page)).toHaveCount(0);
  await expect(list(page, "Characters").getByRole("button", { name: "Wren" })).toBeFocused();

  await bringIn(page, text("again.json", readFileSync(await file.path(), "utf8")) as never);
  await button(page, "Done").click();
  await expect(page.getByText("2 in all")).toBeVisible();

});

test("a lorebook is brought in, filtered and deleted with its lore", async ({ page }) => {
  await collection(page);
  await bringIn(page, fixture("world_info.json"));
  await button(page, "Done").click();
  await page.getByRole("radio", { name: "Lore" }).check();
  const rows = list(page, "Lore").getByRole("button");
  await expect(rows.first()).toBeVisible();
  await page.getByRole("combobox", { name: "Lorebook" }).selectOption({ index: 1 });
  await button(page, "Open the lorebook").click();
  await button(page, "Share, save or delete").click();
  await button(page, "Delete").click();
  await expect(dialog(page)).toContainText("No story uses it.");
  await button(page, "Back").click();
  await button(page, "Delete").click();
  await button(page, "Delete for good").click();
  await expect(rows).toHaveCount(0);
  await expect(page.getByText("No lore yet.")).toBeVisible();
});

/** Whether the server has this record and this browser knows it. Without the second,
 * the browser takes what the server alters for a change made in another place. */
async function hasArrived(page: Page, id: string): Promise<boolean> {
  return page.evaluate(async (id) => {
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    for (const { name } of await indexedDB.databases()) {
      if (!name?.startsWith("innkeeper-records")) continue;
      const db = await done(indexedDB.open(name));
      const records = db.transaction(["confirmed", "pending"]);
      const [confirmed, pending] = await Promise.all(
        ["confirmed", "pending"].map((store) => done(records.objectStore(store).count(id))),
      );
      db.close();
      if (confirmed === 1 && pending === 0) return true;
    }
    return false;
  }, id);
}

/** The server gives out this record altered, as one that was damaged on its disk. */
async function damage(page: Page, id: string) {
  await expect.poll(() => hasArrived(page, id), { timeout: SLOW }).toBe(true);
  const database = openDatabase("e2e-story-data");
  const record = Buffer.from(id.replaceAll("-", ""), "hex");
  const { user_id, blob } = database
    .prepare("SELECT user_id, blob FROM records WHERE id = ?")
    .get(record) as { user_id: Uint8Array; blob: Uint8Array };
  blob[blob.length - 1]! ^= 1;
  database
    .prepare(
      `UPDATE records SET blob = ?, version = version + 1,
       seq = (SELECT MAX(seq) + 1 FROM records WHERE user_id = ?) WHERE user_id = ? AND id = ?`,
    )
    .run(blob, user_id, user_id, record);
  database.close();
}

test("nothing is deleted before the person knows which story does not open", async ({ page }) => {
  await collection(page, true);
  await page.goto("/#/");
  const link = page.getByRole("main").getByRole("listitem").getByRole("link", { name: /Not played yet/ });
  await damage(page, (await link.getAttribute("href"))!.split("/").at(-1)!);
  await page.goto("/#/collection");
  await page.reload();
  await page.getByRole("searchbox").fill("marta");
  const marta = list(page, "Characters").getByRole("button", { name: "Marta Quill" });
  await marta.click();
  await button(page, "Share, save or delete").click();
  // The altered record arrives a little later.
  await expect(async () => {
    await button(page, "Delete").click();
    const seen = dialog(page).getByText(/does not open completely on this device/);
    try {
      await expect(seen).toBeVisible({ timeout: 1000 });
    } catch (error) {
      await button(page, "Back").click();
      throw error;
    }
  }).toPass();
  await expect(button(page, "Delete for good")).toHaveCount(0);
  await expect(button(page, "Keep it")).toBeFocused();
  await expect(dialog(page)).toContainText("that story loses Marta Quill for good");
  for (const viewport of Object.values(sizes)) {
    await page.setViewportSize(viewport);
    await expectAccessible(page);
    expect(await cutOff(page)).toEqual([]);
  }
  await button(page, "Keep it").click();
  await button(page, "Delete").click();
  await button(page, "Delete it all the same").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(marta).toHaveCount(0);

  // An entry of lore says so after the first press, and the second half of a double press is lost.
  await page.getByRole("radio", { name: "Lore" }).check();
  await page.getByRole("searchbox").fill("room 1000");
  await list(page, "Lore").getByRole("button", { name: "Room 1000" }).click();
  await dialog(page).getByRole("link", { name: "Change" }).click();
  await button(page, "Delete this entry").click();
  const red = await button(page, "Delete for good").boundingBox();
  await button(page, "Delete for good").click();
  await expect(button(page, "Keep it")).toBeFocused();
  await expect(button(page, "Delete it all the same")).toBeDisabled();
  await page.mouse.click(red!.x + red!.width / 2, red!.y + red!.height / 2);
  await expect(button(page, "Delete it all the same")).toBeEnabled();
  await button(page, "Keep it").click();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Room 1000");
});

test("a story keeps a character that is deleted from the collection", async ({ page }) => {
  await collection(page, true);
  await page.goto("/#/");
  const link = page.getByRole("main").getByRole("listitem").getByRole("link", { name: /Not played yet/ });
  const story = `/${await link.getAttribute("href")}/write`;
  await page.goto(story);
  const people = page.locator('[data-part="people"]');
  await expect(people).toContainText("Marta Quill", { timeout: SLOW });
  await page.goto("/#/collection");
  await page.getByRole("searchbox").fill("marta");
  await list(page, "Characters").getByRole("button", { name: "Marta Quill" }).click();
  await button(page, "Share, save or delete").click();
  await button(page, "Delete").click();
  await expect(dialog(page)).toContainText("One story uses it, and keeps a copy of its own.");
  await button(page, "Delete for good").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(list(page, "Characters").getByRole("button", { name: "Marta Quill" })).toHaveCount(0);

  await page.goto(story);
  await expect(people).toContainText("Marta Quill", { timeout: SLOW });
});

test("a file takes a lorebook and sections along only as ticked", async ({ page }) => {
  await collection(page);
  const book = { name: "Harbour", entries: [{ keys: ["tide"], content: "The tide is late.", enabled: true, insertion_order: 1, extensions: {} }] };
  const data = { ...wren, description: "Keeps the lamps.", creator_notes: "", character_book: book };
  await bringIn(page, text("wren.json", { spec: "chara_card_v2", spec_version: "2.0", data }) as never);
  await button(page, "Done").click();
  const save = async (withBook: boolean) => {
    await list(page, "Characters").getByRole("button", { name: "Wren" }).click();
    await button(page, "Share, save or delete").click();
    await button(page, "Save as a file").click();
    const box = page.getByRole("checkbox", { name: "Put in their lorebook: Harbour" });
    await expect(box).toBeChecked();
    await expect(dialog(page)).toContainText("1 entry of lore");
    await box.setChecked(withBook);
    const download = page.waitForEvent("download");
    await button(page, "Save the file").click();
    return readFileSync(await (await download).path(), "utf8");
  };
  expect(await save(true)).toContain("The tide is late.");
  const alone = await save(false);
  expect(alone).toContain("Keeps the lamps.");
  expect(alone).not.toMatch(/tide|Harbour/);
});

test("a card in a picture keeps its portrait, there and back", async ({ page }) => {
  await collection(page);
  // A picture without a character in it says so.
  const plain = Buffer.from(
    await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(60, 90);
      canvas.getContext("2d")!.fillRect(0, 0, 30, 90);
      return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
    }),
  );
  const picture = (buffer: Buffer) => ({ name: "wren.png", mimeType: "image/png", buffer });
  await bringIn(page, picture(plain) as never);
  await expect(dialog(page)).toContainText("There is no character in this picture.");
  await button(page, "Done").click();

  await bringIn(page, picture(withCard(plain, wren)) as never);
  await button(page, "Done").click();
  const portrait = list(page, "Characters").locator("img");
  await expect(portrait).toHaveAttribute("src", /^blob:/);
  await list(page, "Characters").getByRole("button").click();
  await button(page, "Share, save or delete").click();
  await button(page, "Save as a file").click();
  const download = page.waitForEvent("download");
  await button(page, "Save the file").click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Wren.png");
  await bringIn(page, picture(readFileSync(await file.path())) as never);
  await expect(dialog(page)).toContainText("1 of 1 file brought in.");
  await button(page, "Done").click();
  await expect(portrait).toHaveCount(2);
});

test("without the server a card still comes in, and its picture is said to be missing", async ({ page }) => {
  await collection(page);
  await page.route("**/api/**", (route) => route.abort());
  await bringIn(page, text("wren.json", wren) as never);
  await expect(dialog(page)).toContainText("1 of 1 file brought in.");
  await button(page, "Done").click();
  await expect(list(page, "Characters").getByRole("button", { name: "Wren" })).toBeVisible();
  await expect(page.getByText("No connection.")).toBeVisible();
});

test("all five parts of the collection fit on a small phone", async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 360, height: 740 } })).newPage();
  await collection(page);
  const parts = page.getByRole("group", { name: "What to show" });
  await expect(parts.getByText("Kinds")).toBeInViewport({ ratio: 1 });
  expect(await parts.evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/collection-parts.png` });
});

test("150 characters and 1,000 entries of lore on a phone", async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: sizes.phone })).newPage();
  await collection(page, true);
  await expect(page.getByRole("radio", { name: /^Templates \(150\)$/ })).toBeVisible();
  expect(await list(page, "Characters").getByRole("button").count()).toBeLessThan(60);
  await page.getByRole("searchbox").fill("guest 77");
  await expect(page.getByText(/^1 of 15\d found$/)).toBeVisible();
  await page.getByRole("searchbox").fill("");
  await page.getByRole("radio", { name: "Lore" }).check();
  await page.getByRole("radio", { name: /^In your stories \(10\d\d\)$/ }).check();
  await page.getByRole("searchbox").fill("room 1000");
  await list(page, "Lore").getByRole("button", { name: "Room 1000" }).click();
  await expect(dialog(page).getByRole("heading", { name: "Room 1000" })).toBeVisible();
});

test("locking takes the collection off the screen", async ({ page, context }) => {
  await collection(page, true);
  const first = list(page, "Characters").getByRole("button").first();
  await first.click();
  await expect(dialog(page)).toBeVisible();
  const settings = await context.newPage();
  await settings.goto("http://localhost:8094/#/settings");
  await button(settings, "Lock").click();
  await expect(password(page)).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText("Came in from the snow.")).toHaveCount(0);
});

/** Puts a card into a PNG, as other programs do: as a text part before the end. */
function withCard(png: Buffer, card: object): Buffer {
  const content = Buffer.concat([
    Buffer.from("tEXtchara\0"),
    Buffer.from(Buffer.from(JSON.stringify(card)).toString("base64")),
  ]);
  let sum = 0xffffffff;
  for (const byte of content) {
    sum ^= byte;
    for (let bit = 0; bit < 8; bit++) sum = (sum >>> 1) ^ (sum & 1 ? 0xedb88320 : 0);
  }
  const number = (value: number) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(value >>> 0);
    return bytes;
  };
  const end = png.length - 12;
  const part = [number(content.length - 4), content, number(~sum)];
  return Buffer.concat([png.subarray(0, end), ...part, png.subarray(end)]);
}

async function lookAt(browser: Browser, size: keyof typeof sizes, colorScheme: "light" | "dark") {
  const context = await browser.newContext({
    viewport: sizes[size],
    colorScheme,
    reducedMotion: "reduce",
    deviceScaleFactor: process.env.PICTURES ? 2 : 1,
  });
  const page = await context.newPage();
  const look = async (name: string) => {
    await expectAccessible(page);
    if (process.env.PICTURES) {
      await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
    }
  };
  await collection(page, true);
  await look("characters");
  await page.getByRole("searchbox").fill("marta");
  await list(page, "Characters").getByRole("button", { name: "Marta Quill" }).click();
  await look("one-character");
  await button(page, "Share, save or delete").click();
  await button(page, "Save as a file").click();
  await look("export");
  await page.keyboard.press("Escape");
  await page.getByRole("searchbox").fill("");
  await page.getByRole("radio", { name: "Lore" }).check();
  await look("lore");
  await page.getByRole("radio", { name: "Scenes" }).check();
  await look("scenes");
  await bringIn(page, [text("wren.json", wren), text("notes.json", "{}")] as never);
  await look("results");
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
  await context.close();
}

for (const size of ["computer", "phone"] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`the collection is easy to use: ${size}, ${colorScheme}`, ({ browser }) =>
      lookAt(browser, size, colorScheme));
  }
}

test("two with the same name say where they came from, and a scene is not cut", async ({ page }) => {
  await collection(page, true);
  await bringIn(page, text("marta.json", { ...wren, name: "Marta Quill" }) as never);
  await button(page, "Done").click();
  await page.getByRole("searchbox").fill("marta quill");
  const both = list(page, "Characters").getByRole("button", { name: /^Marta Quill/ });
  await expect(both).toHaveCount(2);
  await expect(both.filter({ hasText: "From a file" })).toHaveCount(1);
  const other = both.filter({ hasText: "In “Snowed In at the Lantern”" });
  await other.click();
  await expect(dialog(page)).toContainText("In “Snowed In at the Lantern”");
  await button(page, "Close").click();

  await page.getByRole("searchbox").fill("");
  await page.getByRole("radio", { name: "Scenes" }).check();
  const card = list(page, "Scenes").getByRole("button", { name: /Snowed In/ });
  await expect(card).toContainText("Cast of 3. A mountain inn");
  for (const width of [390, 411, 640, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    const hidden = () =>
      card.evaluate((one) => {
        const row = one.closest("li")!.getBoundingClientRect();
        return one.getBoundingClientRect().bottom - row.bottom;
      });
    await expect.poll(hidden, `${width} wide`).toBeLessThanOrEqual(0);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/scenes-${width}.png` });
  }
});

test("a short list of characters leaves no empty page on a computer", async ({ page }) => {
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write a story").click();
  await expect(page).toHaveURL(/\/write$/);
  await page.goto("/#/collection");
  const scenes = page.getByRole("region", { name: "Scenes" });
  for (const look of ["velvet", "block", "ink"]) {
    await page.evaluate((look) => (document.documentElement.dataset.look = look), look);
    await expect(scenes.getByRole("button", { name: "Snowed In at the Lantern" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Whom you play" })).toBeVisible();
    expect(await cutOff(page), look).toEqual([]);
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/yours-${look}.png` });
  }
  await page.getByRole("region", { name: "Lorebooks" }).getByRole("button", { name: /^Greywether Pass/ }).click();
  await expect(dialog(page)).toContainText("Greywether Pass");
  await page.keyboard.press("Escape");
  // Whoever looks for something certain sees only that, and a phone has the parts one tap away.
  await page.getByRole("searchbox").fill("Marta");
  await expect(scenes).toHaveCount(0);
  await page.getByRole("searchbox").fill("");
  await expect(scenes).toBeVisible();
  await page.setViewportSize(sizes.phone);
  await expect(scenes).toHaveCount(0);
});
