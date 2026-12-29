import { type Browser, expect, type Page, test } from "@playwright/test";
import { button, heading, invite, join, PASSWORD, settings, signIn, someone } from "./account/people";
import type {} from "./data/main";
import { expectAccessible, sizes } from "./gallery/checks";

// The page that settles what was changed in two places. Most of it runs on the
// records test page, because no screen can write all kinds of records yet.
test.use({ baseURL: "http://localhost:8093", contextOptions: { reducedMotion: "reduce" } });

type Draft = Parameters<Window["data"]["save"]>[0];

const wren = {
  name: "Wren",
  summary: "Runs the inn",
  importance: "standard",
  playable: false,
  sections: [
    { id: "0192c7a0-0000-7000-8000-000000000001", title: "Looks", text: "Copper hair" },
    { id: "0192c7a0-0000-7000-8000-000000000002", title: "Her past", text: "Nobody knows" },
  ],
};
const [looks, past] = wren.sections as [Section, Section];
type Section = (typeof wren.sections)[number];

async function device(browser: Browser, email?: string) {
  const page = await (await browser.newContext({ reducedMotion: "reduce" })).newPage();
  await page.goto("/");
  await page.waitForFunction(() => "inn" in window);
  const who = email ?? someone();
  if (email) {
    await page.evaluate((args) => window.inn.signIn(...args), [email, PASSWORD, true] as const);
  } else {
    const token = invite("e2e-records-data").split("#")[1]!;
    await page.evaluate((args) => window.inn.signUp(...args), [token, who, PASSWORD] as const);
  }
  // Not kept in step by itself, so that the two can drift apart.
  await page.evaluate(async () => {
    window.data = await window.inn.open();
  });
  return { page, email: who };
}

async function two(browser: Browser) {
  const here = await device(browser);
  const there = await device(browser, here.email);
  return { here: here.page, there: there.page };
}

const save = (page: Page, draft: Draft) => page.evaluate((one) => window.data.save(one), draft);
const remove = (page: Page, id: string) => page.evaluate((one) => window.data.remove(one), id);
const sync = (page: Page) => page.evaluate(() => window.data.sync());
const show = (page: Page) => page.evaluate(() => window.inn.showChanged(window.data));
const read = (page: Page, id: string) =>
  page.evaluate(async (one) => {
    const item = await window.data.get(one);
    return item?.state === "open" ? item.content : item?.state;
  }, id);

/** Both devices have it, then each changes it without the other knowing. */
async function disagree({ here, there }: { here: Page; there: Page }, mine: object, theirs: object) {
  const id = await save(here, { collection: "character", content: wren });
  await sync(here);
  await sync(there);
  await save(there, { id, collection: "character", content: { ...wren, ...theirs } });
  await sync(there);
  await save(here, { id, collection: "character", content: { ...wren, ...mine } });
  await sync(here);
  return id;
}

const choice = (page: Page, matter: string, side: string) =>
  page.getByRole("group", { name: matter }).getByRole("radio", { name: side });

