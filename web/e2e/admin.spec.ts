import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { type AddressInfo, createServer as listen } from "node:net";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { WORKFLOW } from "../src/app/ai/comfy.fake";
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

async function setUp(page: Page) {
  const email = `keeper-${Date.now()}-${Math.floor(Math.random() * 1e6)}@desk.example`;
  await page.goto(setupLink());
  await expect(heading(page, "Set up an admin account")).toBeVisible();
  const secret = (await page.locator("form code").innerText()).replaceAll(" ", "");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Code", { exact: true }).fill(totp(secret));
  await page.getByRole("button", { name: "Make the account" }).click();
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
  await dialog.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await dialog.getByLabel("Code", { exact: true }).fill(totp(secret, 1));
  await dialog.getByRole("button", { name: "Continue" }).click();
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

test("an admin adds a passkey, signs in and confirms with it, and removes it", async ({ page }) => {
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

/** A program on this computer that lists two models and wants a key. */
async function pretendService() {
  const server = createServer((request, response) => {
    const known = request.headers.authorization === "Bearer sk-otter-1";
    const models = [{ id: "small-one" }, { id: "large-one", context_length: 32768 }];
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
  // With anything else a browser may fill in the password of these pages.
  await expect(secret).toHaveAttribute("autocomplete", "new-password");
  await secret.fill(key);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
}

async function removeService(page: Page, name: string) {
  await page.getByRole("button", { name: `Remove ${name}`, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("region", { name })).toHaveCount(0);
}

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
  const email = `wren-${Date.now()}@inn.example`;
  const proof = bytes(1, 32);
  const data = {
    invite: link.split("#")[1],
    email,
    adult: true,
    password: { kdf: 1, salt: bytes(7, 16), proof },
    keys: [key("password"), key("recovery")],
    trust_device: false,
  };
  const joined = await page.request.post("/api/auth/sign-up", { headers, data });
  expect(joined.status()).toBe(200);
  const signIn = async () => {
    const data = { email, proof, trust_device: false };
    return (await page.request.post("/api/auth/password/sign-in", { headers, data })).status();
  };
  return { email, signIn };
}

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
  await expect(dialog.getByText("Like everyone: no limit.")).toBeVisible();
  await dialog.getByRole("button", { name: "Change the limit" }).click();
  const limit = page.getByRole("dialog", { name: "Daily limit for shared AI" });
  await limit.getByLabel("How much?").selectOption("some");
  await limit.getByLabel("Tokens in a day").fill("90000");
  await limit.getByRole("button", { name: "Save" }).click();
  await expect(limit).toBeHidden();
  await manage.click();
  await expect(dialog.getByText("A limit of their own: 90,000 tokens a day.")).toBeVisible();

  await dialog.getByRole("button", { name: "Remove" }).click();
  const question = page.getByRole("dialog", { name: "Remove this account?" });
  const remove = question.getByRole("button", { name: "Remove for good" });
  await expect(remove).toBeDisabled();
  await question.getByLabel("Type their email address").fill(wren.email);
  await remove.click();
  await expect(theirs).toHaveCount(0);
  expect(await wren.signIn()).toBe(401);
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
      await look("Set up an admin account", "set-up");
      await setUp(page);
      await look("People", "people");
      await page.getByRole("button", { name: "Invite someone" }).click();
      await page.getByRole("button", { name: "Make a link" }).click();
      await expect(page.getByRole("dialog", { name: "Send this link" })).toBeVisible();
      await look("People", "invite");
      await page.getByRole("button", { name: "Done" }).click();
      const service = await pretendService();
      await addService(page, "Attic computer", service.address, "sk-otter-1");
      await expect(page.getByRole("button", { name: "Choose small-one" })).toBeVisible();
      await look("AI services", "models");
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
      await page.getByRole("button", { name: "Change the limit" }).last().click();
      await page.getByLabel("How much?").selectOption("some");
      await look("People", "limit");
      await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
      await page.getByRole("link", { name: "Email" }).click();
      await page.getByLabel("User name").fill("wren");
      await look("Email", "email");
      await page.getByRole("link", { name: "Admins" }).click();
      await look("Admins", "admins");
      await page.getByRole("button", { name: "Sign out" }).click();
      await look("Admin sign-in", "sign-in");
    });
  }
}
