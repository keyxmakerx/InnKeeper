import {
  addUnlocker,
  dropUnlocker,
  enterPassword,
  type Unlocker,
  VaultError,
  type WrappedCopy,
} from "../../vault";
import * as api from "../api";
import type { Account } from "../api";
import { usePasskey } from "../passkeys";

/**
 * Every change to how an account is protected asks first who is there. The
 * server wants proof that is minutes old, and only a way to unlock can make
 * another one, because an open vault never gives out its key.
 */

/** What the person fills in to show who they are. */
export class Who {
  by = $state<"password" | "passkey">("password");
  password = $state("");
  code = $state("");

  constructor({ password }: Account) {
    if (!password) this.by = "passkey";
  }

  clear(): void {
    this.password = "";
    this.code = "";
  }
}

export interface Proof {
  copies: WrappedCopy[];
  /** Drop it when the work is done. A passkey may give none. */
  unlocker: Unlocker | undefined;
}

export async function prove({ email }: Account, who: Who): Promise<Proof> {
  if (who.by === "passkey") {
    const { proof, unlocker } = await usePasskey(await api.startPasskeyConfirm());
    return { copies: await api.confirmPasskey(proof), unlocker };
  }
  const keys = await enterPassword(who.password, await api.passwordHint(email));
  try {
    return { copies: await api.confirmPassword(keys, who.code), unlocker: keys.unlocker };
  } finally {
    // A code works once.
    who.code = "";
  }
}

export function dropProof(proof: Proof | undefined): void {
  if (proof?.unlocker) dropUnlocker(proof.unlocker);
}

/** Proves who is there, does the work and forgets the proof. */
export async function proving<T>(
  account: Account,
  who: Who,
  work: (proof: Proof) => Promise<T>,
): Promise<T> {
  const proof = await prove(account, who);
  try {
    return await work(proof);
  } finally {
    dropProof(proof);
  }
}

/** The current vault's key, wrapped for one more way to unlock. */
export async function wrapFor(
  { vault }: Account,
  { copies, unlocker }: Proof,
  added: Unlocker,
): Promise<WrappedCopy> {
  for (const copy of copies) {
    if (!unlocker || copy.kind !== unlocker.kind || copy.vault !== vault) continue;
    try {
      const made = await addUnlocker(copy, unlocker, added);
      // Bound inside the copy, whatever the server said about it.
      if (made.vault === vault) return made;
    } catch (error) {
      if (!(error instanceof VaultError) || !["wrong_unlock", "damaged"].includes(error.code)) {
        throw error;
      }
    }
  }
  throw new VaultError("wrong_unlock");
}
