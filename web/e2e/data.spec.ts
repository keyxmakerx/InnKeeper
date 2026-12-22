import { type Browser, expect, type Page, test } from "@playwright/test";
import { invite, PASSWORD, someone } from "./account/people";
import type {} from "./data/main";

test.use({ baseURL: "http://localhost:8093" });

const SECRET = "Wren hides the brass key";

/** Loads the page and starts keeping this tab in step. */
async function begin(page: Page): Promise<void> {
  await page.evaluate(async () => {
    window.data = await window.inn.open();
    window.data.start();
  });
}

async function load(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForFunction(() => "inn" in window);
}

/** A browser of its own, with someone new signed in. */
async function join(browser: Browser): Promise<{ page: Page; email: string }> {
  const page = await (await browser.newContext()).newPage();
  const email = someone();
  await load(page);
  const token = invite("e2e-records-data").split("#")[1]!;
  await page.evaluate((args) => window.inn.signUp(...args), [token, email, PASSWORD] as const);
  await begin(page);
  return { page, email };
}

async function secondDevice(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await load(page);
  await page.evaluate((args) => window.inn.signIn(...args), [email, PASSWORD, true] as const);
  await begin(page);
  return page;
}

const save = (page: Page, content: string, id?: string) =>
  page.evaluate((draft) => window.data.save(draft), { collection: "chat" as const, content, id });

const contents = (page: Page) =>
  page.evaluate(async () => {
    const items = await window.data.list("chat");
    return items.map((item) => (item.state === "open" ? item.content : item.state)).sort();
  });

/** Comes back to the tab, which makes it look for news. */
const look = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

test("two devices stay in step, and nothing readable leaves either", async ({ browser }) => {
  const { page: phone, email } = await join(browser);
  const laptop = await secondDevice(browser, email);
  const sent: string[] = [];
  for (const page of [phone, laptop]) {
    page.on("request", (request) => sent.push(request.url(), request.postData() ?? ""));
  }

  const id = await save(phone, SECRET);
  await expect.poll(() => phone.evaluate(() => window.data.unsent())).toBe(0);
  await look(laptop);
  await expect.poll(() => contents(laptop)).toEqual([SECRET]);

  // Written without a connection, and sent by itself when it returns.
  await laptop.context().setOffline(true);
  await save(laptop, `${SECRET} again`, id);
  expect(await laptop.evaluate(() => window.data.unsent())).toBe(1);
  await laptop.context().setOffline(false);
  await expect.poll(() => laptop.evaluate(() => window.data.unsent())).toBe(0);
  await look(phone);
  await expect.poll(() => contents(phone)).toEqual([`${SECRET} again`]);

  expect(sent.some((text) => text.includes(id))).toBe(true);
  const encoded = Buffer.from(SECRET).toString("base64").slice(0, 28);
  for (const text of sent) {
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(encoded);
  }
});

test("a change on both devices is a conflict that keeps both texts", async ({ browser }) => {
  const { page: phone, email } = await join(browser);
  const id = await save(phone, "first");
  await phone.evaluate(() => window.data.sync());
  const laptop = await secondDevice(browser, email);
  await expect.poll(() => contents(laptop)).toEqual(["first"]);

  await laptop.context().setOffline(true);
  await save(laptop, "from the laptop", id);
  await save(phone, "from the phone", id);
  await phone.evaluate(() => window.data.sync());
  await laptop.context().setOffline(false);
  const conflicts = () => laptop.evaluate(async () => (await window.data.conflicts()).length);
  await expect.poll(conflicts).toBe(1);

  await laptop.evaluate((id) => window.data.pick(id, "mine"), id);
  await laptop.evaluate(() => window.data.sync());
  await phone.evaluate(() => window.data.sync());
  for (const page of [phone, laptop]) {
    expect(await contents(page)).toEqual(["from the laptop", "from the phone"]);
  }
});

test("the encrypted copy is there after a reload, without the server", async ({ browser }) => {
  const { page } = await join(browser);
  await save(page, SECRET);
  await page.evaluate(() => window.data.sync());

  await page.route("**/api/records/**", (route) => route.abort());
  await load(page);
  await page.evaluate(() => window.inn.start());
  await begin(page);
  expect(await contents(page)).toEqual([SECRET]);

  const kept = await page.evaluate(async () => {
    const found: unknown[] = [];
    for (const { name } of await indexedDB.databases()) {
      if (!name?.startsWith("innkeeper-records-")) continue;
      const db = await new Promise<IDBDatabase>((resolve) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
      });
      for (const store of db.objectStoreNames) {
        found.push(
          await new Promise((resolve) => {
            const request = db.transaction(store).objectStore(store).getAll();
            request.onsuccess = () => resolve(request.result);
          }),
        );
      }
      db.close();
    }
    return JSON.stringify(found);
  });
  expect(kept).toContain('"collection":"chat"');
  expect(kept).not.toContain(SECRET);
  expect(kept).not.toContain(Buffer.from(SECRET).toString("base64").slice(0, 28));
});

test("tabs share one copy, and lose it together", async ({ browser }) => {
  const { page: one } = await join(browser);
  const two = await one.context().newPage();
  await load(two);
  await two.evaluate(() => window.inn.start());
  await begin(two);

  // The second tab hears of it without asking the server.
  await two.route("**/api/records/**", (route) => route.abort());
  await save(one, "shared");
  await expect.poll(() => contents(two)).toEqual(["shared"]);

  // Many changes from both tabs at once, one sync at a time.
  await two.unroute("**/api/records/**");
  await Promise.all(
    [one, two].flatMap((page) => ["a", "b", "c"].map((text) => save(page, text))),
  );
  for (const page of [one, two]) await page.evaluate(() => window.data.sync());
  for (const page of [one, two]) {
    expect(await contents(page)).toEqual(["a", "a", "b", "b", "c", "c", "shared"]);
    expect(await page.evaluate(() => window.data.unsent())).toBe(0);
  }

  await one.evaluate(() => window.data.forget());
  const problem = () => two.evaluate(() => window.data.problem);
  await expect.poll(problem).toBe("closed");
  const left = await two.evaluate(() => indexedDB.databases());
  expect(left.filter(({ name }) => name?.startsWith("innkeeper-records-"))).toEqual([]);
});

test("locking one tab closes the records in every tab", async ({ browser }) => {
  const { page: one } = await join(browser);
  const two = await one.context().newPage();
  await load(two);
  await two.evaluate(() => window.inn.start());
  await begin(two);
  await one.evaluate(() => window.inn.lock());
  for (const page of [one, two]) {
    await expect.poll(() => page.evaluate(() => window.data.problem)).toBe("closed");
  }
});
