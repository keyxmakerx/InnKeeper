import { expect, type Locator, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

/** Signs up, makes a story and begins to change its map. */
async function openMap(page: Page) {
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write a story").click();
  await expect(page.getByRole("textbox", { name: "Title" })).not.toHaveValue("");
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await button(page, "Change the map").click();
}
async function add(page: Page) {
  await button(page, "Add").click();
  await button(page, "Thing").click();
}
/** What is drawn on the map, and not in a sheet. */
const things = (page: Page) => page.locator(".hold .thing");
const picked = (page: Page, what: string) =>
  page.getByRole("group", { name: "What is picked", exact: true }).getByRole("button", { name: what });
const called = (page: Page) => page.getByRole("textbox", { name: "What is it called?" });
const undo = (page: Page) => page.locator(".tools").getByRole("button", { name: "Undo" }).click();
const saved = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true }))))
    .toBe(true);

async function drag(page: Page, from: { x: number; y: number }, by: [number, number]) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by[0], from.y + by[1], { steps: 8 });
  await page.mouse.up();
}
async function middle(thing: Locator) {
  const { x, y, width, height } = (await thing.boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
}
/** A green arrow with nothing behind it. */
async function arrow(page: Page) {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 500;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#2f7d4f";
    context.fill(new Path2D("M250 480L60 230H180V30H320V230H440z"));
    return canvas.toDataURL("image/png");
  });
  return { name: "arrow.png", mimeType: "image/png", buffer: Buffer.from(url.split(",")[1]!, "base64") };
}

test("a house in other colours stays, and all of them change with it", async ({ page }) => {
  await openMap(page);
  await add(page);
  await button(page, "House").click();
  await picked(page, "Look").click();
  await button(page, "Make it one of your own").click();
  await expect(called(page)).toHaveValue("My house");
  await page.getByRole("group", { name: "Main colour" }).getByRole("button", { name: "Water" }).click();
  await page.getByRole("group", { name: "Which part gets another colour" }).getByRole("button", { name: "Light parts" }).click();
  await page.getByRole("group", { name: "Light parts" }).getByRole("button", { name: "Stone" }).click();
  await page.getByRole("slider", { name: "Height" }).fill("200");
  await called(page).fill("Blue house");
  await button(page, "Keep it").click();
  await expect(things(page)).toHaveCount(1);
  const water = things(page).locator('path[style*="--m-water"]');
  await expect(water).toHaveCount(1);

  // One more of it, after a reload.
  await saved(page);
  await page.reload();
  await expect(water).toHaveCount(1);
  await button(page, "Change the map").click();
  await add(page);
  await button(page, "Blue house").click();
  await expect(water).toHaveCount(2);

  await add(page);
  await button(page, "Change one").click();
  await button(page, "Blue house").click();
  await expect(page.getByText("All of these on your maps change with it.")).toBeVisible();
  await page.getByRole("group", { name: "Main colour" }).getByRole("button", { name: "As usual" }).click();
  await button(page, "Keep it").click();
  await expect(water).toHaveCount(0);
  await expect(things(page)).toHaveCount(2);

  // The brush has it too.
  await button(page, "Add").click();
  await button(page, "Paint").click();
  await page.getByRole("button", { name: /^Paints/ }).click();
  await expect(page.getByRole("button", { name: /^Blue house/ })).toBeVisible();
  await button(page, "Finished painting").click();

  await add(page);
  await button(page, "Change one").click();
  await button(page, "Blue house").click();
  await button(page, "Take it away").click();
  await expect(page.getByText("Those on your maps are plain marks now.")).toBeVisible();
  await expect(things(page)).toHaveCount(2);
  await add(page);
  await expect(button(page, "Blue house")).toHaveCount(0);
  await button(page, "Close").click();
  await undo(page);
  await add(page);
  await expect(button(page, "Blue house")).toBeVisible();
});

