import { VaultError } from "./error";
import { lockAllTabs, lockCount, onLock, onOpen } from "./lock";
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
/** Beside the entries: counts the locks, so that nothing is stored across one. */
const LOCKS = "locks";
const HOUR = 60 * 60 * 1000;

/** Idle limits, the same as for the server's sessions. */
const USUAL_IDLE = 12 * HOUR;
export const TRUSTED_IDLE = 30 * 24 * HOUR;

interface Entry extends DeviceKeys {
  /** Milliseconds without use before this entry is worthless. */
  idle: number;
  usedAt: number;
}

/**
 * The vaults open in this tab. A kept one has an entry that all tabs share. One
 * that was never kept, such as when storage is blocked, only has the time here.
 */
const inUse = new Map<string, { kept: boolean; usedAt: number }>();

/** How far a clock may be set back before a time in the future is a wrong one. */
const CLOCK_SLACK = 5 * 60_000;

function expired({ idle, usedAt }: Pick<Entry, "idle" | "usedAt">): boolean {
  const unused = Date.now() - usedAt;
  return unused > idle || unused < -CLOCK_SLACK;
}

/**
 * Returns the blob for the session, in base64. The browser's half is stored
 * first. For a device the person trusts, pass `TRUSTED_IDLE`. Throws `locked` if
 * any tab locked in the meantime.
 */
export async function keepOnDevice(
  copy: WrappedCopy,
  using: Unlocker,
  idle = USUAL_IDLE,
): Promise<string> {
  // The count in this tab also notices a lock that was stored just before the
  // next line reads the count of all tabs.
  const beforeHere = lockCount();
  const before = await run<number | undefined>("readonly", (store) => store.get(LOCKS));
  const under = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "wrapKey",
    "unwrapKey",
  ]);
  const id = crypto.randomUUID();
  const { vault, browser, blob } = await splitForDevice(copy, using, id, under);
  const entry: Entry = { id, browser, under, idle, usedAt: Date.now() };
  let stored = false;
  await run("readwrite", (store) => {
    const locks = store.get(LOCKS) as IDBRequest<number | undefined>;
    locks.onsuccess = () => {
      if (locks.result !== before || lockCount() !== beforeHere) return;
      stored = true;
      store.put(entry, vault);
    };
    return locks;
  });
  if (!stored) throw new VaultError("locked");
  watch(vault, true);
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
      watch(vault.id, true);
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
    await run("readwrite", (store) => {
      const locks = store.get(LOCKS) as IDBRequest<number | undefined>;
      locks.onsuccess = () => {
        store.clear();
        store.put((locks.result ?? 0) + 1, LOCKS);
      };
      return locks;
    });
  } catch {
    // The count takes space, and there may be none left. Without it, nothing was
    // cleared either. Clearing alone needs no space.
    await run("readwrite", (store) => store.clear());
  } finally {
    lockAllTabs();
  }
}

const CHECK_EVERY = 60_000;
let timer: ReturnType<typeof setInterval> | undefined;

/** Locks the vaults that nobody uses. */
function check(): void {
  void lockUnused();
}

/** From here on, this tab locks by itself once the vault goes unused. */
function watch(vault: string, kept: boolean): void {
  inUse.set(vault, { kept: kept || inUse.get(vault)?.kept === true, usedAt: Date.now() });
  if (timer !== undefined) return;
  timer = setInterval(check, CHECK_EVERY);
  // Timers stop while a computer sleeps or a tab is frozen.
  document.addEventListener("visibilitychange", check);
}

if (typeof document !== "undefined") {
  onOpen((vault) => watch(vault, false));
  onLock((vaults) => {
    for (const id of vaults ?? [...inUse.keys()]) inUse.delete(id);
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
  // The clock may have been set back since.
  if (Math.abs(Date.now() - noted) < CHECK_EVERY) return;
  noted = Date.now();
  await lockUnused();
  for (const vault of inUse.values()) vault.usedAt = Date.now();
  if ([...inUse.values()].some(({ kept }) => kept)) await touch();
}

/** Locks a kept vault too when its entry is gone or cannot be read. */
async function lockUnused(): Promise<void> {
  // First, because an entry can be stored while the others are being read.
  const open = [...inUse];
  const left = await clearExpired().catch(() => new Set<string>());
  const unused = open.filter(
    ([id, use]) =>
      // Locked or opened anew since. Locking again could hit what opens next.
      inUse.get(id) === use &&
      !left.has(id) &&
      (use.kept || expired({ idle: USUAL_IDLE, usedAt: use.usedAt })),
  );
  if (unused.length > 0) lockAllTabs(unused.map(([id]) => id));
}

async function touch(): Promise<void> {
  await each((cursor) => {
    // Another person's vault in the same browser keeps its own time.
    if (!inUse.has(cursor.key as string)) return;
    cursor.update({ ...(cursor.value as Entry), usedAt: Date.now() } satisfies Entry);
  });
}

/** Returns the ids of the vaults that still have an entry. */
async function clearExpired(): Promise<Set<string>> {
  const found: string[] = [];
  const left = new Set<string>();
  await each((cursor) => {
    if (!expired(cursor.value as Entry)) {
      left.add(cursor.key as string);
      return;
    }
    found.push(cursor.key as string);
    cursor.delete();
  });
  if (found.length > 0) lockAllTabs(found);
  return left;
}

// The server's half goes when the session ends, but only the browser can drop
// its own. So the first page load after the idle time does, signed in or not.
if (typeof indexedDB !== "undefined") {
  clearExpired().catch(() => {
    // Storage is blocked, so nothing is kept here either.
  });
}

/** Visits every entry. */
async function each(use: (cursor: IDBCursorWithValue) => void): Promise<void> {
  await run("readwrite", (store) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (cursor.key !== LOCKS) use(cursor);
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
