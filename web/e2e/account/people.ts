import { createHash, createHmac, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, type Page } from "@playwright/test";

export const PASSWORD = "seven lanterns under the willow bridge";

export const openDatabase = (data = "e2e-data") =>
  new DatabaseSync(resolve(import.meta.dirname, "../../../target", data, "innkeeper.db"), {
    timeout: 5000,
  });

/** Admins make these. Until they have a page for it, the test asks the database. */
export function invite(data = "e2e-data"): string {
  const token = randomBytes(32);
  const database = openDatabase(data);
  database
    .prepare("INSERT INTO invites (token_hash, expires_at) VALUES (?, ?)")
    .run(createHash("sha256").update(token).digest(), Math.floor(Date.now() / 1000) + 3600);
  database.close();
  return `/join#${token.toString("base64url")}`;
}

export const someone = () => `sam-${randomBytes(6).toString("hex")}@inn.example`;
export const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
export const password = (page: Page) => page.getByLabel("Password", { exact: true });
export const inside = (page: Page) =>
  expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();

/** The terms and the two boxes, which come before anything else. */
export async function agree(page: Page, next = "Next: your account") {
  await page.getByLabel("I am 18 or older, and of age where I live").check();
  await page.getByLabel("I have read the terms and agree").check();
  await button(page, next).click();
}

export async function fillDetails(page: Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await password(page).fill(PASSWORD);
  await button(page, "Next: your recovery code").click();
  // The keys are made slowly on purpose, and slower still on a busy machine.
  await expect(heading(page, "Save your recovery code")).toBeFocused({ timeout: 20_000 });
}

export const shownCode = async (page: Page) =>
  (await page.getByRole("list", { name: "Recovery code" }).getByRole("listitem").allTextContents()).join("-");

export async function finish(page: Page) {
  await page.getByLabel("I have saved this code").check();
  await button(page, "Make my account").click();
}

/** The app once more, on the server of the email tests. No admin offers a model there. At the
    first one the admin tests do for a moment, and a story begins with what the admin offers. */
export const QUIET = "http://localhost:8097";
export const joinQuiet = (page: Page) => join(page, someone(), "e2e-email-data");

export async function join(page: Page, email = someone(), data?: string) {
  await page.goto(invite(data));
  await agree(page);
  await fillDetails(page, email);
  const code = await shownCode(page);
  await finish(page);
  await inside(page);
  return { email, code };
}

/** The tab, or on a phone the way back from a page behind the settings, where the tabs are away. */
export const settings = (page: Page) => page.getByRole("link", { name: /^Settings/ }).first();

/** Lock and sign out are in the settings. */
export async function leave(page: Page, how: "Lock" | "Sign out") {
  await settings(page).click();
  await button(page, how).click();
}

export async function signIn(page: Page, email: string, secret = PASSWORD) {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await password(page).fill(secret);
  await button(page, "Sign in").click();
}

/** The code of an authenticator app, now or some 30 seconds `later`. */
export function totp(secret: string, later = 0): string {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.replaceAll(" ", "")]
    .map((c) => letters.indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + later));
  const mac = createHmac("sha1", key).update(step).digest();
  const at = mac.readUInt8(19) & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** A device whose passkeys Chromium keeps and answers for. */
export async function pretendDevice(page: Page, { opens = true } = {}) {
  const browser = await page.context().newCDPSession(page);
  await browser.send("WebAuthn.enable");
  const { authenticatorId } = await browser.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      hasPrf: opens,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { throwAway: () => browser.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId }) };
}

/**
 * Passkeys come from a password manager in the browser, not from the browser. Like
 * 1Password's, its answers are objects on which the browser's own `toJSON` fails.
 */
export const pretendManager = (page: Page) =>
  page.addInitScript(() => {
    const { credentials } = navigator;
    const get = credentials.get.bind(credentials);
    const create = credentials.create.bind(credentials);
    const copied = (from: Credential | null) => {
      const passkey = from as PublicKeyCredential;
      const answer = passkey.response as AuthenticatorAttestationResponse &
        AuthenticatorAssertionResponse;
      const response = answer.attestationObject
        ? {
            clientDataJSON: answer.clientDataJSON,
            attestationObject: answer.attestationObject,
            getAuthenticatorData: () => answer.getAuthenticatorData(),
            getTransports: () => ["internal", "hybrid"],
          }
        : {
            clientDataJSON: answer.clientDataJSON,
            authenticatorData: answer.authenticatorData,
            signature: answer.signature,
            userHandle: answer.userHandle,
          };
      const own = {
        id: passkey.id,
        rawId: passkey.rawId,
        type: passkey.type,
        authenticatorAttachment: "platform",
        response,
        getClientExtensionResults: () => passkey.getClientExtensionResults(),
      };
      const fields = Object.getOwnPropertyDescriptors(own);
      return Object.create(PublicKeyCredential.prototype, fields) as PublicKeyCredential;
    };
    credentials.get = async (options) => copied(await get(options));
    credentials.create = async (options) => copied(await create(options));
  });

export async function openSecurity(page: Page) {
  await settings(page).click();
  // A notice above the page can have the same link.
  const list = page.getByRole("navigation", { name: "Settings" });
  await list.getByRole("link", { name: "Security" }).click();
  await expect(heading(page, "Security")).toBeVisible();
  await expect(page.getByText("your stories.", { exact: false }).first()).toBeVisible();
}

/** Unfolds a line on the security page, or folds it. Goes by how it begins. */
export const press = (page: Page, title: string | RegExp) =>
  page
    .locator(".row > button", {
      hasText: typeof title === "string" ? new RegExp(`^\\s*${title}`) : title,
    })
    .click();
