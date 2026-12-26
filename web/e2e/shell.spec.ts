import { type Browser, expect, type Page, test } from "@playwright/test";
import { button, heading, inside, join, leave, password, PASSWORD, signIn } from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

test.use({ contextOptions: { reducedMotion: "reduce" } });

const link = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("link", { name });

test("each screen has an address that the server never sees", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  const { email } = await join(page);
  await expect(heading(page, "Your stories")).toBeVisible();

  await link(page, "Settings").click();
  await expect(heading(page, "Settings")).toBeVisible();
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page).toHaveTitle("Settings · InnKeeper");
  await expect(page.getByText(email)).toBeVisible();
  await expect(link(page, "Settings")).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(heading(page, "Your stories")).toBeVisible();

  await page.goto("/#/story/aaaaaaaa-0000-4000-8000-000000000001/write/more");
  await expect(heading(page, "Nothing here")).toBeVisible();
  await page.reload();
  await expect(heading(page, "Nothing here")).toBeVisible();
  await page.getByRole("link", { name: "Your stories" }).click();
  await expect(heading(page, "Your stories")).toBeVisible();
  expect(asked.filter((url) => url.includes("story"))).toEqual([]);
});

test("a form with something typed asks before it is left", async ({ page }) => {
  await join(page);
  await page.goto("/#/services");
  await button(page, "Add a service").click();
  // A pick is not typing.
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await link(page, "Settings").click();
  await expect(heading(page, "Settings")).toBeVisible();
  await page.goBack();

  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  const typed = page.getByLabel("Address");
  await typed.fill("http://127.0.0.1:9/v1");
  const asks = page.getByRole("dialog", { name: "Leave this page?" });
  await link(page, "Home").click();
  await expect(asks).toBeVisible();
  await expect(page).toHaveURL(/#\/services$/);
  await expectAccessible(page);
  await button(page, "Stay here").click();
  await expect(asks).toBeHidden();
  await expect(typed).toHaveValue("http://127.0.0.1:9/v1");

  // The browser's own back button, and Escape for staying.
  await page.goBack();
  await expect(asks).toBeVisible();
  await expect(page).toHaveURL(/#\/services$/);
  await page.keyboard.press("Escape");
  await expect(typed).toHaveValue("http://127.0.0.1:9/v1");
  await expect(heading(page, "AI services")).toBeVisible();

  await page.goBack();
  await button(page, "Leave").click();
  await expect(heading(page, "Your stories")).toBeVisible();
  // Forward is the form's page still, as after any step back, and empty.
  await page.goForward();
  await expect(heading(page, "AI services")).toBeVisible();
  await expect(typed).toBeHidden();

  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await typed.fill("http://127.0.0.1:9/v1");
  await link(page, "Home").click();
  await button(page, "Leave").click();
  await expect(heading(page, "Your stories")).toBeVisible();
  await page.goBack();
  await expect(heading(page, "AI services")).toBeVisible();
  await expect(asks).toBeHidden();

  // An invitation to a story takes the page whatever is typed: by then it is out of the address.
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await typed.fill("http://127.0.0.1:9/v1");
  await page.goto("/#join=abc");
  await expect(page).toHaveTitle("Invited to play · InnKeeper");
  await expect(page).toHaveURL(/\/$/);
  await expect(asks).toBeHidden();
  await expect(typed).toBeHidden();
  await link(page, "Settings").click();
  await expect(heading(page, "Settings")).toBeVisible();
  await page.goto("/#/services");

  // Closing the tab or loading the page again is asked about by the browser itself.
  await button(page, "Add a service").click();
  await page.getByLabel("Service", { exact: true }).selectOption("Ollama");
  await typed.fill("http://127.0.0.1:9/v1");
  const kinds: string[] = [];
  page.on("dialog", (dialog) => {
    kinds.push(dialog.type());
    void dialog.accept();
  });
  await page.reload();
  expect(kinds).toEqual(["beforeunload"]);
});

test("unlocking leads back to the same screen, signing out to the start", async ({ page }) => {
  const { email } = await join(page);
  await leave(page, "Lock");
  await password(page).fill(PASSWORD);
  await button(page, "Unlock").click();
  await expect(heading(page, "Settings")).toBeVisible();
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await signIn(page, email);
  await expect(heading(page, "Your stories")).toBeVisible();
});

test("light or dark is kept on the device, also before signing in", async ({ page }) => {
  await join(page);
  await link(page, "Settings").click();
  await page.getByRole("radio", { name: "Dark" }).check();
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  expect(await theme()).toBe("dark");
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.reload();
  await expect(heading(page, "Sign in")).toBeVisible();
  expect(await theme()).toBe("dark");
});

test("a look and standing still are kept on the device", async ({ page }) => {
  await join(page);
  await page.goto("/#/settings/reading");
  await page.getByRole("switch", { name: "Movement" }).uncheck();
  await link(page, "Settings").click();
  await page.getByRole("radio", { name: "Ink" }).check();
  const told = () =>
    page.evaluate(() => {
      const { dataset } = document.documentElement;
      return [dataset.look, dataset.lines, "still" in dataset];
    });
  expect(await told()).toEqual(["ink", "text", true]);
  // A look brings its own lines, until somebody picks some.
  await page.getByRole("radio", { name: "Block" }).check();
  expect(await told()).toEqual(["block", "cards", true]);
  await page.getByRole("radio", { name: "Bubbles" }).check();
  await page.getByRole("radio", { name: "Ink" }).check();
  await page.reload();
  await expect(heading(page, "Settings")).toBeVisible();
  expect(await told()).toEqual(["ink", "bubbles", true]);
});

async function lookAt(browser: Browser, size: keyof typeof sizes, colorScheme: "light" | "dark") {
  const context = await browser.newContext({ viewport: sizes[size], colorScheme });
  const page = await context.newPage();
  await join(page);
  for (const [name, title] of [
    ["Home", "Your stories"],
    ["Settings", "Settings"],
  ] as const) {
    await link(page, name).click();
    await expect(heading(page, title)).toBeVisible();
    await expectAccessible(page);
    if (process.env.PICTURES) {
      await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
    }
  }
  await inside(page);
  await context.close();
}

for (const size of ["computer", "phone"] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`the start page and settings are easy to use: ${size}, ${colorScheme}`, async ({ browser }) =>
      lookAt(browser, size, colorScheme));
  }
}

