import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { PasswordSetup, Place, WrappedCopy } from "../src/app/vault";
import type {} from "./vault/main";

test.use({ baseURL: "http://localhost:8090" });

const PASSWORD = "a made-up test passphrase";
const NOTE = "The tide went out at noon.";
const PLACE: Place = {
  collection: "message",
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  parent: "bbbbbbbb-0000-4000-8000-000000000002",
  version: 1,
};

/** Opens the test page and collects anything the browser complains about. */
async function open(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toContain("innkeeper-worker");
  await page.waitForFunction(() => "vault" in window);
  return problems;
}

test("the vault test page is not in the built app", () => {
  const marked = (folder: string) => {
    const files = readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
    expect(files).not.toEqual([]);
    return files.filter((file) => readFileSync(file).includes("vault-test-page"));
  };
  const web = resolve(import.meta.dirname, "..");
  // Finding the mark in the test build shows that the search works.
  expect(marked(resolve(web, "../target/e2e-vault-web"))).not.toEqual([]);
  expect(marked(resolve(web, "dist"))).toEqual([]);
});

test("a password vault survives a reload, and signing out closes it", async ({ page }) => {
  const problems = await open(page);
  const workers: string[] = [];
  let ended = 0;
  page.on("worker", (worker) => {
    workers.push(worker.url());
    worker.on("close", () => ended++);
  });

  const kept = await page.evaluate(
    async ({ password, place, note }) => {
      const keys = await window.vault.newPassword(password);
      const { vault, copies } = await window.vault.createVault([keys.unlocker]);
      const blob = await vault.seal(place, new TextEncoder().encode(note));
      return {
        setup: { salt: keys.salt, kdf: keys.kdf } satisfies PasswordSetup,
        signIn: keys.signIn,
        copy: copies[0]!,
        record: window.vault.toBase64(blob),
        session: await window.vault.keepOnDevice(copies[0]!, keys.unlocker),
      };
    },
    { password: PASSWORD, place: PLACE, note: NOTE },
  );
  // The hash ran in the vault's own worker, which ended straight after.
  expect(workers).toHaveLength(1);
  expect(workers[0]).toMatch(/^http:\/\/localhost:8090\/assets\/password\.worker-[\w-]+\.js$/);
  await expect.poll(() => ended).toBe(1);

  await page.reload();
  await page.waitForFunction(() => "vault" in window);
  const reload = await page.evaluate(
    async ({ kept, place }) => {
      const read = async (session: string) => {
        const vault = await window.vault.reopenOnDevice(session);
        if (!vault) return undefined;
        const bytes = await vault.open(place, window.vault.fromBase64(kept.record));
        return new TextDecoder().decode(bytes);
      };
      const open = await read(kept.session);
      await window.vault.forgetDevice();
      return { open, forgotten: (await read(kept.session)) === undefined };
    },
    { kept, place: PLACE },
  );
  expect(reload).toEqual({ open: NOTE, forgotten: true });

  const again = await page.evaluate(
    async ({ kept, password }) => {
      const keys = await window.vault.enterPassword(password, kept.setup);
      const vault = await window.vault.openVault(kept.copy, keys.unlocker);
      const wrong = await window.vault.enterPassword(`${password}!`, kept.setup);
      const refused = await window.vault.openVault(kept.copy, wrong.unlocker).then(
        () => "opened",
        (error) => error.code as string,
      );
      return { signIn: keys.signIn, vault: vault.id, refused };
    },
    { kept, password: PASSWORD },
  );
  expect(again).toEqual({ signIn: kept.signIn, vault: kept.copy.vault, refused: "wrong_unlock" });
  expect(problems).toEqual([]);
});

test("neither the browser's half nor the session's half gives up the key", async ({ page }) => {
  await open(page);
  const stored = await page.evaluate(async () => {
    const { unlocker } = await window.vault.newRecoveryCode();
    const { copies } = await window.vault.createVault([unlocker]);
    await window.vault.keepOnDevice(copies[0]!, unlocker);
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("innkeeper-vault");
      request.onsuccess = () => resolve(request.result);
    });
    const devices = await new Promise<{ key: CryptoKey }[]>((resolve) => {
      const request = database.transaction("devices").objectStore("devices").getAll();
      request.onsuccess = () => resolve(request.result);
    });
    const key = devices[0]!.key;
    const exported = await crypto.subtle.exportKey("raw", key).then(
      () => "exported",
      () => "refused",
    );
    return { count: devices.length, readable: key.extractable, exported };
  });
  expect(stored).toEqual({ count: 1, readable: false, exported: "refused" });
});

