import { VaultError } from "./error";
import type { Unlocker } from "./unlocker";
import { type OpenVault, openWithDevice, wrapForDevice, type WrappedCopy } from "./vault";

/**
 * Keeps the vault open across page loads. This browser holds a key that cannot
 * be read out, and the server's session holds the vault key wrapped under it.
 * Neither half is enough alone.
 */

const DATABASE = "innkeeper-vault";
const STORE = "devices";

interface DeviceKey {
  id: string;
  key: CryptoKey;
}

/** Returns the blob for the session, in base64. The browser's half is stored first. */
export async function keepOnDevice(copy: WrappedCopy, using: Unlocker): Promise<string> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "wrapKey",
    "unwrapKey",
  ]);
  const device: DeviceKey = { id: crypto.randomUUID(), key };
  const { vault, blob } = await wrapForDevice(copy, using, device.id, key);
  await run("readwrite", (store) => store.put(device, vault));
  return blob;
}

/**
 * Opens the session's blob after a reload. Undefined means this browser no
 * longer has its half, so the person has to unlock again.
 */
export async function reopenOnDevice(blob: string): Promise<OpenVault | undefined> {
  try {
    return await openWithDevice(blob, (vault) =>
      run<DeviceKey | undefined>("readonly", (store) => store.get(vault)),
    );
  } catch (error) {
    if (error instanceof VaultError && error.code === "wrong_unlock") return undefined;
    throw error;
  }
}

/** Call when signing out or locking. Forgets every vault in this browser. */
export async function forgetDevice(): Promise<void> {
  await run("readwrite", (store) => store.clear());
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
