import { readFileSync } from "node:fs";
import { join as path } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { button, join, someone } from "./account/people";
import { cutOff, expectAccessible } from "./gallery/checks";

// One library with the other tests, so everything in here has names of its own.
const base = "http://localhost:8094";
const looks = ["velvet", "block", "ink"] as const;
const sizes = { phone: { width: 411, height: 801 }, computer: { width: 1280, height: 860 } } as const;
const pictures = process.env.PICTURES;
const own = () => Math.random().toString(36).slice(2, 8).replace(/\d/g, "x");

const art = path(import.meta.dirname, "../src/ui/scenes");
const [circus, watch, market] = ["inn", "hall", "dungeon"].map((name) => path(art, `${name}.webp`)) as [string, string, string];
const faces: string[] = [];

/** The names on faces and scenes are made up. */
const cast = ["Maren", "Tam", "Rook", "Osric", "Wilhelmina Featherstone"];
const accents = ["teal", "gold", "blue", "pink", "green"];
const section = (title: string, text: string) => ({ title, text, reader: "everyone", place: null, shows: null });
const person = (number: number, name: string, picture: number | null) => ({
  number, kind: { built_in: "person" }, name, summary: `${name} knows where the tent goes at night.`,
  picture, accent: accents[number % 5], tags: [], age: 34, sections: [section("Personality", "Patient, and a poor liar.")],
  importance: "standard", usage: {}, place: "auto", links: [], spoiler: false, plan: null,
  voice: { called: name, openings: [], examples: "", talkativeness: 50, wordiness: "usual", playable: true },
});

const send = (page: Page, where: string, body: object) =>
  page.evaluate(
    async ([where, body]) => {
      const headers = { "content-type": "application/json" };
      const answer = await fetch(`/api/library/${where}`, { method: "POST", headers, body });
      if (!answer.ok) throw new Error(`${where}: ${answer.status} ${await answer.text()}`);
      return (await answer.json()) as { id: string };
    },
    [where, JSON.stringify(body)] as const,
  );

/** Only the picture itself. The server refuses whatever a program wrote behind it. */
function plain(file: string): Buffer {
  const whole = readFileSync(file);
  const picture = whole.subarray(0, 20 + whole.readUInt32LE(16));
  picture.writeUInt32LE(picture.length - 8, 4);
  return picture;
}

const upload = async (page: Page, file: string) => {
  const answer = await page.request.put("/api/library/pictures", {
    data: plain(file),
    headers: { origin: base, "content-type": "application/octet-stream" },
  });
  expect(answer.ok(), await answer.text()).toBe(true);
  return ((await answer.json()) as { id: string }).id;
};

async function publish(page: Page, creator: string, tags: string[], name: string, summary: string, file: string | null, level = "sfw") {
  const ids = file ? [await upload(page, file)] : [];
  for (const face of faces) ids.push(await upload(page, face));
  const scene = {
    name, summary, tags, picture: file ? 0 : null, groups: [], narrator: { style: "none", instructions: "" }, turns: { order: "natural", most: 3, repeat: false },
    page: { accent: "gold", blocks: [] },
    sections: [section("Where things stand", "The tent went up at dusk, and the last ticket is in your hand.")],
    cast: cast.map((one, at) => ({ piece: person(at + 1, one, faces[at] ? at + (file ? 1 : 0) : null), importance: null, group: null })),
    openings: [{ title: "The gate", text: "“You are late,” says Maren, and holds the rope aside.", speaker: 1, stage: [1], stamp: null }],
  };
  const story = { kinds: [], books: [], body: { scene } };
  const item = { update: null, creator, level, themes: [], pictures: ids, note: "", story };
  return send(page, "publish", item);
}