test("what fits goes together, the rest is asked, and it can be looked at again", async ({
  browser,
}) => {
  const both = await two(browser);
  const { here, there } = both;
  const id = await disagree(
    both,
    { name: "Wren Holt", summary: "Dry humour", sections: [{ ...looks, text: "Red hair" }, past] },
    { importance: "critical", summary: "Long memory", sections: [{ ...looks, text: "Grey hair" }, past] },
  );
  await show(here);
  await expect(heading(here, "Wren Holt was changed in two places")).toBeVisible();
  await expect(here.getByText("2 other changes fitted together by themselves.")).toBeVisible();
  await expect(here.getByText("2 still to choose")).toBeVisible();
  await expect(button(here, "Keep these")).toBeDisabled();
  await expect(here.getByText("Nobody knows")).toHaveCount(0);
  for (const viewport of Object.values(sizes)) {
    await here.setViewportSize(viewport);
    await expectAccessible(here);
  }

  await choice(here, "Looks", "On another device").check();
  await choice(here, "In one line", "On this device").check();
  await expect(here.getByText("All chosen")).toBeVisible();
  // A change that comes in meanwhile, about something else, leaves the choices.
  await there.evaluate(
    async ([one, title]) => {
      const item = await window.data.get(one!);
      if (item?.state !== "open") throw new Error("It does not open");
      const content = { ...(item.content as object), playable: true, title };
      await window.data.save({ id: one!, collection: "character", content });
      await window.data.sync();
    },
    [id, "Innkeeper"],
  );
  await sync(here);
  await expect(here.getByText("4 other changes fitted together")).toBeVisible();
  await expect(here.getByText("All chosen")).toBeVisible();
  await button(here, "Keep these").click();
  await expect(heading(here, "Wren Holt is whole again")).toBeVisible();
  const whole = {
    ...wren,
    name: "Wren Holt",
    importance: "critical",
    playable: true,
    title: "Innkeeper",
    summary: "Dry humour",
    sections: [{ ...looks, text: "Grey hair" }, past],
  };
  expect(await read(here, id)).toEqual(whole);

  await button(here, "Look at it again").click();
  await expect(choice(here, "Looks", "On another device")).toBeChecked();
  await choice(here, "Looks", "On this device").check();
  await button(here, "Keep these").click();
  await expect(heading(here, "Wren Holt is whole again")).toBeVisible();
  await sync(here);
  await sync(there);
  expect(await read(there, id)).toEqual({ ...whole, sections: [{ ...looks, text: "Red hair" }, past] });
});

test("changes that do not touch each other need nobody", async ({ browser }) => {
  const both = await two(browser);
  const id = await disagree(both, { name: "Wren Holt" }, { summary: "Dry humour" });
  await show(both.here);
  await expect(heading(both.here, "Nothing to choose")).toBeVisible();
  expect(await read(both.here, id)).toEqual({ ...wren, name: "Wren Holt", summary: "Dry humour" });
});

test("what was deleted in one place can stay or go", async ({ browser }) => {
  const { here, there } = await two(browser);
  const make = (name: string) => save(here, { collection: "character", content: { ...wren, name } });
  const [stays, goes, back] = [await make("Ada"), await make("Bram"), await make("Cleo")];
  const book = await save(here, { collection: "lorebook", content: { name: "The coast" } });
  const other = await save(here, { collection: "lorebook", content: { name: "The hills" } });
  const lore = await save(here, { collection: "lore", parent: book, content: { name: "The lamp" } });
  await sync(here);
  await sync(there);
  for (const id of [stays, goes, book]) await remove(there, id);
  await save(there, { id: back, collection: "character", content: { ...wren, name: "Cleo Marsh" } });
  await sync(there);
  for (const id of [stays, goes]) {
    await save(here, { id, collection: "character", content: { ...wren, name: id === stays ? "Ada" : "Bram", age: 40 } });
  }
  await remove(here, back);
  await save(here, { id: lore, collection: "lore", parent: book, content: { name: "The lamp", text: "Lit" } });
  await sync(here);
  await show(here);
  await expect(heading(here, "4 things were changed in two places")).toBeVisible();
  await expectAccessible(here);

  const settleOne = async (name: string, press: string) => {
    await here.getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await button(here, press).click();
  };
  await settleOne("Ada", "Keep it");
  await expect(heading(here, "3 things were changed in two places")).toBeVisible();
  await settleOne("Bram", "Delete it");
  await settleOne("Cleo Marsh", "Keep it");
  await expect(heading(here, "The lamp was changed in two places")).toBeVisible();
  await expect(button(here, "Move it there")).toBeDisabled();
  await here.getByLabel("Lorebook").selectOption("The hills");
  await button(here, "Move it there").click();
  await expect(heading(here, "That is settled")).toBeVisible();

  await sync(here);
  await sync(there);
  expect(await read(there, stays)).toMatchObject({ name: "Ada", age: 40 });
  expect(await read(there, goes)).toBeUndefined();
  expect(await read(there, back)).toMatchObject({ name: "Cleo Marsh" });
  const kept = await there.evaluate((one) => window.data.list("lore", one), other);
  expect(kept).toHaveLength(1);
});

