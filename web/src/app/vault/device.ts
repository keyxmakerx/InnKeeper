import { VaultError } from "./error";
import { lockAllTabs, onLock } from "./lock";
import type { Unlocker } from "./unlocker";
import {
  type DeviceKeys,
  type OpenVault,
  openWithDevice,
  splitForDevice,
  type WrappedCopy,
} from "./vault";

/**
 * Keeps the vault open across page loads. Of the vault's two keys, this browser
 * holds one, which cannot be read out. The server's session holds the other,
 * wrapped under a key that also stays here. Neither side is enough alone.
 */

const DATABASE = "innkeeper-vault";
const STORE = "devices";
const HOUR = 60 * 60 * 1000;

/** Idle limits, the same as for the server's sessions. */
const USUAL_IDLE = 12 * HOUR;
export const TRUSTED_IDLE = 30 * 24 * HOUR;

interface Entry extends DeviceKeys {
  /** Milliseconds without use before this entry is worthless. */
  idle: number;
  usedAt: number;
}

/** The vaults that this tab kept or reopened. */
const inUse = new Set<string>();

const expired = (entry: Entry) => Date.now() - entry.usedAt > entry.idle;

/**
 * Returns the blob for the session, in base64. The browser's half is stored
 * first. For a device the person trusts, pass `TRUSTED_IDLE`.
 */
export async function keepOnDevice(
  copy: WrappedCopy,
  using: Unlocker,
  idle = USUAL_IDLE,
): Promise<string> {
  const under = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "wrapKey",
    "unwrapKey",
  ]);
  const id = crypto.randomUUID();
  const { vault, browser, blob } = await splitForDevice(copy, using, id, under);
  const entry: Entry = { id, browser, under, idle, usedAt: Date.now() };
  await run("readwrite", (store) => store.put(entry, vault));
  watch(vault);
  return blob;
}

/**
 * Opens the session's blob after a reload. Undefined means this browser no
 * longer has its half, so the person has to unlock again.
 */
export async function reopenOnDevice(blob: string): Promise<OpenVault | undefined> {
  await clearExpired();
  try {
    const vault = await openWithDevice(blob, (id) =>
      run<Entry | undefined>("readonly", (store) => store.get(id)),
    );
    if (vault) {
      watch(vault.id);
      await touch();
    }
    return vault;
  } catch (error) {
    // Not this browser's half, or another tab locked in the meantime.
    const again = error instanceof VaultError && ["wrong_unlock", "locked"].includes(error.code);
    if (again) return undefined;
    throw error;
  }
}

/**
 * Locks every vault in every open tab and forgets this browser's half. Call it
 * for signing out and for locking. `onLock` tells the screens.
 */
export async function lockVault(): Promise<void> {
  try {
    await run("readwrite", (store) => store.clear());
  } finally {
    lockAllTabs();
  }
}

const CHECK_EVERY = 60_000;
let timer: ReturnType<typeof setInterval> | undefined;

/** Locks tabs that nobody touches, or all of them if the time cannot be read. */
function check(): void {
  clearExpired().catch(() => lockAllTabs());
}

/** From here on, this tab locks by itself once the vault goes unused. */
function watch(vault: string): void {
  inUse.add(vault);
  if (timer !== undefined) return;
  timer = setInterval(check, CHECK_EVERY);
  // Timers stop while a computer sleeps or a tab is frozen.
  document.addEventListener("visibilitychange", check);
}

if (typeof document !== "undefined") {
  onLock((vaults) => {
    for (const id of vaults ?? [...inUse]) inUse.delete(id);
    if (inUse.size > 0) return;
    clearInterval(timer);
    timer = undefined;
    document.removeEventListener("visibilitychange", check);
  });
}

let noted = 0;

/**
 * Call this when the person does something, as often as you like. It restarts
 * the idle time, or locks if that has already run out, such as after sleep.
 */
export async function noteActivity(): Promise<void> {
  if (Date.now() - noted < CHECK_EVERY) return;
  noted = Date.now();
  await clearExpired();
  await touch();
}

async function touch(): Promise<void> {
  await each((cursor) => {
    // Another person's vault in the same browser keeps its own time.
    if (!inUse.has(cursor.key as string)) return;
    cursor.update({ ...(cursor.value as Entry), usedAt: Date.now() } satisfies Entry);
  });
}

async function clearExpired(): Promise<void> {
  const found: string[] = [];
  await each((cursor) => {
    if (!expired(cursor.value as Entry)) return;
    found.push(cursor.key as string);
    cursor.delete();
  });
  if (found.length > 0) lockAllTabs(found);
}

// The server's half goes when the session ends, but only the browser can drop
// its own. So the first page load after the idle time does, signed in or not.
if (typeof indexedDB !== "undefined") {
  clearExpired().catch(() => {
    // Storage is blocked, so nothing is kept here either.
  });
}

async function each(use: (cursor: IDBCursorWithValue) => void): Promise<void> {
  await run("readwrite", (store) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      use(cursor);
      cursor.continue();
    };
    return request;
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = use(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}
