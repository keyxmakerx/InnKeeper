import { expect, type Locator, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { cutOff, expectAccessible, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const mark = (page: Page, name: string) => page.locator("[data-mark]").filter({ hasText: name });
const beside = (page: Page, name: string) => page.getByRole("group", { name, exact: true });

/** Whether it is drawn or told in words. While it is changed, the settings have that choice. */
async function lookAt(page: Page, as: "Map" | "List") {
  await expect(button(page, "Settings of the map")).toBeVisible();
  const tool = button(page, as === "Map" ? "Go" : "Who is where");
  if (await tool.count()) return tool.click();
  await button(page, "Settings of the map").click();
  await page.getByRole("radio", { name: as, exact: true }).check();
  await page.keyboard.press("Escape");
}

/** Signs up, makes a story and goes to its map. */
async function openMap(page: Page, write = "Write a story") {
  await join(page, someone(), "e2e-story-data");
  await button(page, write).click();
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).not.toHaveValue("");
  const name = await title.inputValue();
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  // The story's name stands above it, and leads back.
  await expect(heading(page, "Map")).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name })).toBeVisible();
}

const change = (page: Page, by: "Draw" | "Add" = "Draw") => button(page, by).click();
/** With the first tree that the brush offers. */
async function strew(page: Page) {
  await button(page, "Thing").click();
  await button(page, "Many at once, with a brush").click();
  await button(page, "Close the choice").click();
}
/** Where its middle is on the screen. */
async function middle(thing: Locator) {
  const { x, y, width, height } = (await thing.boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
}

const saved = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true }))))
    .toBe(true);