test("shapes are put together with a finger or the keyboard, and what was begun waits", async ({ page }) => {
  await openMap(page);
  await add(page);
  await button(page, "Make your own").click();
  await page.getByRole("button", { name: /^Build it from shapes/ }).click();
  const part = (name: string) => page.getByRole("button", { name, exact: true });
  const roof = part("Roof, part 2 of 2");
  await expect(roof).toHaveAttribute("aria-pressed", "true");

  // To the side, and back with Undo.
  const before = await middle(roof);
  await drag(page, before, [50, -30]);
  const after = await middle(roof);
  expect(after.x - before.x).toBeGreaterThan(35);
  expect(before.y - after.y).toBeGreaterThan(15);
  await page.getByRole("dialog").getByRole("button", { name: "Undo" }).click();
  expect(Math.abs((await middle(roof)).x - before.x)).toBeLessThan(2);

  // Larger by its corner.
  const { x, y, width } = (await roof.boundingBox())!;
  await drag(page, { x: x + width, y }, [25, -20]);
  expect((await roof.boundingBox())!.width).toBeGreaterThan(width + 30);

  // A ball lands on the roof, then goes to the right without a finger.
  await button(page, "Ball").click();
  const ball = part("Ball, part 3 of 3");
  const at = await middle(ball);
  await ball.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("ArrowUp");
  expect((await middle(ball)).x).toBeGreaterThan(at.x + 10);
  await page.keyboard.press("Delete");
  await expect(part("Roof, part 2 of 2")).toHaveAttribute("aria-pressed", "true");

  await button(page, "Close").click();
  await expect(things(page)).toHaveCount(0);
  await add(page);
  await button(page, "Make your own").click();
  await page.getByRole("button", { name: /^Go on with “My building”/ }).click();
  await button(page, "Keep it").click();
  await expect(things(page)).toHaveCount(1);
  await add(page);
  await expect(button(page, "My building")).toBeVisible();
});

test("what a finger draws is cut out, and a small picture can be a sign", async ({ page }) => {
  await openMap(page);
  await add(page);
  await button(page, "Make your own").click();
  await page.getByRole("button", { name: /^Draw it/ }).click();
  await expect(button(page, "Keep it")).toBeDisabled();
  const sheet = (await page.getByRole("img", { name: "An empty sheet" }).boundingBox())!;
  const [x, y] = [sheet.x + sheet.width / 2, sheet.y + sheet.height / 2];
  await drag(page, { x, y }, [3, 3]);
  await expect(page.getByText("That was too small.")).toBeVisible();
  await page.mouse.move(x - 60, y - 60);
  await page.mouse.down();
  for (const [u, v] of [[60, -60], [60, 60], [-60, 60], [-60, -55]] as const) await page.mouse.move(x + u, y + v, { steps: 9 });
  await page.mouse.up();
  await expect(page.getByRole("img", { name: "Your drawing" })).toBeVisible();
  await button(page, "Keep it").click();
  await expect(things(page)).toHaveCount(1);

  await add(page);
  await page.getByRole("radio", { name: "Your own signs" }).check();
  await button(page, "A picture of yours").click();
  const choose = page.getByLabel("Choose a picture");
  await choose.setInputFiles({ name: "notes.png", mimeType: "image/png", buffer: Buffer.from("x") });
  await expect(page.getByText("This file is not a picture that can be used here.")).toBeVisible();
  await choose.setInputFiles(await arrow(page));
  await called(page).fill("Go here");
  await button(page, "Keep it").click();
  const sign = page.getByRole("button", { name: "Your mark" }).locator("img");
  await expect(sign).toHaveJSProperty("naturalWidth", 256);
  await saved(page);
  await page.reload();
  await expect(page.getByRole("img", { name: "Your mark" }).locator("img")).toHaveJSProperty("naturalWidth", 256);

  // It is on offer as a thing too.
  await button(page, "Change the map").click();
  await add(page);
  await button(page, "Go here").click();
  await expect(things(page).locator("image")).toHaveCount(1);
});

