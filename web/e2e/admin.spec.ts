import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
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
  await page.getByRole("button", { name: "Sign in" }).click();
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
      await page.getByRole("link", { name: "Admins" }).click();
      await look("Admins", "admins");
      await page.getByRole("button", { name: "Sign out" }).click();
      await look("Admin sign-in", "sign-in");
    });
  }
}