test("what is changed stays after a reload, and Undo takes it back", async ({ page }) => {
  await openMap(page);
  await change(page, "Add");
  await mark(page, "The Lantern Inn").click();
  const from = await middle(mark(page, "The Lantern Inn"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y - 90, { steps: 6 });
  await page.mouse.up();
  const moved = await middle(mark(page, "The Lantern Inn"));
  expect(Math.hypot(moved.x - from.x, moved.y - from.y)).toBeGreaterThan(60);

  // A place of one's own, by another name, with a way to the inn.
  await button(page, "Place").click();
  await beside(page, "New place").getByRole("button", { name: "Name" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Old Mill");
  await page.keyboard.press("Enter");
  await beside(page, "Old Mill").getByRole("button", { name: "Join" }).click();
  await mark(page, "The Lantern Inn").click();
  await button(page, "Done").click();
  await saved(page);
  await page.reload();
  await mark(page, "Old Mill").click();
  await expect(page.getByText("Nothing is written about it yet.")).toBeVisible();
  await lookAt(page, "List");
  await expect(page.getByText("From here to The Lantern Inn")).toBeVisible();

  // It becomes a piece of the story, and goes on lying where it was.
  await page.getByRole("button", { name: "Make it a place of this story" }).click();
  await expect(page.getByRole("button", { name: "Make it a place of this story" })).toHaveCount(0);
  await expect(page.getByText("From here to The Lantern Inn")).toBeVisible();
  await page.getByRole("listitem").filter({ hasText: "Old Mill" }).getByRole("button", { name: "Write about it" }).click();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Old Mill");
  await page.goBack();

  await change(page);
  await mark(page, "Old Mill").click();
  await beside(page, "Old Mill").getByRole("button", { name: "Take off" }).click();
  await expect(mark(page, "Old Mill")).toHaveCount(0);
  await page.locator(".tools").getByRole("button", { name: "Undo" }).click();
  await expect(mark(page, "Old Mill")).toBeVisible();
});

test("a single place is in the middle, wherever it was put", async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 801 });
  await openMap(page);
  await change(page);
  await mark(page, "Greywether Pass").click();
  await beside(page, "Greywether Pass").getByRole("button", { name: "Take off" }).click();
  const place = mark(page, "The Lantern Inn");
  await place.click();
  const drag = async (x: number, y: number) => {
    const from = await middle(page.locator("[data-mark].picked"));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + x, from.y + y, { steps: 6 });
    await page.mouse.up();
  };
  /** Its mark stands there, with the name below. In 3D the name is above. */
  const opensInTheMiddle = async (name: string) => {
    await button(page, "Done").click();
    await saved(page);
    await page.reload();
    await expect(place).toBeVisible();
    const aside = async () => {
      const [of, map] = [await middle(place), await middle(page.locator(".view"))];
      return [Math.abs(of.x - map.x) < 3, Math.abs(of.y - map.y) < 70];
    };
    await expect.poll(aside, name).toEqual([true, true]);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.png` });
  };
  await drag(-120, 90);
  await opensInTheMiddle("single");

  // What stands on one side of it does not push it to the other, and is still in sight.
  await change(page);
  await button(page, "Thing").click();
  await page.getByRole("dialog").getByRole("button", { name: "Tower block" }).click();
  await drag(150, -190);
  await opensInTheMiddle("single-tower");
  await button(page, "Settings of the map").click();
  await page.getByRole("radio", { name: "3D", exact: true }).check();
  await page.keyboard.press("Escape");
  await change(page);
  await opensInTheMiddle("single-solid");
});

test("the map is back where it was once a note closes", async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 801 });
  await openMap(page);
  await button(page, "Yes").click();
  const [inn, pass] = [mark(page, "The Lantern Inn"), mark(page, "Greywether Pass")];
  const both = async () => [await middle(inn), await middle(pass)].map(({ x, y }) => [Math.round(x), Math.round(y)]);
  await page.waitForTimeout(300);
  const before = await both();
  for (const one of [inn, pass]) {
    await one.click();
    await expect(button(page, "Go there")).toBeVisible();
    await page.getByRole("button", { name: /^Close / }).click();
    await expect.poll(both).toEqual(before);
  }
});

test("a place gets its name and its picture from what stands beside it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const seen = async (name: string) => {
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.png` });
  };
  await openMap(page);
  // What is typed takes the place of the name that it had.
  await change(page, "Add");
  await button(page, "Place").click();
  await beside(page, "New place").getByRole("button", { name: "Name" }).click();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
  await page.keyboard.type("Old Mill");
  await page.keyboard.press("Enter");

  // Only a place of the story can have a picture.
  await beside(page, "Old Mill").getByRole("button", { name: "Look" }).click();
  const sheet = page.getByRole("dialog", { name: "Old Mill" });
  await seen("look-loose");
  await sheet.getByRole("button", { name: "Make it a place of this story" }).click();
  await expect(sheet.getByRole("link", { name: "Give it a picture" })).toBeVisible();
  await seen("look-place");
  await sheet.getByRole("link", { name: "Give it a picture" }).click();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Old Mill");
  await button(page, "Choose a picture").click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "mill.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQAAAAA3bvkkAAAACklEQVR42mNgAAAAAgAB5Sfe/AAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await expect(page.locator('[data-part="world"] img[src^="blob:"]').first()).toBeVisible();
  await saved(page);

  // The map shows it without a tap.
  await page.goBack();
  await expect(mark(page, "Old Mill").locator("img")).toHaveAttribute("src", /^blob:/);
  await change(page);
  await mark(page, "Old Mill").click();
  await beside(page, "Old Mill").getByRole("button", { name: "Look" }).click();
  await expect(sheet.getByRole("link", { name: "Change the picture" })).toBeVisible();
  await seen("look-picture");
});