test("what was made for one story can be had in another, as a copy", async ({ page }) => {
  await openMap(page);
  await add(page);
  await button(page, "Make your own").click();
  await page.getByRole("button", { name: /^Use a small picture/ }).click();
  await page.getByLabel("Choose a picture").setInputFiles(await arrow(page));
  await called(page).fill("Green arrow");
  await button(page, "Keep it").click();
  await add(page);
  await button(page, "Make your own").click();
  await page.getByRole("button", { name: /^Draw it/ }).click();
  await button(page, "Star").click();
  await called(page).fill("Tin star");
  await button(page, "Keep it").click();
  await expect(things(page)).toHaveCount(2);
  await saved(page);

  await page.goto("/");
  await button(page, "Write a story").click();
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).not.toHaveValue("");
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await button(page, "Change the map").click();
  await add(page);
  await page.getByRole("button", { name: /^From your other stories/ }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.locator("img, image")).toHaveCount(1);
  for (const [size, viewport] of Object.entries(sizes)) {
    await page.setViewportSize(viewport);
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/elsewhere-${size}.png` });
  }
  await sheet.getByRole("button", { name: /^Green arrow/ }).click();
  await expect(things(page).locator("img, image")).toHaveCount(1);

  // It is one of this story's now, and the star can still be had.
  await add(page);
  await expect(sheet.getByRole("button", { name: "Green arrow", exact: true })).toBeVisible();
  await sheet.getByRole("searchbox").fill("star");
  await sheet.getByRole("button", { name: /^Tin star/ }).click();
  await expect(things(page)).toHaveCount(2);
  await saved(page);
  await page.reload();
  await expect(things(page)).toHaveCount(2);
  await expect(things(page).locator("img, image")).toHaveCount(1);
});

for (const [size, viewport] of Object.entries(sizes)) {
  test(`every way to make something can be used and read, ${size}`, async ({ page }) => {
    test.slow();
    let count = 0;
    const seen = async (what: string) => {
      count += 1;
      const path = `${process.env.PICTURES}/own-${size}-${count}-${what}.png`;
      if (process.env.PICTURES) await page.screenshot({ path });
      await expectAccessible(page);
    };
    await page.setViewportSize(viewport);
    if (size === "computer") await page.emulateMedia({ colorScheme: "dark" });
    await openMap(page);
    const problems: string[] = [];
    page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
    page.on("pageerror", (error) => problems.push(error.message));
    await add(page);
    await seen("things");
    await button(page, "Make your own").click();
    await seen("ways");
    await page.getByRole("button", { name: /^Change one that is there/ }).click();
    await seen("base");
    await button(page, "Cactus").click();
    await seen("one-colour");
    await button(page, "Back").click();
    await page.getByRole("button", { name: /^Change one that is there/ }).click();
    await button(page, "Windmill").click();
    await seen("colours");
    await button(page, "Change its shapes too").click();
    await seen("parts");
    await page.getByRole("radio", { name: "Above" }).check();
    await page.getByRole("button", { name: /^Cone, part/ }).first().focus();
    await page.keyboard.press("Enter");
    await button(page, "Colour").click();
    await seen("above");
    await button(page, "Size").click();
    await seen("sizes");
    await button(page, "Back").click();
    await page.getByRole("button", { name: /^Draw it/ }).click();
    await seen("sheet");
    await button(page, "Star").click();
    await page.getByRole("radio", { name: "Lies on the ground" }).check();
    await seen("star");
    await button(page, "Keep it").click();
    await add(page);
    await button(page, "Change one").click();
    await seen("own");
    await button(page, "My drawing").click();
    await seen("again");
    await button(page, "Close").click();
    await add(page);
    await page.getByRole("radio", { name: "Your own signs" }).check();
    await seen("signs");
    await button(page, "A picture of yours").click();
    await seen("no-picture");
    await page.getByLabel("Choose a picture").setInputFiles(await arrow(page));
    await expect(page.getByLabel("Choose another")).toBeAttached();
    await seen("picture");
    await button(page, "Keep it").click();
    await picked(page, "Look").click();
    await seen("look");
    expect(problems).toEqual([]);
  });
}
