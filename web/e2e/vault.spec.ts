import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { OpenVault, PasswordSetup, Place, WrappedCopy } from "../src/app/vault";
import type {} from "./vault/main";

test.use({ baseURL: "http://localhost:8090" });

const PASSWORD = "nine paper boats on a grey canal";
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

/** How many vaults this browser keeps. The count of locks lies beside them. */
const keptEntries = (page: Page) =>
  page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("innkeeper-vault");
      request.onsuccess = () => resolve(request.result);
    });
    return new Promise<number>((resolve) => {
      const request = database.transaction("devices").objectStore("devices").getAllKeys();
      request.onsuccess = () => {
        database.close();
        resolve(request.result.filter((key) => key !== "locks").length);
      };
    });
  });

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

test("a password vault survives a reload, and locking closes it", async ({ page }) => {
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
      await window.vault.lockVault();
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

test("the keys kept in the browser cannot be read out", async ({ page }) => {
  await open(page);
  const stored = await page.evaluate(async () => {
    const { unlocker } = await window.vault.newRecoveryCode();
    const { copies } = await window.vault.createVault([unlocker]);
    await window.vault.keepOnDevice(copies[0]!, unlocker);
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("innkeeper-vault");
      request.onsuccess = () => resolve(request.result);
    });
    const devices = await new Promise<{ browser: CryptoKey; under: CryptoKey }[]>((resolve) => {
      const request = database.transaction("devices").objectStore("devices").getAll();
      request.onsuccess = () => resolve(request.result);
    });
    const keys = [devices[0]!.browser, devices[0]!.under];
    const exported = await Promise.all(
      keys.map((key) =>
        crypto.subtle.exportKey("raw", key).then(
          () => "exported",
          () => "refused",
        ),
      ),
    );
    // Nothing kept here may be able to produce the browser key again.
    const uses = keys.map((key) => key.usages.toSorted());
    return { count: devices.length, fields: Object.keys(devices[0]!).toSorted(), exported, uses };
  });
  expect(stored).toEqual({
    count: 1,
    fields: ["browser", "id", "idle", "under", "usedAt"],
    exported: ["refused", "refused"],
    uses: [
      ["sign"],
      ["unwrapKey", "wrapKey"],
    ],
  });
});

test("locking one tab locks them all, and an unused vault expires", async ({ context }) => {
  const [here, there] = [await context.newPage(), await context.newPage()];
  await open(here);
  await open(there);
  type Tab = Window & { left?: OpenVault; heard?: number };
  const keep = (page: Page, idle: number) =>
    page.evaluate(async (idle) => {
      const { unlocker } = await window.vault.newRecoveryCode();
      const { copies } = await window.vault.createVault([unlocker]);
      return window.vault.keepOnDevice(copies[0]!, unlocker, idle);
    }, idle);
  const reopen = (page: Page, session: string) =>
    page.evaluate(async (session) => {
      const tab = window as Tab;
      tab.left = await window.vault.reopenOnDevice(session);
      window.vault.onLock(() => {
        tab.heard = (tab.heard ?? 0) + 1;
      });
      return tab.left !== undefined;
    }, session);

  const session = await keep(here, 60_000);
  expect(await reopen(there, session)).toBe(true);
  await here.evaluate(() => window.vault.lockVault());
  await there.waitForFunction(() => (window as Tab).left?.locked === true);
  expect(await there.evaluate(() => (window as Tab).heard)).toBe(1);
  expect(await reopen(there, session)).toBe(false);

  // Loading any page clears what has expired, without anyone signing in.
  await keep(here, 1);
  const kept = () => keptEntries(here);
  expect(await kept()).toBe(1);
  await here.reload();
  await expect.poll(kept).toBe(0);
});

