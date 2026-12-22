import init, * as wasm from "../../wasm/inn_wasm";
import type { Bytes } from "./bytes";
import { VaultError } from "./error";

/**
 * The Rust side of the vault: byte formats and what each encryption is bound
 * to. Loads on first use.
 */
export async function core(): Promise<typeof wasm> {
  await init();
  return wasm;
}

/** Runs a call into the core and turns its error codes into `VaultError`. */
export function checked<T>(call: () => T): T {
  try {
    return call();
  } catch (thrown) {
    throw VaultError.from(thrown);
  }
}

/** The core always returns bytes in a buffer of their own. */
export const owned = (bytes: Uint8Array): Bytes => bytes as Bytes;
