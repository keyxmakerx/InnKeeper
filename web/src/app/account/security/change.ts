import { addUnlocker, dropUnlocker, newPassword, newRecoveryCode } from "../../vault";
import * as api from "../api";
import { type Account, mayHaveWorked } from "../api";
import { makePasskey, usePasskey } from "../passkeys";
import { dropProof, type Proof, prove, proving, type Who, wrapFor } from "./proof.svelte";

/** The answer got lost, so the change may have happened. */
export class Unsure extends Error {}

/** Signs out everywhere else too. Throws `Unsure` if no answer came to the change. */
export async function changePassword(account: Account, who: Who, next: string): Promise<void> {
  // First, because it is the slow part and may refuse the password.
  const added = await newPassword(next, [account.email]);
  try {
    await proving(account, who, async (proof) => {
      const copy = await wrapFor(account, proof, added.unlocker);
      try {
        await api.changePassword(added, copy);
      } catch (error) {
        throw mayHaveWorked(error) ? new Unsure() : error;
      }
    });
  } finally {
    dropUnlocker(added.unlocker);
  }
}

/** The old code works until `save`, so that nobody ends up without one. */
export interface NewCode {
  code: string;
  save: () => Promise<unknown>;
}

export function newCode(account: Account, who: Who): Promise<NewCode> {
  return proving(account, who, async (proof) => {
    const { code, unlocker } = await newRecoveryCode();
    try {
      const copy = await wrapFor(account, proof, unlocker);
      return { code, save: () => api.changeRecovery(copy) };
    } finally {
      dropUnlocker(unlocker);
    }
  });
}

/** A passkey that signs in already, but must still show that it can unlock. */
export interface NewPasskey {
  id: string;
  /** The browser's own id for it. */
  credential: string;
  /**
   * Uses it once. False if it can only sign in. Many passkeys give their unlock
   * secret only now and not when they are made, and some never.
   */
  test: () => Promise<boolean>;
  drop: () => void;
}

export async function newPasskey(account: Account, who: Who): Promise<NewPasskey> {
  const proof = await prove(account, who);
  const drop = () => dropProof(proof);
  try {
    const made = await makePasskey(await api.startNewPasskey());
    if (made.unlocker) dropUnlocker(made.unlocker);
    const passkey = { id: await api.addPasskey(made.proof), credential: made.id };
    const test = async () => {
      const opens = await tryPasskey(account, proof, passkey);
      if (opens) drop();
      return opens;
    };
    return { ...passkey, test, drop };
  } catch (error) {
    drop();
    throw error;
  }
}

/**
 * Uses a passkey once and, if it can unlock, gives it its copy of the vault's
 * key. Another passkey must not answer, or the copy would go to the wrong one.
 */
export async function tryPasskey(
  account: Account,
  proof: Proof,
  { id, credential }: { id: string; credential: string },
): Promise<boolean> {
  const used = await usePasskey(await api.startPasskeyConfirm(), credential);
  try {
    if (used.id !== credential) throw new Error("Another passkey answered");
    await api.confirmPasskey(used.proof);
    if (!used.unlocker) return false;
    const copy = await wrapFor(account, proof, used.unlocker);
    // Opens it once more before anybody relies on it.
    await addUnlocker(copy, used.unlocker, used.unlocker);
    await api.savePasskeyCopy(id, copy);
    return true;
  } finally {
    if (used.unlocker) dropUnlocker(used.unlocker);
  }
}
