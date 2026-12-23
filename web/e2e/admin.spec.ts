import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { type AddressInfo, createServer as listen } from "node:net";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { ServiceInfo } from "../src/protocol/ServiceInfo";
import { WORKFLOW } from "../src/app/ai/comfy.fake";
import { agree, pretendManager } from "./account/people";
import { sealShare, shareFinder } from "../src/app/vault/share";
import * as guests from "./account/people";
import { expectAccessible, sizes } from "./gallery/checks";

// The real server, set up the way an owner does it.

const PASSWORD = "a lantern in the window";
const root = resolve(import.meta.dirname, "../..");

/** What `innkeeper admin-code` prints. Each run replaces the link before it. */
function setupLink(): string {
  const said = execFileSync(resolve(root, "target/debug/innkeeper"), ["admin-code"], {
    cwd: root,
    env: { INNKEEPER_DATA_DIR: "target/e2e-data" },
    encoding: "utf8",
  });
  const link = /http:\S+#setup=[\w-]+/.exec(said)?.[0];
  if (!link) throw new Error("admin-code printed no link");
  return link;
}

/** The code an authenticator app shows, `later` steps of 30 seconds from now. */
function totp(secret: string, later = 0): string {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret].map((c) => letters.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + later));
  const mac = createHmac("sha1", key).update(step).digest();
  const at = mac.readUInt8(19) & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });

/** The two steps of a new admin account. Returns the authenticator secret. */
async function fillAccount(page: Page, email: string) {
  await agree(page, "Next");
  await expect(heading(page, "Make your admin account")).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Next" }).click();
  await expect(heading(page, "Add a second lock")).toBeFocused();
  const secret = (await page.locator("form code").innerText()).replaceAll(" ", "");
  await page.getByLabel("Code", { exact: true }).fill(totp(secret));
  await page.getByRole("button", { name: "Make the account" }).click();
  return secret;
}

async function setUp(page: Page) {
  const email = `keeper-${Date.now()}-${Math.floor(Math.random() * 1e6)}@desk.example`;
  await page.goto(setupLink());
  const secret = await fillAccount(page, email);
  await expect(heading(page, "People")).toBeVisible();
  return { email, secret };
}

async function signIn(page: Page, email: string, code: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

// One after the other: a new setup link replaces the one before.
test.describe.configure({ mode: "serial" });

/** Looks at a page of the setup in each size and colour. */
async function looksRight(page: Page, name: string) {
  for (const [size, viewport] of Object.entries(sizes)) {
    await page.setViewportSize(viewport);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expectAccessible(page);
      const path = `test-results/new-${name}-${size}-${colorScheme}.png`;
      await page.screenshot({ path, fullPage: true });
    }
  }
}

test("a new server leads to its setup, once", async ({ page }) => {
  test.slow();
  const inn = "http://localhost:8098";
  const looks = (name: string) => looksRight(page, name);
  await page.goto(`${inn}/chats/42`);
  await expect(page).toHaveURL(`${inn}/admin`);
  await expect(heading(page, "Welcome. Let's open your inn.")).toBeVisible();
  await expect(page.getByText(inn)).toBeVisible();
  await looks("code");
  const code = page.getByLabel("Setup code");
  await code.fill("seven brass kettle");
  await page.getByRole("button", { name: "Begin" }).click();
  await expect(page.getByText("That is not the code")).toBeVisible();
  await code.fill("seven brass kettles");
  await page.getByRole("button", { name: "Begin" }).click();
  await looks("terms");
  await agree(page, "Next");
  await expect(heading(page, "Make your admin account")).toBeFocused();
  await looks("account");
  await page.getByRole("button", { name: "Bring back a backup" }).click();
  await expect(heading(page, "Bring back a backup")).toBeFocused();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  const email = "keeper@desk.example";
  const secret = await fillAccount(page, email);
  await expect(heading(page, "The inn is open")).toBeFocused();
  await looks("ready");

  // The service has started anew, with the same session and at this address.
  await page.getByRole("link", { name: "Invite yourself and others" }).click();
  await page.getByRole("button", { name: "Invite someone" }).click();
  await page.getByRole("button", { name: "Make a link" }).click();
  const invite = await page.getByRole("dialog").locator("code").innerText();
  expect(invite).toContain(`${inn}/join#`);
  await page.goto(inn);
  await expect(page).toHaveURL(`${inn}/`);
  await page.context().clearCookies();
  await page.goto(`${inn}/admin`);
  await expect(heading(page, "Admin sign-in")).toBeVisible();
  await signIn(page, email, totp(secret, 1));
  await expect(heading(page, "People")).toBeVisible();
});