test("what was written in a story that is gone goes in one step", async ({ browser }) => {
  const { here, there } = await two(browser);
  const story = await save(here, { collection: "chat", content: { name: "The ferry" } });
  await sync(here);
  await sync(there);
  await remove(there, story);
  await sync(there);
  for (const text of ["Good evening", "The lamp is out", "Then we wait"]) {
    await save(here, { collection: "message", parent: story, content: { name: "Wren", text } });
  }
  await sync(here);
  await show(here);
  await expect(heading(here, "Written in a story that was deleted")).toBeVisible();
  await expect(here.getByRole("region", { name: "What you wrote" })).toContainText("The lamp is out");
  await expectAccessible(here);
  await button(here, "Let all 3 go too").click();
  await expect(heading(here, "That is settled")).toBeVisible();
  expect(await here.evaluate(() => window.data.unsent())).toBe(0);
});

for (const first of ["the message", "the story"]) {
  test(`the story's own record goes along, with ${first} changed first`, async ({ browser }) => {
    const { here, there } = await two(browser);
    const story = await save(here, { collection: "chat", content: { name: "The ferry" } });
    const other = await save(here, { collection: "character", content: wren });
    await sync(here);
    await sync(there);
    for (const id of [story, other]) await remove(there, id);
    await sync(there);
    const write = [
      () => save(here, { collection: "message", parent: story, content: { name: "Wren", text: "Good evening" } }),
      () => save(here, { id: story, collection: "chat", content: { name: "The ferry", newest: 2 } }),
    ];
    if (first === "the story") write.reverse();
    for (const one of write) await one();
    await save(here, { id: other, collection: "character", content: { ...wren, age: 40 } });
    await sync(here);
    await show(here);
    await expect(heading(here, "2 things were changed in two places")).toBeVisible();
    await here.getByRole("button", { name: /^(?!Wren)/ }).first().click();
    await expect(here.getByRole("region", { name: "What you wrote" })).toContainText("Good evening");
    await button(here, "Let it go too").click();
    await expect(heading(here, "Wren was changed in two places")).toBeVisible();
    await button(here, "Delete it").click();
    await expect(heading(here, "That is settled")).toBeVisible();
    expect(await here.evaluate(() => window.data.unsent())).toBe(0);
    expect(await read(here, story)).toBeUndefined();
  });
}

test("the app says so on every page, and nothing about it stands in the address", async ({
  browser,
}) => {
  const app = { baseURL: "http://localhost:8080" };
  const page = await (await browser.newContext(app)).newPage();
  const { email } = await join(page);
  const services = async (on: Page) => {
    await settings(on).click();
    await on.getByRole("main").getByRole("link", { name: "AI services" }).click();
  };
  await services(page);
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await page.getByLabel("Address").fill("http://127.0.0.1:9/v1");
  await button(page, "Connect").click();
  await button(page, "Save anyway").click();
  await expect(page.getByRole("article", { name: "Ollama" })).toBeVisible();

  const other = await browser.newPage(app);
  await signIn(other, email);
  await services(other);
  await expect(other.getByRole("article", { name: "Ollama" })).toBeVisible();
  const rename = async (on: Page, name: string) => {
    await on.getByRole("article", { name: "Ollama" }).getByRole("button", { name: "Change" }).click();
    await on.getByLabel("Name", { exact: true }).fill(name);
    await button(on, "Connect").click();
    await button(on, "Save anyway").click();
  };
  await page.context().setOffline(true);
  await rename(page, "Kitchen");
  // It has to have arrived, or the other page would be the one that is asked.
  const sent = other.waitForResponse("**/api/records/batch");
  await rename(other, "Attic");
  await expect(other.getByRole("article", { name: "Attic" })).toBeVisible();
  expect((await sent).ok()).toBe(true);
  await page.context().setOffline(false);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

  await expect(page.getByText("One thing was changed in two places")).toBeVisible();
  await page.getByRole("link", { name: "Choose", exact: true }).click();
  await expect(heading(page, "Kitchen was changed in two places")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#/changed");
  await expect(page).toHaveTitle("Changed in two places · InnKeeper");
  await expect(page.getByText("One thing was changed in two places")).toHaveCount(0);
  await expectAccessible(page);
  await choice(page, "Name", "On another device").check();
  await button(page, "Keep these").click();
  await services(page);
  await expect(page.getByRole("article", { name: "Attic" })).toBeVisible();
});