test("an untouched tab locks itself, and one person's use does not keep another's", async ({
  page,
}) => {
  await page.clock.install();
  await open(page);
  type Tab = Window & { ada?: OpenVault; ben?: OpenVault };
  const minutes = 60_000;
  const sessions = await page.evaluate(async (minutes) => {
    const keep = async (idle: number) => {
      const { unlocker } = await window.vault.newRecoveryCode();
      const { copies } = await window.vault.createVault([unlocker]);
      return window.vault.keepOnDevice(copies[0]!, unlocker, idle);
    };
    return { ada: await keep(30 * minutes), ben: await keep(30 * minutes) };
  }, minutes);

  // After a reload only Ben's vault is in use, and he is active.
  await page.reload();
  await page.waitForFunction(() => "vault" in window);
  await page.evaluate(async (session) => {
    (window as Tab).ben = await window.vault.reopenOnDevice(session);
  }, sessions.ben);
  await page.clock.runFor(20 * minutes);
  await page.evaluate(() => window.vault.noteActivity());
  await page.clock.runFor(15 * minutes);
  const later = await page.evaluate(async (ada) => {
    const hers = await window.vault.reopenOnDevice(ada);
    return { ada: hers !== undefined, ben: (window as Tab).ben?.locked === false };
  }, sessions.ada);
  expect(later).toEqual({ ada: false, ben: true });

  // Then nobody touches the tab.
  await page.clock.runFor(40 * minutes);
  await page.waitForFunction(() => (window as Tab).ben?.locked === true);
});

test("a lock in any tab wins over keeping the vault", async ({ context }) => {
  const [here, there] = [await context.newPage(), await context.newPage()];
  await open(here);
  await open(there);
  type Tab = Window & { keeping?: Promise<string> };
  for (const locker of [here, there]) {
    // Holds the last step before the browser's half is stored.
    await here.evaluate(async () => {
      const { unlocker } = await window.vault.newRecoveryCode();
      const { copies } = await window.vault.createVault([unlocker]);
      const wrapKey = crypto.subtle.wrapKey.bind(crypto.subtle);
      await new Promise<void>((reached) => {
        crypto.subtle.wrapKey = async (...input) => {
          crypto.subtle.wrapKey = wrapKey;
          reached();
          await new Promise((resume) => window.addEventListener("resume", resume, { once: true }));
          return wrapKey(...input);
        };
        (window as Tab).keeping = window.vault.keepOnDevice(copies[0]!, unlocker).then(
          () => "stored",
          (error) => error.code,
        );
      });
    });
    await locker.evaluate(() => window.vault.lockVault());
    const outcome = await here.evaluate(() => {
      window.dispatchEvent(new Event("resume"));
      return (window as Tab).keeping;
    });
    expect(outcome).toBe("locked");
    expect(await keptEntries(here)).toBe(0);
  }
});

test("a lock that is still being stored also stops a vault from being kept", async ({ page }) => {
  await open(page);
  const outcome = await page.evaluate(async () => {
    const { unlocker } = await window.vault.newRecoveryCode();
    const { copies } = await window.vault.createVault([unlocker]);
    const locking = window.vault.lockVault();
    const keeping = window.vault.keepOnDevice(copies[0]!, unlocker).then(
      () => "stored",
      (error) => error.code,
    );
    await locking;
    return keeping;
  });
  expect(outcome).toBe("locked");
  expect(await keptEntries(page)).toBe(0);
});