test("a long name above the map ends before the buttons beside it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await join(page, someone(), "e2e-story-data");
  await button(page, "Write a story").click();
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).not.toHaveValue("");
  const name = "A long winter with Mirabel Ashdown and her friends";
  await title.fill(name);
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  const [text, lamp] = [page.getByRole("main").getByRole("link", { name }), button(page, "Ask Keeper")];
  await expect(button(page, "Draw")).toBeVisible();
  await expect(text).toBeVisible();
  // Also what runs out of its box counts, unless it is cut off there.
  const right = await text.evaluate((one) => {
    const range = document.createRange();
    range.selectNodeContents(one);
    const box = one.getBoundingClientRect();
    return getComputedStyle(one).overflowX === "visible" ? range.getBoundingClientRect().right : box.right;
  });
  expect(right).toBeLessThanOrEqual((await lamp.boundingBox())!.x);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/title.png` });
});

test("the way back leads to where one came from", async ({ page }) => {
  await openMap(page);
  await page.reload();
  const back = page.getByRole("main").locator(".way-back");
  await back.click();
  await expect(page).toHaveURL(/\/write$/);
  const playing = page.url().replace(/\/write$/, "");
  await page.goto(`${playing}/map`);
  await back.click();
  await expect(page).toHaveURL(playing);
});

test("a building has rooms, floors and stairs", async ({ page }) => {
  await openMap(page);
  await mark(page, "The Lantern Inn").click();
  await page.getByRole("button", { name: "Make a map of it" }).click();
  await expect(heading(page, "Add")).toBeVisible();
  await expect(page.getByText("You are changing this map.")).toBeVisible();
  const blank = page.getByText("Nothing is on this map yet.");
  await expect(blank).toBeVisible();
  await button(page, "Room").click();
  await button(page, "3 rooms").click();
  await expect(blank).toHaveCount(0);
  await expect(page.getByText("Room 3", { exact: true })).toBeVisible();
  await page.getByText("Room 2", { exact: true }).click();
  await button(page, "Platform").click();
  await button(page, "Floor").click();
  await expect(page.getByText("Room 3", { exact: true })).toHaveCount(0);
  await button(page, "Stairs").click();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/building-first.png` });
  await button(page, "Ground floor").click();
  await expect(page.getByText("Room 3", { exact: true })).toBeVisible();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/building-ground.png` });
  await expectAccessible(page);
  await button(page, "Done").click();
  await saved(page);

  // The way back is the outer map, above the name of this one.
  await expect(heading(page, "The Lantern Inn")).toBeVisible();
  await page.locator(".way-back").click();
  await mark(page, "The Lantern Inn").click();
  await page.getByRole("button", { name: "Open its map" }).click();
  await expect(page.getByText("Room 1", { exact: true })).toBeVisible();
});

test("a finger paints ground and wipes it off again", async ({ page }) => {
  await openMap(page);
  await change(page);
  await button(page, "Shape").click();
  await button(page, "Water").click();
  const map = (await page.locator(".hold").boundingBox())!;
  const stroke = async () => {
    await page.mouse.move(map.x + map.width / 2 - 150, map.y + 120);
    await page.mouse.down();
    await page.mouse.move(map.x + map.width / 2 + 150, map.y + 140, { steps: 12 });
    await page.mouse.up();
  };
  await stroke();
  await lookAt(page, "List");
  await expect(page.getByRole("heading", { name: "Water" })).toBeVisible();
  await lookAt(page, "Map");
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/painted.png` });
  await button(page, "Rub out").click();
  await button(page, "Wide").click();
  await stroke();
  await lookAt(page, "List");
  await expect(page.getByRole("heading", { name: "Water" })).toHaveCount(0);
});

test("a brush lays a wood that one Undo takes away, and one tree of it can be changed", async ({ page }) => {
  await openMap(page);
  await change(page);
  await strew(page);
  const map = (await page.locator(".hold").boundingBox())!;
  const things = page.locator(".thing");
  const from = { x: map.x + map.width / 2 - 170, y: map.y + 110 };
  const down = async (lower = 0) => {
    await page.mouse.move(from.x, from.y + lower);
    await page.mouse.down();
    await page.mouse.move(from.x + 340, from.y + 20 + lower, { steps: 15 });
  };
  await down();
  // They come while the finger moves. How many is chance, and a slow device leaves out
  // some movements, so it goes on moving.
  let back = 0;
  const further = async () => {
    back = 60 - back;
    await page.mouse.move(from.x + 340 - back, from.y + 20);
    return things.count();
  };
  await expect.poll(further).toBeGreaterThan(1);
  await page.mouse.up();
  const laid = await things.count();
  await down(120);
  await page.mouse.up();
  await expect.poll(() => things.count()).toBeGreaterThan(laid);
  await button(page, "Undo").click();
  await expect(things).toHaveCount(laid);

  // A mix of one's own, by a name.
  await page.getByRole("button", { name: /^Paints/ }).click();
  await page.getByRole("button", { name: /^Well/ }).click();
  await button(page, "Keep this mix").click();
  await page.getByRole("textbox", { name: "Name of this mix" }).fill("Old wood");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "Mixes" }).getByRole("button", { name: "Old wood" })).toHaveAttribute("aria-pressed", "true");
  await button(page, "Close the choice").click();

  // Rubbing out takes off what the brush laid.
  await button(page, "Rub out").click();
  await button(page, "Wide").click();
  await down();
  await page.mouse.up();
  await expect.poll(() => things.count()).toBeLessThan(laid / 2);
  await button(page, "Undo").click();
  await expect(things).toHaveCount(laid);
  await button(page, "Finished painting").click();

  // One of them becomes a thing of its own with the first change.
  const tree = await middle(things.nth(Math.floor(laid / 2)));
  await page.mouse.click(tree.x, tree.y);
  await beside(page, "What is picked").getByRole("button", { name: "Take off" }).click();
  await expect(things).toHaveCount(laid - 1);
  await page.locator(".tools").getByRole("button", { name: "Undo" }).click();
  await expect(things).toHaveCount(laid);
  await page.mouse.click(tree.x, tree.y);
  await beside(page, "What is picked").getByRole("button", { name: "Place" }).click();
  await expect(mark(page, "New place")).toBeVisible();
  await button(page, "Done").click();
  // Only what is in sight is drawn. The trees around the new place make room for it.
  const allInSight = async () => {
    const further = button(page, "Further away");
    while (await further.isEnabled()) await further.click();
  };
  await allInSight();
  const left = await things.count();
  expect(left).toBeGreaterThan(0);
  await saved(page);
  await page.reload();
  await expect(mark(page, "New place")).toBeVisible();
  await allInSight();
  await expect(things).toHaveCount(left);
});