test("finding, reading and publishing stand the same in every look", async ({ browser }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({
    baseURL: base,
    reducedMotion: "reduce",
    deviceScaleFactor: pictures ? 2 : 1,
  });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  await join(page, someone(), "e2e-story-data");
  const word = own();
  const { id: creator } = await send(page, "creators/add", { name: `Wen ${word}` });
  await publish(page, creator, ["mystery", "winter"], `Salt Market ${word}`, "Everybody here sells something they stole.", market);
  await publish(page, creator, ["cosy"], `A lighthouse with no picture ${word}`, "The lamp is lit, and nobody lit it.", null);
  await publish(page, creator, ["mystery"], `The Long Watch ${word}`, "Somebody has to stay awake.", watch);
  await page.goto("/#/");
  await button(page, "Write a story").click();
  await expect(page).toHaveURL(/\/write$/);

  /** The page, in every look, in light and dark, on a phone and a computer. */
  const see = async (name: string) => {
    const orders: string[] = [];
    for (const look of looks) {
      for (const [size, box] of Object.entries(sizes)) {
        await page.setViewportSize(box);
        for (const colorScheme of ["dark", "light"] as const) {
          await page.emulateMedia({ colorScheme });
          await page.evaluate((look) => (document.documentElement.dataset.look = look), look);
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(150);
          const where = `${name}, ${look}, ${size}, ${colorScheme}`;
          expect(await cutOff(page), where).toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), where).toBeLessThanOrEqual(0);
          const beside = await page.locator("main").evaluate((main) => main.scrollWidth - main.clientWidth);
          expect(beside, where).toBeLessThanOrEqual(0);
          await expectAccessible(page);
          if (pictures) await page.screenshot({ path: `${pictures}/${name}-${look}-${size}-${colorScheme}.png` });
        }
        if (size === "phone") orders.push(await page.locator("main").innerText());
      }
    }
    // The same words in the same order. Some looks write them in capitals.
    expect(new Set(orders.map((one) => one.toLowerCase().replace(/\s+/g, " "))).size, name).toBe(1);
  };

  const feature = page.getByRole("region", { name: `The Last Circus ${word}` });
  let id = "";
  // The newest one stands on top, and another test may publish one right after this.
  await expect(async () => {
    await page.goto("/#/");
    ({ id } = await publish(
      page, creator, ["cosy", "mystery", "romance"], `The Last Circus ${word}`,
      "It only comes to towns that are about to be forgotten. You sold the last ticket, and it was yours.", circus,
    ));
    await page.goto("/#/library");
    await expect(feature.locator("img")).toBeVisible({ timeout: 3000 });
  }).toPass();
  await see("find");
  // A tag leaves what has it, and a second press shows everything again.
  const tag = button(page, "cosy");
  await tag.click();
  await expect(tag).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("link", { name: `The Long Watch ${word}` })).toHaveCount(0);
  await expect(page.getByRole("link", { name: `A lighthouse with no picture ${word}` })).toBeVisible();
  // It shows what will stand behind it while it is played.
  await expect(page.getByRole("link", { name: `A lighthouse with no picture ${word}` }).locator("img")).toBeVisible();
  await tag.click();
  await expect(page.getByRole("link", { name: `The Long Watch ${word}` })).toBeVisible();

  await page.goto(`/#/library/item/${id}`);
  await expect(page.getByRole("heading", { name: "Who you meet" })).toBeVisible();
  await see("item");

  await page.goto("/#/library/publish");
  await page.getByRole("radio", { name: "Stories" }).check();
  await page.getByRole("list", { name: "What you have" }).getByRole("button").first().click();
  await page.getByRole("radio", { name: "SFW" }).first().check();
  await page.getByRole("radio", { name: "By the fire" }).check();
  await expect(page.locator(".chosen img")).toBeVisible();
  await expect(button(page, "Look it over")).toBeEnabled();
  await see("publish");
  await button(page, "Look it over").click();
  await expect(page.getByText(/^Nothing of yours was found/)).toBeVisible();
  await see("look-over");

  // Keeping leaves the reader where they are. Playing goes on to the beginning.
  await page.getByRole("main").getByRole("link", { name: "Find" }).click();
  const leave = page.getByRole("dialog", { name: "Leave this page?" });
  await leave.getByRole("button").filter({ hasNotText: "Stay" }).first().click();
  await button(page, "romance").click();
  await button(page, "Keep for later").click();
  await expect(feature.getByRole("link", { name: "Open your collection" })).toBeVisible();
  await button(page, "Play").click();
  await expect(page).toHaveURL(/#\/begin\//);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(problems).toEqual([]);
});