test("an owner sets up an admin account, invites someone and signs in again", async ({ page }) => {
  const { email, secret } = await setUp(page);
  expect(page.url()).not.toContain("setup");

  await page.getByRole("button", { name: "Invite someone" }).click();
  await page.getByLabel("Who is it for?").fill("Wren");
  await page.getByRole("button", { name: "Make a link" }).click();
  const link = await page.getByRole("dialog").locator("code").innerText();
  expect(link).toMatch(/^http:\/\/localhost:8080\/join#[\w-]{40,}$/);
  await page.getByRole("button", { name: "Done" }).click();
  const open = page.getByRole("list", { name: "Open invites" }).getByRole("listitem");
  const wren = open.filter({ hasText: "Wren" });
  const before = await wren.count();
  await wren.first().getByRole("button").click();
  await expect(wren).toHaveCount(before - 1);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(heading(page, "Admin sign-in")).toBeVisible();
  await signIn(page, email, "000000");
  await expect(page.getByRole("alert").filter({ hasText: "That did not match." })).toBeVisible();
  // Typed with a space, the way apps show it.
  const code = totp(secret, 1);
  await signIn(page, email, `${code.slice(0, 3)} ${code.slice(3)}`);
  await expect(heading(page, "People")).toBeVisible();
  await page.reload();
  await expect(heading(page, "People")).toBeVisible();
});

test("an admin removes another, who is then signed out", async ({ page, browser }) => {
  const other = await (await browser.newContext()).newPage();
  const lost = await setUp(other);
  await setUp(page);
  await page.getByRole("link", { name: "Admins" }).click();
  await page.getByRole("button", { name: `Remove ${lost.email}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText(`${lost.email} is no longer an admin.`)).toBeVisible();
  await expect(page.getByRole("button", { name: `Remove ${lost.email}` })).toHaveCount(0);

  await other.getByRole("link", { name: "Admins" }).click();
  await expect(heading(other, "Admin sign-in")).toBeVisible();
  await expect(other.getByText("You were signed out")).toBeVisible();
});

test("a risky change asks for proof once the last one is old", async ({ page }) => {
  const { secret } = await setUp(page);
  // The server decides this by its clock, so the test answers for it once.
  let asked = false;
  await page.route("**/admin/api/auth/sessions/end-others", (route) => {
    if (asked) return route.continue();
    asked = true;
    return route.fulfill({ status: 403, json: { code: "confirm_needed" } });
  });
  await page.getByRole("link", { name: "Admins" }).click();
  await page.getByRole("button", { name: "End other sessions" }).click();
  const dialog = page.getByRole("dialog", { name: "Is it you?" });
  await dialog.getByLabel("Password", { exact: true }).fill("not this one at all");
  await dialog.getByLabel("Code", { exact: true }).fill("000000");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByText("That did not match.")).toBeVisible();
  await prove(page, secret);
  await expect(page.getByText("You are now signed in only here.")).toBeVisible();
});

/** A passkey that Chromium keeps and answers for, as a phone or computer would. */
async function pretendDevice(page: Page) {
  const browser = await page.context().newCDPSession(page);
  await browser.send("WebAuthn.enable");
  const { authenticatorId } = await browser.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
    },
  });
  return (verified: boolean) =>
    browser.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: verified });
}

for (const from of ["the browser", "a manager"]) {
  test(`an admin adds a passkey, signs in and confirms with it, and removes it: ${from}`, async ({ page }) => {
    if (from === "a manager") await pretendManager(page);
    await setUp(page);
    const setVerified = await pretendDevice(page);
    await page.getByRole("link", { name: "Admins" }).click();
    await page.getByRole("button", { name: "Add a passkey" }).click();
    await expect(page.getByText("Passkey added.")).toBeVisible();
    const list = page.getByRole("list", { name: "Your passkeys" });
    await expect(list.getByText("Not used yet")).toBeVisible();
    await page.getByRole("button", { name: "Add a passkey" }).click();
    await expect(page.getByText("This device already has a passkey for you.")).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).click();
    // Without the finger, face or PIN it does nothing.
    await setVerified(false);
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page.getByText("No passkey was used.")).toBeVisible();
    await setVerified(true);
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(heading(page, "Admins")).toBeVisible();
    await expect(list.getByText("Last used")).toBeVisible();

    let asked = false;
    await page.route("**/admin/api/auth/passkeys/remove", (route) => {
      if (asked) return route.continue();
      asked = true;
      return route.fulfill({ status: 403, json: { code: "confirm_needed" } });
    });
    await list.getByRole("button").click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    const dialog = page.getByRole("dialog", { name: "Is it you?" });
    await dialog.getByRole("button", { name: "Use a passkey" }).click();
    await expect(page.getByText("Passkey removed.")).toBeVisible();
    await expect(list).toHaveCount(0);
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page.getByText("This passkey does not open these pages.")).toBeVisible();
  });
}

/** A program on this computer that lists two models and wants a key. */
const TWO: object[] = [{ id: "small-one" }, { id: "large-one", context_length: 32768 }];

async function pretendService(models = TWO) {
  const server = createServer((request, response) => {
    const known = request.headers.authorization === "Bearer sk-otter-1";
    response.writeHead(known ? 200 : 401, { "content-type": "application/json" });
    response.end(JSON.stringify(known ? { data: models } : { error: { message: "unknown key" } }));
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return { address: `http://127.0.0.1:${port}/v1`, stop: () => server.close() };
}

async function addService(page: Page, name: string, address: string, key: string) {
  await page.getByRole("link", { name: "AI services" }).click();
  await page.getByRole("button", { name: "Add a service" }).click();
  const dialog = page.getByRole("dialog", { name: "Add an AI service" });
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByLabel("Address").fill(address);
  const secret = dialog.getByLabel("Key", { exact: true });
  // As a password field, managers and browsers would offer the password of these pages.
  await expect(secret).toHaveAttribute("type", "text");
  await expect(secret).toHaveAttribute("autocomplete", "off");
  await secret.fill(key);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
}

async function removeService(page: Page, name: string) {
  const line = page.getByRole("region", { name }).getByRole("button").first();
  if ((await line.getAttribute("aria-expanded")) === "false") await line.click();
  await page.getByRole("button", { name: `Remove ${name}`, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("region", { name })).toHaveCount(0);
}

test("Maple says when its helper is off, and is not called this server's own", async ({ page }) => {
  await setUp(page);
  await page.getByRole("link", { name: "AI services" }).click();
  await page.getByRole("button", { name: "Add a service" }).click();
  const dialog = page.getByRole("dialog", { name: "Add an AI service" });
  await dialog.getByRole("combobox").selectOption("maple");
  await expect(dialog.getByLabel("Address")).toHaveValue("http://maple-proxy:8080/v1");
  await expect(dialog.getByRole("link", { name: "How to switch it on" })).toHaveAttribute(
    "href",
    /docs\/install\.md#maple$/,
  );
  await dialog.getByLabel("Key", { exact: true }).fill("sk-otter-1");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Maple's helper is not switched on.")).toBeVisible();
  await page.keyboard.press("Escape");
  await removeService(page, "Maple");
});

/** As RedPill describes them, with one of which it says less. */
const SEVERAL = [
  { id: "a/lantern", name: "Lantern", context_length: 131072, supported_parameters: ["tools"] },
  { id: "a/candle", name: "Candle", context_length: 8192, supported_parameters: ["stop"] },
  { id: "a/hearth", name: "Hearth" },
  { id: "b/usher", name: "Usher", output_modalities: ["decisions"] },
  { id: "b/copy-ocr", name: "Copyist" },
];

test("an admin offers several models at once, and hears which were not taken", async ({ page }) => {
  await setUp(page);
  const service = await pretendService(SEVERAL);
  const name = `Row ${Date.now()}`;
  await addService(page, name, service.address, "sk-otter-1");
  const list = page.getByRole("dialog", { name: `Models on ${name}` });
  await expect(list.getByRole("listitem")).toHaveCount(SEVERAL.length);
  await expect(list.getByRole("listitem").filter({ hasText: "Lantern" })).toContainText("can use tools");
  // It writes no stories, so it is not picked along with the others.
  await expect(list.getByRole("listitem").filter({ hasText: "Copyist" })).toContainText(
    "only copies text out of pictures",
  );
  await expect(list.getByRole("checkbox")).toHaveCount(SEVERAL.length - 1);

  // What is ticked stays ticked while one looks for the next.
  const search = list.getByLabel("Search models");
  for (const word of ["Lantern", "Candle", "Hearth", "Usher"]) {
    await search.fill(word);
    await list.getByRole("checkbox", { name: word }).check();
  }
  await list.getByRole("button", { name: "Offer 4 models" }).click();
  let offer = page.getByRole("dialog", { name: "Offer 4 models" });
  await expect(offer.getByText(`${name} does not say it for 1 of these`)).toBeVisible();
  await offer.getByLabel("Explicit stories are allowed").check();
  await offer.getByLabel("They can use tools").check();

  await page.route("**/admin/api/models", async (route) => {
    const { settings } = route.request().postDataJSON() as { settings: { model: string } };
    if (settings.model !== "a/candle") return route.continue();
    await route.fulfill({ status: 409, json: { code: "conflict" } });
  });
  await offer.getByRole("button", { name: "Offer them" }).click();
  offer = page.getByRole("dialog", { name: "Offer 1 model" });
  await expect(offer.getByText("The other 3 are offered now.")).toBeVisible();
  const ticked = offer.getByRole("list", { name: "Ticked models" });
  await expect(ticked.getByRole("listitem")).toHaveCount(1);
  await expect(ticked).toContainText("This service already has that model here.");
  await offer.getByRole("button", { name: "Back" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.getByRole("checkbox", { name: "Candle" })).toBeChecked();
  await page.unroute("**/admin/api/models");
  await list.getByRole("button", { name: "Offer 1 model" }).click();
  await offer.getByRole("button", { name: "Offer them" }).click();
  await expect(offer).toBeHidden();

  const offered = page.getByRole("list", { name: `Models on ${name}` });
  await expect(offered.getByRole("listitem")).toHaveCount(4);
  const answer = await page.request.get("/admin/api/services");
  const services = (await answer.json()) as ServiceInfo[];
  // Whoever has set nothing hears which one people get, and what Keeper lacks.
  const jobs = page.getByRole("region", { name: "Which AI does what" });
  const line = (title: string) =>
    jobs.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title }) });
  await expect(line("Writes the story")).toContainText(`the first by name: Candle, ${name}.`);
  await expect(line("Keeper")).toContainText(`It uses the one that writes the story, Candle, ${name}.`);
  await expect(line("Keeper")).toContainText("it needs a model that can use tools");
  await jobs.getByRole("combobox", { name: "Keeper" }).selectOption({ label: `Lantern, ${name}` });
  await expect(line("Keeper")).not.toContainText("can use tools");
  const { models } = services.find(({ settings }) => settings.name === name)!;
  const of = (model: string) => models.find(({ settings }) => settings.model === model)!.settings;
  expect(of("a/lantern")).toMatchObject({ context_tokens: 131072, tools: true, explicit_allowed: true });
  expect(of("a/candle")).toMatchObject({ context_tokens: 8192, tools: false, enabled: true });
  expect(of("a/hearth")).toMatchObject({ context_tokens: null, tools: true });
  expect(of("b/usher")).toMatchObject({ purpose: "decisions", tools: false });
  await removeService(page, name);
  service.stop();
});

test("an admin adds an AI service, corrects its key and offers a model", async ({ page }) => {
  const { secret } = await setUp(page);
  const service = await pretendService();
  const name = `Attic ${Date.now()}`;
  await addService(page, name, service.address, "sk-wrong");
  let models = page.getByRole("dialog", { name: `Models on ${name}` });
  await expect(models.getByText("It did not accept the key.")).toBeVisible();
  await models.getByRole("button", { name: "Cancel" }).click();

  // The proof is asked for on top of the form, which keeps what was typed.
  let asked = false;
  await page.route("**/admin/api/services/change", (route) => {
    if (asked) return route.continue();
    asked = true;
    return route.fulfill({ status: 403, json: { code: "confirm_needed" } });
  });
  const change = page.getByRole("dialog", { name: "Change this service" });
  await page.getByRole("button", { name: `Change ${name}`, exact: true }).click();
  await change.getByLabel("Key", { exact: true }).fill("sk-otter-1");
  await change.getByRole("button", { name: "Save" }).click();
  const proof = page.getByRole("dialog", { name: "Is it you?" });
  await proof.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await proof.getByLabel("Code", { exact: true }).fill(totp(secret, 1));
  await proof.getByRole("button", { name: "Continue" }).click();
  await expect(change).toBeHidden();

  // A new address without the key again is refused, so the key goes nowhere new.
  await page.getByRole("button", { name: `Change ${name}`, exact: true }).click();
  await change.getByLabel("Address").fill("https://elsewhere.example/v1");
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change.getByText("the key must be entered again")).toBeVisible();
  await change.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: `Add a model from ${name}` }).click();
  models = page.getByRole("dialog", { name: `Models on ${name}` });
  await models.getByLabel("Search models").fill("LARGE");
  await expect(models.getByRole("listitem")).toHaveCount(1);
  await models.getByRole("button", { name: "Choose large-one" }).click();
  const offer = page.getByRole("dialog", { name: "Offer this model" });
  await expect(offer.getByLabel("How much it can read at once")).toHaveValue("32768");
  await offer.getByLabel("Name people see").fill("Storyteller");
  await offer.getByRole("button", { name: "Offer it" }).click();
  const list = page.getByRole("list", { name: `Models on ${name}` });
  await expect(list.getByText("Storyteller")).toBeVisible();
  await expect(list.getByText("In use")).toBeVisible();

  // A program at home says nothing about its use, and other services do.
  const region = page.getByRole("region", { name });
  await expect(region).toContainText("once three people have joined");
  await expect(region).toContainText("The service doesn’t say how much is left.");
  const limit = { of: "all", every: "week", used: 0.71, starts_again: Date.now() + 3 * 864e5 };
  const usage = { plan: "Lite", active: true, limits: [limit], dollars_left: null, dollars_spent: null };
  await page.route("**/admin/api/services/usage", (route) =>
    route.fulfill({ json: { type: "said", usage } }),
  );
  await page.route("**/admin/api/services", async (route) => {
    const response = await route.fetch();
    const services = (await response.json()) as ServiceInfo[];
    for (const service of services) {
      service.settings.base_url = "https://api.redpill.ai/v1";
      service.weeks = [640, 910, 720, 1180];
      service.trouble = { code: "out_of_credit", day: 20809 };
    }
    await route.fulfill({ response, json: services });
  });
  await page.reload();
  await expect(list).toHaveCount(0);
  await expect(region).toContainText("Since 22 December it wants to be paid first.");
  await region.getByRole("button", { name: `${name} 3,450 replies` }).click();
  // Nobody is asked before that.
  await region.getByRole("button", { name: "Check how much is left" }).click();
  await expect(region.getByRole("button", { name: `${name} 29% left` })).toBeVisible();
  await expect(region).toContainText("you may be able to guess who used what");
  await expect(region).toContainText("3,450 replies in 4 weeks");
  for (const viewport of Object.values(sizes)) {
    await page.setViewportSize(viewport);
    await expectAccessible(page);
    const folder = process.env.ADMIN_PICTURES;
    const path = `${folder}/meter-${viewport.width}.png`;
    if (folder) await page.screenshot({ path, fullPage: true });
  }

  const question = page.getByRole("dialog", { name: "Remove Storyteller?" });
  await list.getByRole("button", { name: "Remove Storyteller" }).click();
  await question.getByRole("button", { name: "Switch it off" }).click();
  await expect(list.getByText("Switched off")).toBeVisible();
  await list.getByRole("button", { name: "Change Storyteller" }).click();
  await page.getByLabel("People can use it now").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(list.getByText("In use")).toBeVisible();
  await list.getByRole("button", { name: "Remove Storyteller" }).click();
  await question.getByRole("button", { name: "Remove" }).click();
  await expect(list).toHaveCount(0);
  await removeService(page, name);
  service.stop();
});