test("no script but the password worker can start", async ({ page }) => {
  await open(page);
  const answers = await page.evaluate(() => {
    const outcome = (attempt: () => unknown) => {
      try {
        attempt();
        return "allowed";
      } catch (error) {
        return (error as Error).name;
      }
    };
    const { trustedTypes } = window as unknown as {
      trustedTypes: { createPolicy(name: string, rules: object): unknown };
    };
    return {
      otherAddress: outcome(() => window.vault.onlyPasswordWorker("/assets/other.js")),
      plainText: outcome(() => new Worker("/assets/other.js")),
      secondPolicy: outcome(() =>
        trustedTypes.createPolicy("innkeeper-worker", { createScriptURL: (url: string) => url }),
      ),
    };
  });
  expect(answers).toEqual({
    otherAddress: "VaultError",
    plainText: "TypeError",
    secondPolicy: "TypeError",
  });
});

test("a passkey opens the vault and its secret is never sent", async ({ page }) => {
  const problems = await open(page);
  const browser = await page.context().newCDPSession(page);
  await browser.send("WebAuthn.enable");
  await browser.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      hasPrf: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  const sent: string[] = [];
  page.on("request", (request) => {
    sent.push(`${request.url()} ${request.postData() ?? ""}`);
  });

  const result = await page.evaluate(
    async ({ place, note }) => {
      const { vault: api } = window;
      const post = (body: unknown) =>
        fetch("/api/passkey-test", { method: "POST", body: JSON.stringify(body) });
      const random = () => crypto.getRandomValues(new Uint8Array(32));

      const created = (await navigator.credentials.create({
        publicKey: {
          challenge: random(),
          rp: { name: "Vault test" },
          user: { id: random(), name: "sam", displayName: "Sam" },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
          extensions: api.passkeyExtensions(),
        },
      })) as PublicKeyCredential;
      await post((await api.readPasskey(created)).json);

      const signIn = async () => {
        const credential = (await navigator.credentials.get({
          publicKey: {
            challenge: random(),
            userVerification: "required",
            extensions: api.passkeyExtensions(),
          },
        })) as PublicKeyCredential;
        const answer = await api.readPasskey(credential);
        await post(answer.json);
        if (!answer.unlocker) throw new Error("The passkey gave no unlock secret");
        return { credential, unlocker: answer.unlocker };
      };

      // Another way to unlock comes first, then the passkey is added to it.
      const recovery = await api.newRecoveryCode();
      const { vault, copies } = await api.createVault([recovery.unlocker]);
      const blob = await vault.seal(place, new TextEncoder().encode(note));
      const first = await signIn();
      const copy = await api.addUnlocker(copies[0]!, recovery.unlocker, first.unlocker);
      await post(copy);

      const second = await signIn();
      const opened = await api.openVault(copy, second.unlocker);
      const secret = second.credential.getClientExtensionResults().prf?.results?.first;
      return {
        copy,
        note: new TextDecoder().decode(await opened.open(place, blob)),
        secret: api.toBase64(new Uint8Array(secret as ArrayBuffer)),
        raw: JSON.stringify(second.credential),
      };
    },
    { place: PLACE, note: NOTE },
  );

  expect(result.note).toBe(NOTE);
  expect((result.copy as WrappedCopy).kind).toBe("passkey");

  const secret = Buffer.from(result.secret, "base64");
  expect(secret).toHaveLength(32);
  const shapes = [secret.toString("base64url"), result.secret.replace("=", ""), secret.toString("hex")];
  // The browser's own JSON does contain it, which is what makes this test
  // able to fail.
  expect(shapes.some((shape) => result.raw.includes(shape))).toBe(true);
  expect(sent.filter((request) => request.includes("/api/passkey-test"))).toHaveLength(4);
  for (const request of sent) {
    for (const shape of shapes) expect(request).not.toContain(shape);
  }
  // The test address does not exist, so the browser reports each 404.
  expect(problems.filter((problem) => !problem.includes("404"))).toEqual([]);
});