test("two places are joined in the list", async ({ page }) => {
  await openMap(page);
  await change(page, "Add");
  await button(page, "Place").click();
  await lookAt(page, "List");
  const place = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  await place("New place").getByRole("button", { name: "Join" }).click();
  await expect(page.getByText("Where does the way from New place lead?")).toBeVisible();
  await expect(place("New place").getByRole("button")).toHaveCount(0);
  await expectAccessible(page);
  await place("Greywether Pass").getByRole("button", { name: "To here" }).click();
  await expect(place("New place")).toContainText("From here to Greywether Pass");
});

test("whoever left is seen on the way, and the list says so", async ({ page }) => {
  await openMap(page, "Write a story in which somebody leaves");
  const walker = page.locator(".walker");
  await expect(walker).toContainText("Marta Quill");
  const [inn, pass, she] = await Promise.all([mark(page, "The Lantern Inn"), mark(page, "Greywether Pass"), walker].map(middle));
  const between = (a: number, b: number, c: number) => Math.min(a, b) - 80 < c && c < Math.max(a, b) + 80;
  expect(between(inn!.x, pass!.x, she!.x) && between(inn!.y, pass!.y, she!.y)).toBe(true);
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/walking.png` });
  // In 3D as well.
  await button(page, "Settings of the map").click();
  await page.getByRole("radio", { name: "3D", exact: true }).check();
  await page.keyboard.press("Escape");
  await expect(page.locator(".hold canvas")).toBeVisible();
  const [from, to, now] = await Promise.all([mark(page, "The Lantern Inn"), mark(page, "Greywether Pass"), walker].map(middle));
  expect(between(from!.x, to!.x, now!.x) && between(from!.y, to!.y, now!.y)).toBe(true);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/walking-3d.png` });
  await lookAt(page, "List");
  const place = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Greywether Pass" }) });
  await expect(place).toContainText("Marta");
  await expect(place).toContainText("On the way here");
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/walking-list.png` });
});

test("somebody gets a usual place from the list, and keeps it", async ({ page }) => {
  await openMap(page, "Write a story in which somebody leaves");
  await lookAt(page, "List");
  await page.getByRole("button", { name: "Usual place of Marta Quill" }).click();
  await page.getByRole("combobox", { name: "Where they go" }).selectOption("The Lantern Inn");
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/usual.png` });
  await button(page, "Save").click();
  await expect(page.getByText(/\. Usually at The Lantern Inn/)).toBeVisible();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/usual-list.png` });
  await expectAccessible(page);
  await saved(page);
  await page.reload();
  await lookAt(page, "List");
  await expect(page.getByText(/\. Usually at The Lantern Inn/)).toBeVisible();
});

test("the list paints without a finger", async ({ page }) => {
  await openMap(page);
  await change(page);
  await lookAt(page, "List");
  await strew(page);
  await page.getByRole("combobox", { name: "Where" }).selectOption("Around The Lantern Inn");
  await button(page, "Lay them there").click();
  await expect(page.getByText("It is done.")).toBeVisible();
  await expectAccessible(page);
  await lookAt(page, "Map");
  await expect.poll(() => page.locator(".thing").count()).toBeGreaterThan(5);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/around.png` });
});