/** A small AI on this computer that always chooses the same. */
async function pretendDirector() {
  const names = { Mirelle: 0.1, Osric: 0.7, Wren: 0.1, nobody: 0.1 };
  const choice = { type: "choice", choice: "Osric", probabilities: names };
  const answers = { q1: choice, q2: choice, q3: choice, q4: { type: "noul", noul: 0.1 } };
  const server = createServer((request, response) => {
    const asked = request.url?.endsWith("/systemone");
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(asked ? { answers } : { data: [{ id: "tiny" }] }));
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return { address: `http://127.0.0.1:${port}/v1`, stop: () => server.close() };
}

test("an admin looks for the scene director and times one", async ({ page }) => {
  await setUp(page);
  await page.getByRole("link", { name: "AI services" }).click();
  const part = page.getByRole("region", { name: "Your own small scene director" });
  const look = async (picture: string) => {
    for (const [name, viewport] of Object.entries(sizes)) {
      await page.setViewportSize(viewport);
      await expectAccessible(page);
      const folder = process.env.ADMIN_PICTURES;
      if (folder) await page.screenshot({ path: `${folder}/${picture}-${name}.png`, fullPage: true });
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(wide).toBeLessThanOrEqual(viewport.width);
    }
  };
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await part.getByRole("button", { name: "Copy the line" }).click();
  const line = await page.evaluate(() => navigator.clipboard.readText());
  expect(line).toBe("COMPOSE_PROFILES=director");
  await part.getByRole("button", { name: "Look for it" }).click();
  await expect(part.getByText("Nothing answers yet.")).toBeVisible();
  await expect(part.getByRole("button", { name: "Let everyone use it" })).toHaveCount(0);
  await look("director-off");

  // What the page does once the container answers.
  await page.route("**/admin/api/director/time", (route) =>
    route.fulfill({ json: { type: "chose", milliseconds: 4120 } }),
  );
  await part.getByRole("button", { name: "Look for it" }).click();
  await expect(part.getByText("One choice took 4.1 seconds.")).toBeVisible();
  await expect(part.getByText("The chat does not wait for it")).toBeVisible();
  await part.getByRole("button", { name: "Let everyone use it" }).click();
  await expect(part.getByRole("button", { name: "Look for it" })).toHaveCount(0);
  await expect(part.getByRole("button", { name: "Time it: Scene director" })).toBeVisible();
  await page.unroute("**/admin/api/director/time");
  await look("director");
  await removeService(page, "This server");

  const service = await pretendDirector();
  const name = `Cellar ${Date.now()}`;
  await addService(page, name, service.address, "sk-otter-1");
  await page.getByRole("button", { name: "Choose tiny" }).click();
  await page.getByLabel("What it does").selectOption("decisions");
  await page.getByRole("button", { name: "Offer it" }).click();
  await part.getByRole("button", { name: "Time it: tiny" }).click();
  await expect(part.getByText("so it is ready in time.")).toBeVisible();

  // It becomes the one that everybody begins with.
  const jobs = page.getByRole("region", { name: "Which AI does what" });
  const director = jobs.getByRole("combobox", { name: "Scene director" });
  await expect(jobs.getByRole("listitem")).toHaveCount(5);
  await expect(jobs.getByRole("combobox")).toHaveCount(1);
  await director.selectOption({ label: `tiny, ${name}` });
  await expect(director).toBeEnabled();
  await page.reload();
  await expect(director.locator("option:checked")).toHaveText(`tiny, ${name}`);
  await look("jobs");
  await director.selectOption("Not set");
  await expect(director).toBeEnabled();
  await expect(director.locator("option:checked")).toHaveText("Not set");
  await removeService(page, name);
  service.stop();
});

/** A mail server on this computer that keeps nothing. It does not take messages
    from `nobody@`, as real ones refuse an address that is not theirs. */
async function pretendPost() {
  const server = listen((socket) => {
    socket.write("220 post.example\r\n");
    let writing = false;
    socket.on("error", () => {});
    socket.on("data", (data) => {
      for (const line of data.toString().split("\r\n").slice(0, -1)) {
        if (writing) {
          if (line !== ".") continue;
          writing = false;
        } else if (line === "DATA") writing = true;
        const no = line.startsWith("MAIL FROM:<nobody@");
        socket.write(writing ? "354 go on\r\n" : no ? "550 not yours\r\n" : "250 ok\r\n");
      }
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return { port: String((server.address() as AddressInfo).port), stop: () => server.close() };
}

test("an admin sets up email, tries it and takes it away again", async ({ page }) => {
  await setUp(page);
  const post = await pretendPost();
  await page.getByRole("link", { name: "Email" }).click();
  await page.getByLabel("Server", { exact: true }).fill("127.0.0.1");
  await expect(page.getByLabel("Port")).toHaveValue("465");
  await page.getByLabel("User name").fill("wren");
  const secret = page.getByLabel("Password", { exact: true });
  await expect(secret).toHaveAttribute("autocomplete", "new-password");
  await page.getByLabel("Connection").selectOption("none");
  await expect(page.getByText("Anyone on the way to the mail server")).toBeVisible();
  // A password never goes over a connection that is not encrypted.
  await expect(secret).toBeHidden();
  await page.getByLabel("Port").fill(post.port);
  await page.getByLabel("Send from").fill("nobody@inn.example");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Send a test message" }).click();
  await expect(page.getByText("did not take the message")).toBeVisible();
  await page.getByLabel("Send from").fill("post@inn.example");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("did not take the message")).toBeHidden();
  await page.getByRole("button", { name: "Send a test message" }).click();
  await expect(page.getByText("Look in your mailbox")).toBeVisible();

  // The stored password stays only while nothing but the sender changes.
  await page.getByLabel("Connection").selectOption("start_tls");
  await expect(page.getByLabel("Port")).toHaveValue("587");
  await page.getByLabel("User name").fill("wren");
  await secret.fill("otter in the reeds");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("One is stored.")).toBeVisible();
  await expect(secret).toHaveValue("");
  await page.getByLabel("Server", { exact: true }).fill("smtp.elsewhere.example");
  await expect(page.getByText("One is stored.")).toBeHidden();

  await page.getByRole("button", { name: "Remove the mail server" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("None is set up yet.")).toBeVisible();
  post.stop();
});

/** Someone who joins without the pages, and what they sign in with. */
async function join(page: Page) {
  const headers = { origin: "http://localhost:8080" };
  const invite = await page.request.post("/admin/api/invites", { headers, data: { note: "" } });
  const { link } = (await invite.json()) as { link: string };
  const bytes = (fill: number, length: number) => Buffer.alloc(length, fill).toString("base64");
  const vault = randomUUID();
  const key = (kind: string) => ({ id: randomUUID(), vault, kind, blob: bytes(2, 95) });
  const email = `wren-${randomUUID().slice(0, 8)}@inn.example`;
  const proof = bytes(1, 32);
  const data = {
    invite: link.split("#")[1],
    email,
    agreement: { adult: true, terms: 1 },
    password: { kdf: 1, salt: bytes(7, 16), proof },
    keys: [key("password"), key("recovery")],
    vault_proof: bytes(9, 32),
    trust_device: false,
  };
  // Not through the page, which has cookies of its own.
  const send = (path: string, body: unknown) =>
    fetch(`http://localhost:8080/api/auth/${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  const joined = await send("sign-up", data);
  expect(joined.status).toBe(200);
  const cookie = joined.headers
    .getSetCookie()
    .map((one) => one.split(";")[0])
    .join("; ");
  const signIn = async () =>
    (await send("password/sign-in", { email, proof, trust_device: false })).status;
  return { email, signIn, cookie };
}

/** Answers "Is it you?" with the next code: the one from signing in is used up. */
async function prove(page: Page, secret: string) {
  const dialog = page.getByRole("dialog", { name: "Is it you?" });
  await dialog.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await dialog.getByLabel("Code", { exact: true }).fill(totp(secret, 1));
  await dialog.getByRole("button", { name: "Continue" }).click();
}

test("an admin makes a backup, and a new server brings it back", async ({ page }) => {
  test.slow();
  const { email, secret } = await setUp(page);
  await page.getByRole("link", { name: "Backups" }).click();
  await expect(heading(page, "Backups")).toBeVisible();
  // Of an earlier run.
  const again = page.getByRole("button", { name: "Make a new restore code" });
  const first = page.getByRole("button", { name: "Make a restore code" });
  await first.or(again).click();
  await page.getByRole("button", { name: "Show me the code" }).click();
  const shown = page.getByRole("dialog", { name: "Write this down" });
  const code = await shown.locator("code").innerText();
  await page.getByRole("button", { name: "I have it" }).click();
  const typed = page.getByRole("textbox", { name: "Restore code", exact: true });
  await expect(page.getByText(code)).toBeHidden();
  await typed.fill("not the code");
  await page.getByRole("button", { name: "That is it" }).click();
  await expect(page.getByText("That is not the code.")).toBeVisible();
  await typed.fill(code.toLowerCase());
  await page.getByRole("button", { name: "That is it" }).click();
  await expect(page.getByLabel("Make a copy every night")).toBeVisible();
  if (!(await page.getByLabel("Make a copy every night").isChecked())) {
    await page.getByLabel("Make a copy every night").check();
  }

  const days = page.getByLabel("Days to keep a copy");
  // The switch may still say "Saved." for itself.
  const kept = page.waitForResponse((one) => one.request().method() !== "GET" && one.ok());
  await days.fill("30");
  await days.press("Tab");
  await kept;
  await expect(page.getByText("Saved.").first()).toBeVisible();
  await page.reload();
  await expect(days).toHaveValue("30");

  const copies = page.getByRole("list", { name: "Copies" }).getByRole("listitem");
  const before = await copies.count();
  await page.getByRole("button", { name: "Make one now" }).click();
  await expect(copies).toHaveCount(before + 1);
  // The page does not know how old the last proof is, so it asks.
  const downloading = page.waitForEvent("download");
  await copies.first().getByRole("button", { name: "Download" }).click();
  await prove(page, secret);
  const saved = await (await downloading).path();
  expect(readFileSync(saved).length).toBeGreaterThan(10_000);
  expect(readFileSync(saved).includes("SQLite format")).toBe(false);
  await copies.first().getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(copies).toHaveCount(before);

  // On a slow connection, the second change comes while the first is being saved.
  const settings = "**/admin/api/backups/settings";
  await page.route(settings, async (route) => {
    await new Promise((done) => setTimeout(done, 500));
    await route.continue();
  });
  const hour = page.getByLabel("At", { exact: true });
  const other = (await hour.inputValue()) === "5" ? "6" : "5";
  await hour.selectOption(other);
  await days.fill("31");
  await days.press("Tab");
  await expect(hour).toBeDisabled();
  await expect(hour).toBeEnabled();
  await page.unrouteAll({ behavior: "wait" });
  await page.reload();
  await expect(days).toHaveValue("31");
  await expect(hour).toHaveValue(other);
  await page.getByLabel("Make a copy every night").uncheck();
  await expect(page.getByLabel("Days to keep a copy")).toBeHidden();

  const inn = "http://localhost:8099";
  await page.goto(inn);
  await page.getByLabel("Setup code").fill("seven brass kettles");
  await page.getByRole("button", { name: "Bring back a backup" }).click();
  await expect(heading(page, "Bring back a backup")).toBeFocused();
  await looksRight(page, "backup");
  const file = page.getByLabel("Backup file");
  const look = page.getByRole("button", { name: "Look into the file" });
  await file.setInputFiles({
    name: "holiday.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.alloc(2_000_000, 7),
  });
  await typed.fill(code);
  await look.click();
  await expect(page.getByText("This is not a backup of InnKeeper")).toBeVisible();
  await file.setInputFiles(saved);
  await typed.fill("not the code");
  await look.click();
  await expect(page.getByText("This code does not open the file.")).toBeVisible();
  await typed.fill(code);
  await look.click();
  await expect(heading(page, "Is this the one?")).toBeFocused();
  await expect(page.getByText(email)).toBeVisible();
  await looksRight(page, "last-look");
  await page.getByRole("button", { name: "Bring it back" }).click();
  await expect(heading(page, "Admin sign-in")).toBeVisible();
  await signIn(page, email, totp(secret, 1));
  await expect(heading(page, "People")).toBeVisible();
});

test("an admin switches someone off and on, and removes them", async ({ page }) => {
  await setUp(page);
  const wren = await join(page);
  await page.reload();
  const row = page.getByRole("list", { name: "People" }).getByRole("listitem");
  const theirs = row.filter({ hasText: wren.email });
  const manage = theirs.getByRole("button");
  const dialog = page.getByRole("dialog", { name: wren.email });
  await manage.click();
  await dialog.getByRole("button", { name: "Switch off" }).click();
  await expect(theirs.getByText("Switched off")).toBeVisible();
  expect(await wren.signIn()).toBe(403);
  await manage.click();
  await dialog.getByRole("button", { name: "Switch on" }).click();
  await expect(theirs.getByText("Joined")).toBeVisible();
  expect(await wren.signIn()).toBe(200);

  await manage.click();
  await expect(dialog.getByText("Text: no limit, like everyone.")).toBeVisible();
  await dialog.getByRole("button", { name: "Change the text limit" }).click();
  const limit = page.getByRole("dialog", { name: "Daily limit for text" });
  await limit.getByLabel("How much?").selectOption("some");
  await limit.getByLabel("Tokens in a day").fill("90000");
  await limit.getByRole("button", { name: "Save" }).click();
  await expect(limit).toBeHidden();
  await manage.click();
  await expect(dialog.getByText("90,000 tokens a day, set for them alone.")).toBeVisible();
  await dialog.getByRole("button", { name: "Change the picture limit" }).click();
  const pictures = page.getByRole("dialog", { name: "Daily limit for pictures" });
  await pictures.getByLabel("How much?").selectOption("some");
  await pictures.getByLabel("Pictures in a day").fill("1");
  await pictures.getByRole("button", { name: "Save" }).click();
  await expect(pictures).toBeHidden();
  await manage.click();
  await expect(dialog.getByText("Pictures: 1 picture a day, set for them alone.")).toBeVisible();

  await dialog.getByRole("button", { name: "Remove" }).click();
  const question = page.getByRole("dialog", { name: "Remove this account?" });
  const remove = question.getByRole("button", { name: "Remove for good" });
  await expect(remove).toBeDisabled();
  await question.getByLabel("Type their email address").fill(wren.email);
  await remove.click();
  await expect(theirs).toHaveCount(0);
  expect(await wren.signIn()).toBe(401);
});

test("an admin makes someone a link for a new password", async ({ page, browser }) => {
  test.slow();
  const guest = await (await browser.newContext()).newPage();
  const { email, code } = await guests.join(guest);
  await guests.leave(guest, "Sign out");
  await setUp(page);
  const manage = page.getByRole("button", { name: `Manage ${email}` });
  const make = async () => {
    await manage.click();
    await page.getByRole("button", { name: "Make a link for a new password" }).click();
    await expect(page.getByText("It does not open their stories.")).toBeVisible();
    await page.getByRole("button", { name: "Make the link" }).click();
  };
  await make();
  const dialog = page.getByRole("dialog", { name: "Send this link" });
  const link = await dialog.locator("code").innerText();
  expect(link).toMatch(/^http:\/\/localhost:8080\/reset#[\w-]{40,}$/);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText(link)).toHaveCount(0);

  await guest.goto(link);
  await expect(guest.getByLabel("Email")).toHaveValue(email);
  const fresh = "eleven copper kettles behind the orchard";
  await guest.getByLabel("New password", { exact: true }).fill(fresh);
  await guests.button(guest, "Set password").click();
  await expect(guests.heading(guest, "Open your stories")).toBeVisible();
  await guest.getByLabel("Recovery code").fill(code);
  await guests.button(guest, "Unlock").click();
  await guests.inside(guest);
  await expect(guest.getByText("Your password was reset with a link that whoever runs")).toBeVisible();

  await guests.openSecurity(guest);
  await guest.getByLabel("Let me set a new password with a link").uncheck();
  await guest.getByLabel("Your password now", { exact: true }).fill(fresh);
  await guests.button(guest, "Turn links off").click();
  await expect(guest.getByText("Links for a new password are off")).toBeVisible();
  await make();
  await expect(page.getByText("They have switched such links off")).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await guest.context().close();
});

test("an admin offers ComfyUI with a pasted workflow", async ({ page }) => {
  await setUp(page);
  const name = `Easel ${Date.now()}`;
  await page.getByRole("link", { name: "AI services" }).click();
  await page.getByRole("button", { name: "Add a service" }).click();
  const adding = page.getByRole("dialog", { name: "Add an AI service" });
  await adding.getByRole("combobox").selectOption("comfyui");
  await adding.getByLabel("Name", { exact: true }).fill(name);
  await adding.getByLabel("Address").fill("http://127.0.0.1:9");
  await adding.getByRole("button", { name: "Add", exact: true }).click();
  const models = page.getByRole("dialog", { name: `Models on ${name}` });
  await models.getByRole("button", { name: "Type a name instead" }).click();
  const offer = page.getByRole("dialog", { name: "Offer this model" });
  await offer.getByLabel("Name people see").fill("Painter");
  await offer.getByLabel("Name at the service").fill("workflow");
  await offer.getByRole("button", { name: "Offer it" }).click();
  await expect(offer).toContainText("Paste a workflow first.");

  const workflow = offer.getByLabel("Workflow", { exact: true });
  await workflow.fill(WORKFLOW.replace("VAEDecode", "Image Save"));
  await workflow.blur();
  await expect(offer).toContainText("Take the node out.");
  await workflow.fill("{}");
  await workflow.blur();
  await expect(offer).toContainText("This cannot be used");
  await workflow.fill(WORKFLOW);
  await workflow.blur();
  const goes = offer.getByLabel("The description goes to");
  await expect(goes.locator("option:checked")).toHaveText("Good: text (a cat)");
  await expectAccessible(page);
  await offer.getByRole("button", { name: "Offer it" }).click();
  const list = page.getByRole("list", { name: `Models on ${name}` });
  await list.getByRole("button", { name: "Change Painter" }).click();
  const again = page.getByRole("dialog", { name: "Change this model" });
  await expect(again.getByLabel("The description goes to").locator("option:checked")).toHaveText(
    "Good: text (a cat)",
  );
  await page.getByRole("button", { name: "Cancel" }).click();
  await removeService(page, name);
});

/** Two pixels high. */
const PICTURE =
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAE0lEQVR4nGM8EaDRwAAFTAxIAAAp7gHEg3AQWwAAAABJRU5ErkJggg==";

/** Calls the app as someone who joined, without its pages. */
async function as(cookie: string, path: string, body: unknown, more: Record<string, string> = {}) {
  const raw = body instanceof Uint8Array;
  const answer = await fetch(`http://localhost:8080/api/${path}`, {
    method: path === "library/pictures" ? "PUT" : "POST",
    headers: { origin: "http://localhost:8080", cookie, ...more },
    body: raw ? new Uint8Array(body) : JSON.stringify(body),
  });
  if (!answer.ok) throw new Error(`${path} answered ${answer.status}`);
  return answer;
}

/** Sends a private copy, which its receiver opens and reports. */
async function reportShare(from: string, to: string, content: string) {
  const { secret, findHash, blob } = await sealShare(new TextEncoder().encode(content));
  await as(from, "shares", blob, { "x-find-hash": findHash });
  const finder = { find: await shareFinder(secret), token: Buffer.alloc(32, 9).toString("base64") };
  await as(to, "shares/open", finder);
  await as(to, "shares/done", finder);
  await as(to, "shares/report", Buffer.concat([Buffer.from(secret, "base64url"), blob]));
}

/** Publishes a character, which somebody else reports. */
async function reportItem(from: string, to: string, name: string) {
  const id = async (answer: Promise<Response>) => ((await (await answer).json()) as { id: string }).id;
  const pen = `Quiet Ink ${Date.now()}`;
  const creator = await id(as(from, "library/creators/add", { name: pen }));
  const picture = await id(as(from, "library/pictures", Buffer.from(PICTURE, "base64")));
  const character = {
    number: 0, kind: { built_in: "person" }, name, summary: "Knows everyone in town.",
    picture: 0, accent: null, tags: ["cosy"], age: 31, importance: "standard", usage: {},
    sections: [{ title: "Looks", text: "Flour on both sleeves.", reader: "everyone", place: null }],
    place: "auto", links: [], spoiler: false, plan: null,
    voice: { called: "", openings: [], examples: "", talkativeness: 50, wordiness: "usual", playable: true },
  };
  const item = await id(
    as(from, "library/publish", {
      update: null, creator, level: "sfw", themes: [], pictures: [picture], note: "",
      story: { kinds: [], books: [], body: { character } },
    }),
  );
  await as(to, "library/report", { id: item, reason: "wrong_level" });
}

/** What someone could put into a share to harm the admin who reads it. */
const HOSTILE = JSON.stringify({
  explicit: false,
  story: {
    body: { character: { name: "<img src=x onerror=alert(1)>", summary: "back\u202Ewards" } },
    a_field_nobody_knows: { deeper: ["https://elsewhere.example/", "{{user}}"] },
  },
  play: { messages: Array.from({ length: 450 }, (_, at) => ({ text: `Line ${at}` })) },
  deep: "DEEP",
  pictures: [PICTURE, Buffer.from("<svg onload='alert(1)'/>").toString("base64"), ...Array(40).fill(PICTURE)],
}).replace('"DEEP"', `${"[".repeat(3000)}"at the bottom"${"]".repeat(3000)}`);

test("an admin reads a reported share as plain text and closes it", async ({ page }) => {
  await setUp(page);
  const [wren, ilse] = [await join(page), await join(page)];
  await reportShare(wren.cookie, ilse.cookie, HOSTILE);
  await reportShare(wren.cookie, ilse.cookie, JSON.stringify({ story: "A second one" }));
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  page.on("dialog", () => {
    throw new Error("something in the share ran");
  });

  await page.getByRole("link", { name: "Reports" }).click();
  // Both stand under their sender's name.
  await expect(page.getByText(`From ${wren.email}, 2 reports`)).toBeVisible();
  await expect(page.getByRole("button", { name: `Read share 2 from ${wren.email}` })).toBeVisible();
  await looksRight(page, "reports-of-one");
  await page.getByRole("button", { name: `Read share 1 from ${wren.email}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Read it" }).click();
  await expect(heading(page, "A private share")).toBeFocused();
  const lines = page.getByRole("list", { name: "What it says" });
  const all = page.getByRole("list", { name: "Everything in it" });
  await expect(lines.getByText("<img src=x onerror=alert(1)>", { exact: true })).toBeVisible();
  await expect(lines.getByText("back[U+202E]wards")).toBeVisible();
  await expect(lines.getByText("https://elsewhere.example/")).toBeVisible();
  await expect(lines.locator("a, img, button")).toHaveCount(0);
  await expect(lines.getByText("Line 449")).toHaveCount(0);
  while (await page.getByRole("button", { name: "Show more" }).count()) {
    await page.getByRole("button", { name: "Show more" }).click();
  }
  await expect(lines.getByText("Line 449")).toBeVisible();
  await expect(lines.getByText("at the bottom")).toBeVisible();
  await expect(all).toBeHidden();
  await page.getByText("Every field, with the settings").click();
  await expect(all.getByText("What was sent")).toBeVisible();
  await expect(all.locator("a, img, button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open picture 41" })).toHaveCount(0);
  await page.getByRole("button", { name: "More pictures" }).click();
  await expect(page.getByRole("button", { name: "Open picture 41" })).toBeVisible();

  await expect(page.getByRole("img", { name: "Number 0" })).toHaveCount(0);
  await page.getByRole("button", { name: "Open picture 0", exact: true }).click();
  const picture = page.getByRole("img", { name: "Number 0" });
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((it: HTMLImageElement) => it.naturalWidth)).toBe(3);
  await page.getByRole("button", { name: "Open picture 1", exact: true }).click();
  await expect(page.getByText("Picture 1 is not one that can be shown safely.")).toBeVisible();
  const elsewhere = asked.filter((url) => !/^(http:\/\/localhost:8080\/|data:)/.test(url));
  expect(elsewhere).toEqual([]);

  await page.getByRole("button", { name: "Stop them sharing" }).click();
  await expect(page.getByText(`${wren.email} cannot share anything privately now.`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop them sharing" })).toHaveCount(0);
  await expect(as(wren.cookie, "shares", Buffer.alloc(8), { "x-find-hash": "" })).rejects.toThrow();
  await page.getByRole("button", { name: "Close the report" }).click();
  await page.getByRole("button", { name: "Close and delete" }).click();
  await expect(heading(page, "Reports")).toBeVisible();
  await page.getByRole("button", { name: `Read the share from ${wren.email}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Read it" }).click();
  await page.getByRole("button", { name: "Close the report" }).click();
  await page.getByRole("button", { name: "Close and delete" }).click();
  await expect(heading(page, "Reports")).toBeVisible();
  await expect(page.getByText(`From ${wren.email}`)).toHaveCount(0);

  await page.getByRole("link", { name: "People" }).click();
  await page.getByRole("button", { name: `Manage ${wren.email}` }).click();
  await page.getByRole("button", { name: "Allow sharing" }).click();
  await expect(page.getByText(`${wren.email} can share privately again.`)).toBeVisible();
});

/** Reported messages, as the server hands them out. Making real ones takes a
    story with its keys, which `server/tests/together.rs` does. */
async function pretendMessages(page: Page, account: string) {
  const [report, first, second] = [randomUUID(), randomUUID(), randomUUID()];
  const day = Math.floor(Date.now() / 86_400_000) * 86_400;
  let open = true;
  await page.route("**/admin/api/together", (route) =>
    route.fulfill({
      json: open
        ? [
            {
              report,
              day,
              messages: [
                { id: first, account, stopped: false, sent_day: day, picture: true, picture_left_out: false },
                { id: second, account: null, stopped: false, sent_day: day, picture: false, picture_left_out: true },
              ],
            },
          ]
        : [],
    }),
  );
  await page.route("**/admin/api/together/read", (route) =>
    route.fulfill({
      json: [
        { id: first, name: "Wren", text: "<b>Mine.</b>\u202E", written_by: "person", names_another: false, unreadable: false },
        { id: second, name: null, text: "Rain again.", written_by: "ai_changed", names_another: true, unreadable: true },
      ],
    }),
  );
  await page.route("**/admin/api/together/picture", (route) =>
    route.fulfill({ body: Buffer.from(PICTURE, "base64") }),
  );
  await page.route("**/admin/api/together/close", (route) => {
    open = false;
    return route.fulfill({ status: 204 });
  });
}

test("an admin reads reported messages of a shared story and closes them", async ({ page }) => {
  await setUp(page);
  const wren = await join(page);
  const users = (await (await page.request.get("/admin/api/users")).json()) as {
    id: string;
    email: string;
  }[];
  await pretendMessages(page, users.find(({ email }) => email === wren.email)!.id);
  await page.getByRole("link", { name: "Reports" }).click();
  await expect(page.getByText("2 messages")).toBeVisible();
  await page.getByRole("button", { name: /^Read what was reported/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Read it" }).click();
  await expect(heading(page, "Messages from a shared story")).toBeFocused();
  const lines = page.getByRole("list", { name: "Everything in it" });
  await expect(lines.getByText("<b>Mine.</b>[U+202E]", { exact: true })).toBeVisible();
  await expect(lines.getByText("Marked as written by the AI and changed by the host.")).toBeVisible();
  await expect(lines.getByText("It claims to be from another player.")).toBeVisible();
  await expect(lines.getByText("Someone who has left")).toBeVisible();
  await expect(lines.getByText("It has none.")).toBeVisible();
  await expect(lines.getByText("InnKeeper does not make or show such a message")).toBeVisible();
  await expect(lines.getByText("there was no room to keep it")).toBeVisible();
  await page.getByRole("button", { name: "Open picture 0" }).click();
  await expect(page.getByRole("img", { name: "Number 0" })).toBeVisible();
  await page.getByRole("button", { name: `Stop ${wren.email} sharing` }).click();
  await expect(page.getByText(`${wren.email} cannot share anything privately now.`)).toBeVisible();
  await page.getByRole("button", { name: "Close the report" }).click();
  await page.getByRole("button", { name: "Close and delete" }).click();
  await expect(heading(page, "Reports")).toBeVisible();
  await expect(page.getByText("You can never see what people play together")).toBeVisible();
});

test("an admin raises a published item's level and takes it down", async ({ page, browser }) => {
  const other = await (await browser.newContext()).newPage();
  await setUp(other);
  await setUp(page);
  const [wren, ilse] = [await join(page), await join(page)];
  const name = `Mirelle ${Date.now()}`;
  await reportItem(wren.cookie, ilse.cookie, name);
  await page.getByRole("link", { name: "Reports" }).click();
  await page.getByRole("button", { name: `Look at ${name}` }).click();
  await expect(heading(page, name)).toBeVisible();
  await expect(page.getByText("Wrong level, or a missing theme (1)")).toBeVisible();
  const texts = page.getByRole("list", { name: "What it says" });
  await expect(texts.getByText("Flour on both sleeves.")).toBeVisible();
  await expect(texts.getByText("Looks", { exact: true })).toBeVisible();
  await expect(texts.getByText("Playable")).toHaveCount(0);
  await page.getByText("Every field, with the settings").click();
  await expect(page.getByRole("list", { name: "Everything in it" }).getByText("Playable")).toBeVisible();
  await page.getByRole("button", { name: "Open picture 0" }).click();
  await expect(page.getByRole("img", { name: "Number 0" })).toBeVisible();

  await page.getByRole("button", { name: "Change its level" }).click();
  const form = page.getByRole("dialog", { name: "Change its level" });
  await form.getByLabel("Level").selectOption("edge");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByText("Edge needs at least one")).toBeVisible();
  await form.getByLabel("Themes to add").fill("duel,");
  await form.getByLabel("Themes to add").press("Enter");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Marked Edge.")).toBeVisible();

  await page.getByRole("button", { name: "Take it down" }).click();
  const question = page.getByRole("dialog", { name: "Take it down?" });
  await expect(question.getByLabel("Reason")).toHaveValue("wrong_level");
  await question.getByRole("button", { name: "Take it down" }).click();
  await expect(heading(page, "Reports")).toBeVisible();
  await expect(page.getByRole("button", { name: `Look at ${name}` })).toHaveCount(0);

  await page.getByText("SFW", { exact: true }).click();
  await expect(page.getByText("The library now accepts up to SFW.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("radio", { name: "SFW", exact: true })).toBeChecked();
  await page.getByText("Edge", { exact: true }).click();
  await expect(page.getByText("The library now accepts up to Edge.")).toBeVisible();

  await other.reload();
  await expect(other.getByText("Another admin took something out of the library.")).toBeVisible();
});

test("a used or shortened setup link is explained", async ({ page }) => {
  await page.goto(`/admin#setup=${"A".repeat(43)}`);
  await expect(heading(page, "This link does not work")).toBeVisible();
  await page.getByRole("link", { name: "Go to sign-in" }).click();
  await expect(heading(page, "Admin sign-in")).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  for (const [name, viewport] of Object.entries(sizes)) {
    test(`readable on a ${name} in ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      const look = async (title: string, picture: string) => {
        await expect(heading(page, title)).toBeVisible();
        await expectAccessible(page);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(wide).toBeLessThanOrEqual(viewport.width);
        const folder = process.env.ADMIN_PICTURES;
        if (folder) {
          await page.screenshot({ path: `${folder}/${picture}-${name}-${colorScheme}.png`, fullPage: true });
        }
      };
      await page.goto(setupLink());
      await look("Before you begin", "terms");
      await agree(page, "Next");
      await look("Make your admin account", "set-up");
      await setUp(page);
      await look("People", "people");
      await page.getByRole("button", { name: "Invite someone" }).click();
      await page.getByRole("button", { name: "Make a link" }).click();
      await expect(page.getByRole("dialog", { name: "Send this link" })).toBeVisible();
      await look("People", "invite");
      await page.getByRole("button", { name: "Done" }).click();
      const service = await pretendService([...TWO, ...SEVERAL]);
      await addService(page, "Attic computer", service.address, "sk-otter-1");
      await expect(page.getByRole("button", { name: "Choose small-one" })).toBeVisible();
      for (const model of ["large-one", "Lantern", "Usher"]) {
        await page.getByRole("checkbox", { name: model }).check();
      }
      await look("AI services", "models");
      await page.getByRole("button", { name: "Offer 3 models" }).click();
      await look("AI services", "models-several");
      await page.getByRole("button", { name: "Back" }).click();
      for (const model of ["large-one", "Lantern", "Usher"]) {
        await page.getByRole("checkbox", { name: model }).uncheck();
      }
      await page.getByRole("button", { name: "Choose small-one" }).click();
      await look("AI services", "model");
      await page.getByRole("button", { name: "Offer it" }).click();
      await expect(page.getByText("In use")).toBeVisible();
      await look("AI services", "services");
      await page.getByRole("button", { name: "Change Attic computer" }).click();
      await look("AI services", "service");
      await page.getByRole("button", { name: "Cancel" }).click();
      await removeService(page, "Attic computer");
      service.stop();
      const wren = await join(page);
      await page.getByRole("link", { name: "People" }).click();
      await page.getByRole("button", { name: `Manage ${wren.email}` }).click();
      await look("People", "person");
      await page.getByRole("button", { name: "Make a link for a new password" }).click();
      await look("People", "new-password");
      await page.getByRole("button", { name: "Make the link" }).click();
      await expect(page.getByRole("dialog", { name: "Send this link" })).toBeVisible();
      await look("People", "new-password-link");
      await page.getByRole("button", { name: "Done" }).click();
      await page.getByRole("button", { name: `Manage ${wren.email}` }).click();
      await page.getByRole("button", { name: "Change the picture limit" }).last().click();
      await page.getByLabel("How much?").selectOption("some");
      await look("People", "limit");
      await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
      await reportShare(wren.cookie, (await join(page)).cookie, HOSTILE);
      await reportItem(wren.cookie, (await join(page)).cookie, "Mirelle");
      await pretendMessages(page, randomUUID());
      await page.getByRole("link", { name: "Reports" }).click();
      await look("Reports", "reports");
      await page.getByRole("button", { name: `Read the share from ${wren.email}` }).click();
      await look("Reports", "share-question");
      await page.getByRole("button", { name: "Read it" }).click();
      await look("A private share", "share");
      await page.getByRole("button", { name: "All reports" }).click();
      await page.getByRole("button", { name: /^Read what was reported/ }).click();
      await page.getByRole("button", { name: "Read it" }).click();
      await look("Messages from a shared story", "messages");
      await page.getByRole("button", { name: "All reports" }).click();
      await page.getByRole("button", { name: "Look at Mirelle" }).first().click();
      await look("Mirelle", "item");
      await page.getByRole("button", { name: "Change its level" }).click();
      await look("Mirelle", "correct");
      await page.getByRole("button", { name: "Cancel" }).click();
      await page.getByRole("link", { name: "Email" }).click();
      await page.getByLabel("User name").fill("wren");
      await look("Email", "email");
      await page.getByRole("link", { name: "Backups" }).click();
      await look("Backups", "backups");
      await page.getByRole("link", { name: "Admins" }).click();
      await look("Admins", "admins");
      await page.getByRole("button", { name: "Sign out" }).click();
      await look("Admin sign-in", "sign-in");
    });
  }
}