test("an open vault locks when its time cannot be trusted or was never kept", async ({
  page,
}) => {
  await page.clock.install();
  await open(page);
  type Tab = Window & { mine?: OpenVault };
  const minute = 60_000;
  const day = 24 * 60 * minute;
  const start = async (keep: boolean) => {
    await page.evaluate(
      async ({ keep, idle }) => {
        const { unlocker } = await window.vault.newRecoveryCode();
        const { vault, copies } = await window.vault.createVault([unlocker]);
        if (keep) await window.vault.keepOnDevice(copies[0]!, unlocker, idle);
        (window as Tab).mine = vault;
      },
      { keep, idle: 30 * minute },
    );
    expect(await locked()).toBe(false);
  };
  const locked = () => page.evaluate(() => (window as Tab).mine?.locked);

  // Its entry goes without a message to this tab.
  await start(true);
  await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("innkeeper-vault");
      request.onsuccess = () => resolve(request.result);
    });
    const transaction = database.transaction("devices", "readwrite");
    transaction.objectStore("devices").clear();
    await new Promise((resolve) => (transaction.oncomplete = resolve));
    database.close();
  });
  await page.clock.runFor(2 * minute);
  await expect.poll(locked).toBe(true);

  // Never kept: use holds it open, and then 12 hours pass.
  await start(false);
  await page.clock.runFor(11 * 60 * minute);
  await page.evaluate(() => window.vault.noteActivity());
  await page.clock.runFor(11 * 60 * minute);
  expect(await locked()).toBe(false);
  await page.clock.runFor(2 * 60 * minute);
  await expect.poll(locked).toBe(true);

  // The clock was a year ahead and is put right.
  const now = await page.evaluate(() => Date.now());
  await page.clock.setSystemTime(now + 365 * day);
  await start(true);
  await page.clock.setSystemTime(now);
  await page.clock.runFor(2 * minute);
  await expect.poll(locked).toBe(true);

  // The computer sleeps, so no timer runs before the tab is shown again.
  await start(true);
  const asleep = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(asleep + 1000);
  await page.clock.setSystemTime(asleep + 31 * minute);
  expect(await locked()).toBe(false);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(locked).toBe(true);
});

test("without storage, a vault stays open while it is used", async ({ page }) => {
  await page.clock.install();
  await open(page);
  type Tab = Window & { mine?: OpenVault };
  const hour = 60 * 60_000;
  const locked = () => page.evaluate(() => (window as Tab).mine?.locked);
  await page.evaluate(async () => {
    IDBFactory.prototype.open = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    const { unlocker } = await window.vault.newRecoveryCode();
    (window as Tab).mine = (await window.vault.createVault([unlocker])).vault;
  });
  for (let used = 0; used < 2; used++) {
    await page.clock.runFor(11 * hour);
    expect(await locked()).toBe(false);
    await page.evaluate(() => window.vault.noteActivity());
  }
  await page.clock.runFor(13 * hour);
  await expect.poll(locked).toBe(true);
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
      otherAddress: outcome(() => window.vault.onlyOurWorkers("/assets/other.js")),
      plainText: outcome(() => new Worker("/assets/other.js")),
      secondPolicy: outcome(() =>
        trustedTypes.createPolicy("innkeeper-worker", { createScriptURL: (url: string) => url }),
      ),
    };
  });
  expect(answers).toEqual({
    otherAddress: "Error",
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

test("texts are compared by their meaning, under the app's own rules", async ({ page }) => {
  await page.goto("/");
  const found = await page.evaluate(async () => {
    const { Meaning, startWorker } = window.vault;
    const meaning = new Meaning({ start: () => startWorker("meaning"), busy: () => false });
    const texts = {
      raft: ["Four old barrels and a door took them over the water."],
      soup: ["*He stirs.* Too much salt again.", "She laughs at the soup."],
      ring: ["I sold it to pay what I owed at the card table."],
    };
    meaning.learn(Object.entries(texts).map(([key, pieces]) => ({ key, pieces })));
    const best = async (ask: string) => {
      const close = meaning.alike([ask]).map(({ key, close }) => ({ key, most: Math.max(...close[0]!) }));
      return { read: close.length, best: close.toSorted((a, b) => b.most - a.most)[0]?.key };
    };
    const asks = ["How did we cross the river?", "Why is the jewel gone?", "Who cooks badly?"];
    while (meaning.alike([asks[0]!]).length < 3) {
      await meaning.ask([asks[0]!], 5_000);
      await new Promise((done) => setTimeout(done, 50));
    }
    await meaning.ask(asks, 5_000);
    const answers = await Promise.all(asks.map(best));
    meaning.close();
    return { answers, after: meaning.alike(asks) };
  });
  expect(found.answers.map(({ best }) => best)).toEqual(["raft", "ring", "soup"]);
  expect(found.after).toEqual([]);
});