test("a map in 3D stays so for the map, and more detail for the device", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  const renderer = () => asked.filter((url) => /\/solid-[^/]*\.js$/.test(url)).length;
  await openMap(page);
  await expect(page.locator(".hold canvas")).toHaveCount(0);
  expect(renderer()).toBe(0);
  await button(page, "Settings of the map").click();
  await expect(page.getByRole("switch", { name: "More detail" })).toHaveCount(0);
  await page.getByRole("radio", { name: "3D", exact: true }).check();
  await page.getByRole("switch", { name: "More detail" }).check();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await expect(page.locator(".hold canvas")).toBeVisible();
  await expect.poll(renderer).toBe(1);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/raised.png` });

  // What stands on it is still found by a finger.
  await mark(page, "The Lantern Inn").click();
  await expect(page.getByRole("button", { name: "Make a map of it" })).toBeVisible();
  await page.keyboard.press("Escape");
  await saved(page);
  await page.reload();
  await expect(page.locator(".hold canvas")).toBeVisible();
  await button(page, "Settings of the map").click();
  await expect(page.getByRole("switch", { name: "More detail" })).toBeChecked();
  await page.getByRole("radio", { name: "Drawn", exact: true }).check();
  await page.keyboard.press("Escape");
  await expect(page.locator(".hold canvas")).toHaveCount(0);
});

test("a browser without 3D shows the map flat and says so", async ({ page }) => {
  await page.addInitScript(() => {
    const usual = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind.startsWith("webgl") ? null : Reflect.apply(usual, this, [kind, ...rest]);
    } as typeof usual;
  });
  await openMap(page);
  await button(page, "Settings of the map").click();
  await page.getByRole("radio", { name: "3D", exact: true }).check();
  await page.keyboard.press("Escape");
  await expect(page.getByText("This browser cannot show the map in 3D, so it is drawn flat.")).toBeVisible();
  await expect(page.locator(".hold canvas")).toHaveCount(0);
  await expect(mark(page, "The Lantern Inn")).toBeVisible();
});

test("a slow device gets fewer details and is told so, once", async ({ page }) => {
  // Every picture takes long to draw.
  await page.addInitScript(() => {
    const usual = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (then) =>
      usual((now) => {
        then(now);
        while (performance.now() < now + 75);
      });
  });
  await openMap(page);
  await button(page, "Settings of the map").click();
  await page.getByRole("radio", { name: "3D", exact: true }).check();
  await page.getByRole("switch", { name: "More detail" }).check();
  await page.keyboard.press("Escape");
  const map = (await page.locator(".hold").boundingBox())!;
  const told = page.getByText("The map was slow, so it shows less detail now.");
  const move = async (enough: () => Promise<boolean>) => {
    await page.mouse.move(map.x + 60, map.y + 80);
    await page.mouse.down();
    for (let step = 0; step < 60 && !(await enough()); step++) {
      await page.mouse.move(map.x + 60 + (step % 30) * 4, map.y + 80);
      await page.waitForTimeout(30);
    }
    await page.mouse.up();
  };
  await move(() => told.isVisible());
  await expect(told).toBeVisible();
  await button(page, "Settings of the map").click();
  const detail = page.getByRole("switch", { name: "More detail" });
  await expect(detail).not.toBeChecked();
  // Whoever wants it all the same gets it.
  await detail.check();
  await page.keyboard.press("Escape");
  await move(async () => false);
  await button(page, "Settings of the map").click();
  await expect(detail).toBeChecked();
});

for (const look of ["velvet", "block", "ink"]) for (const [size, viewport] of Object.entries(sizes)) {
  test(`every part of the map can be used and read, ${look}, ${size}`, async ({ page }) => {
    test.slow();
    let count = 0;
    const seen = async (what: string) => {
      count += 1;
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ colorScheme });
        const path = `${process.env.PICTURES}/${look}-${size}-${colorScheme}-${10 + count}-${what}.png`;
        if (process.env.PICTURES) await page.screenshot({ path });
        await expectAccessible(page);
        expect.soft(await cutOff(page), `cut off: ${what}`).toEqual([]);
      }
    };
    await page.setViewportSize(viewport);
    await openMap(page);
    await page.evaluate((look) => {
      document.documentElement.dataset.look = look;
      return document.fonts.ready;
    }, look);
    const problems: string[] = [];
    page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
    page.on("pageerror", (error) => problems.push(error.message));
    // Keeper has one button, above the map, so that nothing lies on it.
    const helper = button(page, "Ask Keeper");
    await seen("map");
    await mark(page, "The Lantern Inn").click();
    await expect(helper).toHaveCount(1);
    await seen("note");
    await page.keyboard.press("Escape");
    await lookAt(page, "List");
    await expect(helper).toBeVisible();
    await seen("list");
    await lookAt(page, "Map");
    await button(page, "Settings of the map").click();
    await seen("settings");
    await page.keyboard.press("Escape");

    await change(page);
    await expect(helper).toHaveCount(1);
    await seen("draw");
    await button(page, "Say what to change").click();
    await seen("say");
    await button(page, "Close").click();
    await button(page, "Done").click();
    await change(page, "Add");
    await seen("add");
    await button(page, "Thing").click();
    await seen("things");
    await page.getByRole("dialog").getByRole("button", { name: "Tower block" }).click();
    await seen("picked");
    await button(page, "Look").click();
    await seen("look");
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    await button(page, "Done").click();
    await change(page);
    await button(page, "Thing").click();
    await button(page, "Many at once, with a brush").click();
    await seen("many");
    for (const what of ["Shape", "Colour", "Rub out"]) {
      await button(page, what).click();
      await seen(what.toLowerCase().replace(" ", "-"));
    }
    await button(page, "Finished painting").click();
    await button(page, "Done").click();
    await expect(helper).toBeVisible();
    expect(problems).toEqual([]);
  });
}

test("a picture lies under the map, painted from what is known or one's own", async ({ page }) => {
  // One pixel is enough for the pretend painter.
  const dot =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQAAAAA3bvkkAAAACklEQVR42mNgAAAAAgAB5Sfe/AAAAABJRU5ErkJggg==";
  const asked: string[] = [];
  await page.route("http://127.0.0.1:9797/**", async (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    asked.push(route.request().postData()!);
    return route.fulfill({ headers, json: { data: [{ b64_json: dot }] } });
  });
  await join(page, someone(), "e2e-story-data");
  const address = page.getByRole("textbox", { name: "Address of an AI" });
  await address.fill("http://127.0.0.1:9797/v1");
  await button(page, "Add the AI").click();
  await expect(address).toHaveValue("");
  await button(page, "Write a story").click();
  await expect(page.getByRole("textbox", { name: "Title" })).not.toHaveValue("");
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  const settings = () => button(page, "Settings of the map").click();
  const under = page.locator(".hold img.under");
  const land = page.locator(".hold .land");

  await settings();
  await page.getByRole("radio", { name: "Picture", exact: true }).check();
  // It is drawn for as long as there is none.
  await expect(page.getByText("There is no picture for this map yet, so it is drawn.")).toBeVisible();
  await expect(land).toHaveCount(1);
  await expectAccessible(page);
  await button(page, "Choose a picture").click();
  const told = page.getByRole("textbox", { name: "What The Attic is told" });
  await expect(told).toHaveValue(/Places: .*The Lantern Inn/);
  await expect(told).not.toHaveValue(/There are/);
  await expectAccessible(page);
  expect(asked).toEqual([]);
  await told.fill("A valley with an inn, seen from above.");
  await button(page, "Allow and paint one picture with The Attic").click();
  await button(page, "Keep this one").click();
  await expect(under).toHaveAttribute("src", /^blob:/);
  await expect(land).toHaveCount(0);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain("A valley with an inn, seen from above.");
  expect(asked[0]).not.toContain("Lantern");
  await expect(mark(page, "The Lantern Inn")).toBeVisible();

  // Undo brings the drawn map back, and an own picture needs no service.
  await button(page, "Undo").click();
  await expect(under).toHaveCount(0);
  await settings();
  await page.getByRole("radio", { name: "Picture", exact: true }).check();
  await button(page, "Choose a picture").click();
  const file = process.env.UNDER
    ? process.env.UNDER
    : { name: "map.png", mimeType: "image/png", buffer: Buffer.from(dot, "base64") };
  await page.locator('input[type="file"]').setInputFiles(file);
  await expect(under).toHaveAttribute("src", /^blob:/);
  await saved(page);
  // What it offers to undo goes with the story.
  const note = page.getByText("The picture lies under the map.");
  await expect(note).toBeVisible();
  const story = page.url();
  await page.goto("/#/");
  await expect(note).toHaveCount(0);
  await page.goto(story);
  await expect(under).toHaveAttribute("src", /^blob:/);
  await page.reload();
  await expect(under).toHaveAttribute("src", /^blob:/);
  expect(asked).toHaveLength(1);
  await change(page);
  await expect(button(page, "Picture")).toBeVisible();
  await expect(button(page, "Shape")).toHaveCount(0);
  await button(page, "Done").click();
  await change(page, "Add");
  await button(page, "Place").click();
  await expect(mark(page, "New place")).toBeVisible();
  await button(page, "Done").click();
  if (process.env.PICTURES) {
    for (const [name, width, height] of [["pc", 1280, 800], ["phone", 411, 801]] as const) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `${process.env.PICTURES}/under-${name}.png` });
      await settings();
      await page.screenshot({ path: `${process.env.PICTURES}/under-settings-${name}.png` });
      await page.keyboard.press("Escape");
    }
  }

  await settings();
  await button(page, "Take it away").click();
  await page.keyboard.press("Escape");
  await expect(under).toHaveCount(0);
  await expect(land).toHaveCount(1);

  // What an empty map says first would only lie over a picture.
  await mark(page, "The Lantern Inn").click();
  await page.getByRole("button", { name: "Make a map of it" }).click();
  const blank = page.getByText("Nothing is on this map yet.");
  await expect(blank).toBeVisible();
  await settings();
  await page.getByRole("radio", { name: "Picture", exact: true }).check();
  await button(page, "Choose a picture").click();
  await page.locator('input[type="file"]').setInputFiles(file);
  // Nobody has been in there yet.
  await expect(blank).toBeVisible();
  await settings();
  await page.getByRole("switch", { name: "Show hidden places" }).check();
  await page.keyboard.press("Escape");
  await expect(under).toHaveAttribute("src", /^blob:/);
  await expect(blank).toHaveCount(0);
});

for (const [name, size] of Object.entries({ phone: { width: 390, height: 844 }, computer: { width: 1280, height: 800 } }))
  test(`rooms come in one press, and a building goes into another one, on a ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await openMap(page);
    const picture = async (what: string) => {
      if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/rooms-${what}-${name}.png` });
    };
    await change(page, "Add");
    // One that nobody has written about gets rooms as well.
    await button(page, "Place").click();
    await beside(page, "New place").getByRole("button", { name: "Name" }).click();
    await page.getByRole("textbox", { name: "Name" }).fill("School");
    await page.keyboard.press("Enter");
    const school = beside(page, "School");
    await expect(school.getByRole("button")).toHaveText(["Name", "Rooms", "Look", "Join", "Take off"]);
    // All of them fit on the screen.
    const box = (await school.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    await picture("beside");
    await expectAccessible(page);
    await school.getByRole("button", { name: "Rooms" }).click();
    await expect(page.getByText("Nothing is on this map yet.")).toBeVisible();
    await button(page, "Room").click();
    await button(page, "3 rooms").click();
    await expect(mark(page, "Room 3")).toBeVisible();
    await picture("inside");
    await button(page, "Done").click();
    await page.locator(".way-back").click();

    // The inn goes into the school, with a word on where it is, and back with Undo.
    await change(page);
    await mark(page, "The Lantern Inn").click();
    await beside(page, "The Lantern Inn").getByRole("button", { name: "Look" }).click();
    const where = page.getByRole("combobox", { name: "Where it is" });
    await expect(where.locator("option")).toContainText(["Inside School"]);
    await picture("where");
    await where.selectOption({ label: "Inside School" });
    await expect(page.getByText("The Lantern Inn is inside School now.")).toBeVisible();
    await expect(mark(page, "Room 1")).toBeVisible();
    await expect(mark(page, "The Lantern Inn")).toBeVisible();
    await picture("moved");
    await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
    await expect(mark(page, "Room 1")).toHaveCount(0);
    await expect(mark(page, "The Lantern Inn")).toBeVisible();
    await saved(page);
  });

test("at the edge of the map there is a way to more room", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openMap(page);
  await change(page);
  const inn = mark(page, "The Lantern Inn");
  await inn.click();
  // With the keys, as far as the map goes.
  const offer = page.getByText("This is the edge of the map.");
  // A press before the last one is drawn takes it no further.
  await expect(async () => {
    await page.keyboard.press("ArrowRight");
    await expect(offer).toBeVisible({ timeout: 100 });
  }).toPass({ intervals: [0] });
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/edge.png` });
  await page.locator(".toast").getByRole("button", { name: "Make room" }).click();
  await expect(page.getByText("It is done.")).toBeVisible();
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await saved(page);
});