test("whoever follows a creator is told what is new, and nobody else learns of it", async ({ browser }) => {
  test.setTimeout(120_000);
  const options = { baseURL: base, reducedMotion: "reduce", deviceScaleFactor: pictures ? 2 : 1 } as const;
  const [ada, sam] = [await (await browser.newContext(options)).newPage(), await (await browser.newContext(options)).newPage()];
  const problems: string[] = [];
  sam.on("pageerror", (error) => problems.push(error.message));
  for (const page of [ada, sam]) await join(page, someone(), "e2e-story-data");
  const word = own();
  const { id: wen } = await send(ada, "creators/add", { name: `Wen ${word}` });
  const { id: mira } = await send(ada, "creators/add", { name: `Mira ${word}` });
  const { id: first } = await publish(ada, wen, [], `Old Pier ${word}`, "The tide has been late all week.", null);
  await publish(ada, wen, [], `Shut Door ${word}`, "It was open yesterday.", null, "nsfw");

  const asked: string[] = [];
  sam.on("request", (request) => asked.push(`${request.method()} ${request.url()} ${request.postData() ?? ""}`));
  await sam.goto(`/#/library/item/${first}`);
  // Nobody gave it a picture, and it is not a blank band.
  await expect(sam.locator("article header img")).toBeVisible();
  const follow = sam.getByRole("button", { name: `Follow Wen ${word}` });
  await follow.click();
  await expect(follow).toHaveAttribute("aria-pressed", "true");

  await publish(ada, wen, [], `Red Buoy ${word}`, "Something is tied to it.", null);
  await publish(ada, wen, [], `Late Ferry ${word}`, "Nobody gets off.", null, "nsfw");
  await publish(ada, mira, [], `Glass Garden ${word}`, "Do not run.", null);
  await sam.goto("/#/library");
  const news = sam.locator(".notice").filter({ hasText: "New from people you follow" }).last();
  await expect(news).toContainText(`Red Buoy ${word}`);
  // Neither what stood there before, nor what is hidden from Sam, nor somebody else's.
  await expect(news.getByRole("link")).toHaveCount(1);
  for (const look of pictures ? looks : (["velvet"] as const)) {
    for (const [size, box] of Object.entries(sizes)) {
      await sam.setViewportSize(box);
      await sam.evaluate((look) => (document.documentElement.dataset.look = look), look);
      await sam.waitForTimeout(150);
      expect(await cutOff(sam), `${look}, ${size}`).toEqual([]);
      await expectAccessible(sam);
      if (pictures) await sam.screenshot({ path: `${pictures}/news-${look}-${size}.png` });
    }
  }
  const saves = () => asked.filter((one) => one.includes("/api/records/batch")).length;
  const before = saves();
  await news.getByRole("link").click();
  await expect(sam.getByRole("heading", { level: 1, name: `Red Buoy ${word}` })).toBeVisible();
  // Seen is what has arrived, and the name was in the list already.
  await expect(sam.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
  if (pictures) await sam.screenshot({ path: `${pictures}/follow-item.png` });
  await sam.goto("/#/library");
  await expect(sam.getByRole("button", { name: /^People you follow/ })).toBeVisible();
  await expect(sam.getByText("New from people you follow")).toHaveCount(0);
  // Looking saves nothing by itself.
  await sam.waitForTimeout(1000);
  expect(saves()).toBe(before);

  // With NSFW turned on, only what came since is new, and not what was there already.
  await sam.getByRole("button", { name: /You see/ }).click();
  await sam.getByRole("switch", { name: /NSFW/ }).check();
  await sam.keyboard.press("Escape");
  await expect(news).toContainText(`Late Ferry ${word}`);
  await expect(news.getByRole("link")).toHaveCount(1);
  await button(sam, "I have seen these").click();
  await expect(sam.getByText("New from people you follow")).toHaveCount(0);
  await sam.reload();
  // What was only looked at had not been saved yet, so it is new once more. The rest stays seen.
  await expect(news).toContainText(`Red Buoy ${word}`);
  await expect(news.getByRole("link")).toHaveCount(1);
  await button(sam, "I have seen these").click();
  await expect(sam.getByText("New from people you follow")).toHaveCount(0);
  await sam.reload();
  await expect(sam.getByRole("button", { name: /^People you follow/ })).toBeVisible();
  await expect(sam.getByText("New from people you follow")).toHaveCount(0);

  await sam.getByRole("button", { name: /^People you follow/ }).click();
  await follow.click();
  await expect(sam.getByRole("button", { name: /^People you follow/ })).toHaveCount(0);
  await publish(ada, wen, [], `Last Lamp ${word}`, "It is still burning.", null);
  await sam.goto("/#/collection");
  await sam.goto("/#/library");
  await expect(sam.getByRole("link", { name: `Last Lamp ${word}` })).toBeVisible();
  await expect(sam.getByText("New from people you follow")).toHaveCount(0);

  // No request names a creator, or says that somebody follows one.
  expect(asked.filter((one) => one.includes(wen) || one.includes(mira) || /follow/i.test(one))).toEqual([]);
  expect(problems).toEqual([]);
});
