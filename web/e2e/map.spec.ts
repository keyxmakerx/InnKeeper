import { expect, type Locator, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const mark = (page: Page, name: string) => page.locator("[data-mark]").filter({ hasText: name });
const beside = (page: Page, name: string) => page.getByRole("group", { name, exact: true });

/** Whether it is drawn or told in words. */
async function lookAt(page: Page, as: "Map" | "List") {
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
  // The outermost map is called like the story until it gets a name.
  await expect(heading(page, name)).toBeVisible();
}

const change = (page: Page) => button(page, "Change the map").click();
async function add(page: Page, what: string) {
  await button(page, "Add").click();
  await button(page, what).click();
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
  await change(page);
  await mark(page, "The Lantern Inn").click();
  const from = await middle(mark(page, "The Lantern Inn"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y - 90, { steps: 6 });
  await page.mouse.up();
  const moved = await middle(mark(page, "The Lantern Inn"));
  expect(Math.hypot(moved.x - from.x, moved.y - from.y)).toBeGreaterThan(60);

  // A place of one's own, by another name, with a way to the inn.
  await add(page, "Place");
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

test("a building has rooms, floors and stairs", async ({ page }) => {
  await openMap(page);
  await mark(page, "The Lantern Inn").click();
  await page.getByRole("button", { name: "Make a map of it" }).click();
  await expect(heading(page, "Change the map")).toBeVisible();
  await button(page, "Add").click();
  await button(page, "Room").click();
  await button(page, "3 rooms").click();
  await expect(page.getByText("Room 3", { exact: true })).toBeVisible();
  await page.getByText("Room 2", { exact: true }).click();
  await add(page, "Platform");
  await add(page, "Floor");
  await expect(page.getByText("Room 3", { exact: true })).toHaveCount(0);
  await add(page, "Stairs");
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/building-first.png` });
  await button(page, "Ground floor").click();
  await expect(page.getByText("Room 3", { exact: true })).toBeVisible();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/building-ground.png` });
  await expectAccessible(page);
  await button(page, "Done").click();
  await saved(page);

  // The way back is the name of the outer map, below that of this one.
  await page.locator("header p").getByRole("button").click();
  await mark(page, "The Lantern Inn").click();
  await page.getByRole("button", { name: "Open its map" }).click();
  await expect(page.getByText("Room 1", { exact: true })).toBeVisible();
});

test("a finger paints ground and wipes it off again", async ({ page }) => {
  await openMap(page);
  await change(page);
  await add(page, "Paint");
  await page.getByRole("button", { name: /^Paints/ }).click();
  await page.getByRole("radio", { name: "Ground" }).check();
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
  await button(page, "Rubber").click();
  await button(page, "Wide").click();
  await stroke();
  await lookAt(page, "List");
  await expect(page.getByRole("heading", { name: "Water" })).toHaveCount(0);
});

test("a brush lays a wood that one Undo takes away, and one tree of it can be changed", async ({ page }) => {
  await openMap(page);
  await change(page);
  await add(page, "Paint");
  const map = (await page.locator(".hold").boundingBox())!;
  const things = page.locator(".thing");
  const from = { x: map.x + map.width / 2 - 170, y: map.y + 110 };
  const down = async (lower = 0) => {
    await page.mouse.move(from.x, from.y + lower);
    await page.mouse.down();
    await page.mouse.move(from.x + 340, from.y + 20 + lower, { steps: 15 });
  };
  await down();
  // They come while the finger moves.
  await expect.poll(() => things.count()).toBeGreaterThan(3);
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

  // The rubber takes off what the brush laid.
  await button(page, "Rubber").click();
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
  await change(page);
  await add(page, "Place");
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
  await add(page, "Paint");
  await page.getByRole("combobox", { name: "Where" }).selectOption("Around The Lantern Inn");
  await button(page, "Lay them there").click();
  await expect(page.getByText("It is done.")).toBeVisible();
  await expectAccessible(page);
  await lookAt(page, "Map");
  await expect.poll(() => page.locator(".thing").count()).toBeGreaterThan(5);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/around.png` });
});

for (const [size, viewport] of Object.entries(sizes)) {
  test(`every part of the map can be used and read, ${size}`, async ({ page }) => {
    test.slow();
    let count = 0;
    const seen = async (what: string) => {
      count += 1;
      const path = `${process.env.PICTURES}/${size}-${count}-${what}.png`;
      if (process.env.PICTURES) await page.screenshot({ path });
      await expectAccessible(page);
    };
    await page.setViewportSize(viewport);
    await openMap(page);
    const problems: string[] = [];
    page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
    page.on("pageerror", (error) => problems.push(error.message));
    const helper = button(page, "Ask Keeper");
    const apart = async () => {
      const [one, other] = [(await helper.boundingBox())!, (await button(page, "Closer").locator("..").boundingBox())!];
      expect(one.x + one.width <= other.x || other.x + other.width <= one.x).toBe(true);
    };
    await apart();
    await seen("map");
    await mark(page, "The Lantern Inn").click();
    await expect(helper).toHaveCount(size === "phone" ? 0 : 1);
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
    // The bar has a button of its own, in place of the round one.
    await expect(helper).toHaveCount(1);
    await expect(helper.locator("..")).toContainText("Say what to change");
    await seen("change");
    await button(page, "Add").click();
    await seen("add");
    await button(page, "Thing").click();
    await seen("things");
    await page.getByRole("dialog").getByRole("button", { name: "Tower block" }).click();
    await seen("picked");
    await button(page, "Look").click();
    await seen("look");
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    await add(page, "Paint");
    await page.getByRole("button", { name: /^Paints/ }).click();
    await seen("paint");
    await button(page, "Finished painting").click();
    await button(page, "Done").click();
    await expect(helper).toBeVisible();
    expect(problems).toEqual([]);
  });
}
