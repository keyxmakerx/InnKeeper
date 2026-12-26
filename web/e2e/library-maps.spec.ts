import { type Browser, expect, type Page, type Request, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { expectAccessible } from "./gallery/checks";

// One library with the other tests, so every test uses names of its own.
const base = "http://localhost:8094";
const own = () => Math.random().toString(36).slice(2, 8).replace(/\d/g, "x");
const mark = (page: Page, name: string) => page.locator("[data-mark]").filter({ hasText: name });
const beside = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
const dialog = (page: Page, name = "Into which story?") => page.getByRole("dialog", { name });
const box = (page: Page, name: string | RegExp) => page.getByRole("checkbox", { name, exact: true });
const pictures = process.env.PICTURES;
const shot = async (page: Page, name: string) => {
  if (!pictures) return;
  const before = page.viewportSize()!;
  const looks = [["computer", "light", before], ["phone", "dark", { width: 411, height: 801 }]] as const;
  for (const [size, colorScheme, { width, height }] of looks) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    const tall = await page.evaluate(() => document.querySelector("main")?.scrollHeight ?? 0);
    await page.setViewportSize({ width, height: Math.min(Math.max(height, tall), 5000) });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${pictures}/${name}-${size}.png` });
  }
  await page.emulateMedia({ colorScheme: null });
  await page.setViewportSize(before);
};
/** On a computer in light colours, and on a phone in dark ones. */
const accessible = async (page: Page) => {
  const before = page.viewportSize()!;
  await expectAccessible(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 411, height: 801 });
  await expectAccessible(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), "fits the phone").toBeLessThanOrEqual(411);
  await page.emulateMedia({ colorScheme: null });
  await page.setViewportSize(before);
};

async function person(browser: Browser) {
  const context = await browser.newContext({ baseURL: base, reducedMotion: "reduce" });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  const { email } = await join(page, someone(), "e2e-story-data");
  return { page, email, problems };
}

const saved = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true }))))
    .toBe(true);

/** The first example as a story of their own, with one more place on its map. */
async function storyWith(page: Page, place: string) {
  await page.goto("/#/");
  await button(page, "Write a story").click();
  await expect(page.getByRole("textbox", { name: "Title" })).not.toHaveValue("");
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await button(page, "Change the map").click();
  await button(page, "Add").click();
  await button(page, "Place").click();
  await beside(page, "New place").getByRole("button", { name: "Name" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(place);
  await page.keyboard.press("Enter");
  await beside(page, place).getByRole("button", { name: "Join" }).click();
  await mark(page, "The Lantern Inn").click();
  await button(page, "Done").click();
  await saved(page);
  return page.url();
}

const settings = (page: Page) => button(page, "Settings of the map").click();

async function describe(page: Page, name: string) {
  await page.getByRole("textbox", { name: "Pen name" }).fill(`Ada ${own()}`);
  await button(page, "Make this name").click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await page.getByRole("radio", { name: "SFW" }).first().check();
}

async function publish(page: Page) {
  const sent: Request[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/library/publish")) sent.push(request);
  });
  await button(page, "Look it over").click();
  await page.waitForTimeout(700);
  await expect(page.getByText("Looking for your private things in it…")).toHaveCount(0);
  const all = page.getByRole("button", { name: /^Leave (it|all)/ });
  while (await all.count()) await all.last().click();
  await box(page, "I have looked through it").check();
  expect(sent).toHaveLength(0);
  await button(page, "Publish").click();
  await expect(page.getByRole("heading", { level: 1, name: "It is on the shelf" })).toBeFocused();
  expect(sent).toHaveLength(1);
  return sent[0]!.postData()!;
}

test("a map is published, and put into a story and a new one", async ({ browser }) => {
  test.slow();
  const ada = await person(browser);
  const sam = await person(browser);
  const [name, mill, lake] = [`Pass ${own()}`, `Mill ${own()}`, `Lake ${own()}`];
  const complaints: string[] = [];
  ada.page.on("console", (one) => one.type() === "error" && complaints.push(one.text()));

  const story = (await storyWith(ada.page, mill)).match(/story\/([^/]+)/)![1]!;
  await button(ada.page, "Change the map").click();
  await button(ada.page, "Add").click();
  await button(ada.page, "Paint").click();
  await ada.page.getByRole("button", { name: /^Paints/ }).click();
  await ada.page.getByRole("radio", { name: "Ground" }).check();
  await button(ada.page, "Water").click();
  const ground = (await ada.page.locator(".hold").boundingBox())!;
  // Chance lays out the places, so she paints where none of them is.
  const tops = await ada.page.locator("[data-mark]").evaluateAll((all) =>
    all.map((one) => one.getBoundingClientRect()).map(({ top, bottom }) => [top - 40, bottom + 40] as const),
  );
  const x = ground.x + ground.width / 2;
  let y = ground.y + 60;
  while (tops.some(([top, bottom]) => y > top && y < bottom)) y += 5;
  expect(y).toBeLessThan(ground.y + ground.height - 60);
  await ada.page.mouse.move(x - 150, y);
  await ada.page.mouse.down();
  await ada.page.mouse.move(x + 150, y + 10, { steps: 12 });
  await ada.page.mouse.up();
  await button(ada.page, "Finished painting").click();
  await ada.page.mouse.click(x, y + 5);
  await beside(ada.page, "What is picked").getByRole("button", { name: "Look" }).click();
  await ada.page.getByRole("textbox", { name: "Name", exact: true }).fill(lake);
  await ada.page.keyboard.press("Tab");
  await ada.page.keyboard.press("Escape");
  await button(ada.page, "Done").click();
  await saved(ada.page);
  await settings(ada.page);
  await ada.page.getByRole("link", { name: "Put it in the library" }).click();
  await expect(ada.page.getByRole("heading", { name: "What goes along" })).toBeVisible();
  await expect(box(ada.page, mill)).toBeChecked();
  // What others get is drawn from nothing but the copy.
  await expect(mark(ada.page, mill)).toBeVisible();
  await expect(mark(ada.page, "The Lantern Inn")).toBeVisible();
  await box(ada.page, "The Lantern Inn").uncheck();
  await expect(mark(ada.page, "The Lantern Inn")).toHaveCount(0);
  await box(ada.page, "The Lantern Inn").check();
  await expect(mark(ada.page, "The Lantern Inn")).toBeVisible();
  await box(ada.page, "With its text: The Lantern Inn").check();
  // The water goes along, and what it is called only if she says so.
  // The drawing leaves out a name that has no room, so the list says it.
  const seen = ada.page.getByRole("region", { name: "Everything that goes along" });
  await describe(ada.page, name);
  await expect(box(ada.page, lake)).not.toBeChecked();
  for (const goes of [false, true, false]) {
    await box(ada.page, lake).setChecked(goes);
    await button(ada.page, "Look it over").click();
    await expect(seen).toContainText(mill);
    if (goes) await expect(seen).toContainText(lake);
    else await expect(seen).not.toContainText(lake);
    await expect(ada.page.getByRole("img").first()).toBeVisible();
    await button(ada.page, "Change how it is described").click();
  }
  await shot(ada.page, "map-publish");
  await accessible(ada.page);
  const body = await publish(ada.page);
  expect(body).toContain(mill);
  expect(body).not.toContain(lake);
  expect(complaints).toEqual([]);
  // Neither the story nor its first map, whose id gives the story away.
  expect(body).not.toContain(story);
  expect(body).not.toContain(ada.email);
  expect(body).not.toMatch(/"(seed|markers|homes|thought_of|left_off)"/);

  // Sam has a story with a mill of the same name.
  await storyWith(sam.page, mill);
  await sam.page.goto("/#/library/maps");
  await sam.page.getByRole("searchbox").fill(name);
  await shot(sam.page, "map-wall");
  await sam.page.getByRole("link", { name }).click();
  await expect(mark(sam.page, mill)).toBeVisible();
  await mark(sam.page, mill).click();
  await expect(sam.page.getByRole("heading", { name: mill })).toBeVisible();
  await shot(sam.page, "map-item");
  await accessible(sam.page);

  await button(sam.page, "Put it in a story").click();
  await dialog(sam.page).getByRole("listitem").getByRole("button").first().click();
  await expect(box(sam.page, `${mill} is the same place`)).toBeVisible();
  await shot(sam.page, "map-into");
  await button(sam.page, "Put it there").click();
  await expect(sam.page.getByText("It is in your story")).toBeVisible();
  await sam.page.getByRole("link", { name: "Open your copy" }).click();
  // Hers comes with a number, and his own stays where it was.
  await expect(mark(sam.page, `${mill} (2)`)).toBeVisible();
  await shot(sam.page, "map-taken");
  await settings(sam.page);
  await dialog(sam.page, "The map").getByRole("button", { name: /^Open: / }).first().click();
  await expect(mark(sam.page, mill)).toBeVisible();
  await expect(mark(sam.page, "(2)")).toHaveCount(0);

  // Once more, and this time a new story begins with it.
  await sam.page.goto("/#/library/maps");
  await sam.page.getByRole("searchbox").fill(name);
  await sam.page.getByRole("link", { name }).click();
  await button(sam.page, "Use it in one more story").click();
  await sam.page.getByRole("radio", { name: "A new one" }).check();
  await dialog(sam.page).getByRole("radio").last().check();
  await button(sam.page, "Put it there").click();
  await sam.page.getByRole("link", { name: "Open your copy" }).click();
  await expect(mark(sam.page, mill)).toBeVisible();
  await expect(mark(sam.page, "The Lantern Inn")).toBeVisible();
  await button(sam.page, "Change the map").click();
  await sam.page.reload();
  await expect(mark(sam.page, mill)).toBeVisible();
  expect([...ada.problems, ...sam.problems]).toEqual([]);
});

test("a map is used in another story without the library", async ({ browser }) => {
  test.slow();
  const { page, problems } = await person(browser);
  const mill = `Mill ${own()}`;
  await storyWith(page, mill);
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await settings(page);
  await button(page, "Use it in another story").click();
  await expect(box(page, mill)).toBeChecked();
  await shot(page, "map-elsewhere");
  await button(page, "Pick the story").click();
  await dialog(page).getByRole("radio").last().check();
  await dialog(page).getByRole("textbox", { name: "What it is called" }).fill("The other side");
  await button(page, "Put it there").click();
  await expect(page.getByText("The map is in that story now.")).toBeVisible();
  await expect(mark(page, mill)).toBeVisible();
  await page.reload();
  await expect(mark(page, mill)).toBeVisible();
  expect(asked.filter((url) => url.includes("/api/library"))).toEqual([]);
  expect(problems).toEqual([]);
});

test("whatever lies in a hidden place shows only to those who ask", async ({ browser }) => {
  const { page, problems } = await person(browser);
  const [name, inn] = [`Coast ${own()}`, `Inn ${own()}`];
  const spot = (place: number, x: number, floor = 0) => ({ place, at: [x, 900], floor });
  const map = (called: string, inside: number | null, spots: object[], more: object) => ({
    name: called, inside, distance: "near", look: "drawn",
    theme: { from: "desert", name: "", colours: [], forms: [] },
    floors: [{ name: "" }], stairs: [], spots, within: [], ways: [], shapes: [], things: [], sown: [], ...more,
  });
  const hall = {
    ground: "room", points: [[100, 100], [900, 100], [900, 900], [100, 900]], mask: null, line: false,
    width: 0, height: 0, name: "Bone hall", form: "", colour: "", theme: "", floor: 1, belongs: 2,
  };
  const piece = (number: number, called: string, spoiler: boolean) => ({
    number, kind: { built_in: "place" }, name: called, summary: `About the ${called}`, picture: null,
    accent: null, tags: [], age: null, sections: [], importance: "standard", usage: {}, place: "auto",
    links: [], spoiler, plan: null, voice: null,
  });
  const item = {
    update: null, level: "sfw", themes: [], pictures: [], note: "",
    story: {
      kinds: [],
      books: [
        {
          name, summary: "", picture: null, tags: [], look_back: null, owner: null,
          pieces: [piece(1, "Smugglers cave", true), piece(2, "Crypt", false)],
        },
      ],
      body: {
        map: {
          name, summary: "", picture: null, tags: [], own: [],
          places: [{ named: inn }, { piece: 1 }, { piece: 2 }, { named: "Dark well" }],
          maps: [
            map(name, null, [spot(0, 900), spot(1, 2000, 1)], {
              floors: [{ name: "Beach" }, { name: "Under the cliff" }],
              within: [{ place: 2, inside: 1 }],
              shapes: [hall],
            }),
            map("Tunnels", 1, [spot(3, 900)], {}),
          ],
        },
      },
    },
  };
  const send = (path: string, body: object) =>
    page.evaluate(
      async ([path, body]) => {
        const headers = { "content-type": "application/json" };
        const answer = await fetch(`/api/library/${path}`, { method: "POST", headers, body });
        return { status: answer.status, ...((await answer.json()) as { id: string }) };
      },
      [path, JSON.stringify(body)] as const,
    );
  const creator = await send("creators/add", { name: `Ada ${own()}` });
  const { id } = await send("publish", { ...item, creator: creator.id });
  await page.goto(`/#/library/item/${id}`);

  await expect(mark(page, inn)).toBeVisible();
  const words = /cave|crypt|well|tunnels|bone hall|under the cliff/i;
  await expect(page.locator("main")).not.toContainText(words);
  await page.getByRole("radio", { name: "List" }).check();
  await expect(page.locator("main")).not.toContainText(words);
  await expect(page.locator("main")).toContainText(inn);
  await shot(page, "map-hidden");
  await page.getByRole("radio", { name: "Map", exact: true }).check();
  await button(page, "Show anyway").click();
  await expect(page.locator("main")).toContainText("Under the cliff");
  await page.getByRole("radio", { name: "List" }).check();
  for (const word of ["Smugglers cave", "Crypt"]) await expect(page.locator("main")).toContainText(word);
  await button(page, "Hide them").click();
  await expect(page.locator("main")).not.toContainText(words);
  expect(problems).toEqual([]);
});