/** No screen writes anything yet, so a change is put straight into the store. */
async function addUnsent(page: Page) {
  await page.evaluate(async () => {
    const name = (await indexedDB.databases()).find((one) => one.name?.startsWith("innkeeper-records-"));
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open(name!.name!);
      request.onsuccess = () => resolve(request.result);
    });
    const change = database.transaction("pending", "readwrite");
    change.objectStore("pending").put({
      id: "aaaaaaaa-0000-4000-8000-000000000001",
      collection: "chat",
      parent: "",
      base: 0,
      blob: "",
      sent: [],
      conflict: 0,
      order: 1,
    });
    await new Promise((resolve) => (change.oncomplete = resolve));
    database.close();
  });
}

/** How many encrypted copies this browser keeps. */
const copies = (page: Page) =>
  page.evaluate(
    async () =>
      (await indexedDB.databases()).filter((one) => one.name?.startsWith("innkeeper-records-")).length,
  );

test("changes that have not been sent are not lost by signing out", async ({ context, page }) => {
  // Before anything is saved, so that only one change waits.
  await context.route("**/api/records/**", (route) => route.abort());
  await join(page);
  await link(page, "Settings").click();
  await addUnsent(page);
  await button(page, "Sign out").click();
  const dialog = page.getByRole("dialog", { name: "Some changes are only on this device" });
  await expect(dialog.getByText("One change has not reached the server yet.")).toBeVisible();
  await expectAccessible(page);
  await button(page, "Stay signed in").click();
  await expect(page.getByText("No connection. Your changes stay on this device")).toBeVisible();

  await button(page, "Sign out").click();
  await button(page, "Sign out and delete").click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await expect.poll(() => copies(page)).toBe(0);
});

test("signing out that fails deletes nothing", async ({ context, page }) => {
  await join(page);
  await context.route(/\/api\/(records\/|auth\/sign-out$)/, (route) => route.abort());
  await link(page, "Settings").click();
  await addUnsent(page);
  await button(page, "Sign out").click();
  await button(page, "Sign out and delete").click();
  await expect(page.getByText("You are still signed in")).toBeVisible();
  await page.waitForTimeout(500);
  expect(await copies(page)).toBe(1);
});

test("a store that never opens can be left", async ({ page }) => {
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, version) {
      // A request that gets no answer.
      if (name.startsWith("innkeeper-records-")) return {} as IDBOpenDBRequest;
      return open.call(this, name, version);
    };
  });
  await join(page);
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible();
});

test("a session that ended elsewhere closes the app", async ({ context, page }) => {
  await join(page);
  await context.clearCookies();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(heading(page, "Sign in")).toBeVisible();
});

test("a browser without storage says what to do", async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException("blocked", "SecurityError");
    };
  });
  await join(page);
  await expect(heading(page, "No room to work")).toBeVisible();
});

test("signing out does not wait for a server that never answers", async ({ context, page }) => {
  await context.route("**/api/records/**", () => {});
  await join(page);
  await link(page, "Settings").click();
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible({ timeout: 9000 });
});

test("signing out asks when unsent changes cannot be counted", async ({ page }) => {
  await join(page);
  await link(page, "Settings").click();
  await page.evaluate(() => {
    IDBObjectStore.prototype.count = () => {
      throw new DOMException("broken", "UnknownError");
    };
  });
  await button(page, "Sign out").click();
  await expect(
    page.getByRole("dialog", { name: "There may be changes that are only on this device" }),
  ).toBeVisible();
  await button(page, "Stay signed in").click();
  await expect(heading(page, "Settings")).toBeVisible();
});

test("the start page names the AI services that are there, and an example is copied once", async ({ page }) => {
  let models: object[] = [];
  await page.route("/api/relay/models", (route) => route.fulfill({ json: models }));
  await join(page);
  const services = page.getByRole("region", { name: "Who writes the replies" });
  await expect(services).toContainText("There is none here yet.");
  const model = { id: "m1", reader: "r1", local: true, name: "House model", context_tokens: null, explicit_allowed: true };
  const accepts = { settings: [], tools: true, tools_note: null };
  models = [
    { ...model, accepts, purpose: "chat", service_name: "Home server" },
    { ...model, accepts, id: "m2", purpose: "pictures", service_name: "Easel" },
  ];
  await page.reload();
  await expect(services).toContainText("This server offers Home server.");
  await expect(services).toContainText("You can add one of your own.");
  await expect(services).not.toContainText("Easel");
  if (process.env.PICTURES) await services.screenshot({ path: `${process.env.PICTURES}/start.png` });

  const open = async () => {
    await page.getByRole("button", { name: /Dead Air at Station Nine/ }).click();
    await expect(page).toHaveURL(/#\/begin\//);
    return page.url();
  };
  const first = await open();
  await page.goBack();
  expect(await open()).toBe(first);
});
