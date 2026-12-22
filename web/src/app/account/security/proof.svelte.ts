import {
  addUnlocker,
  dropUnlocker,
  enterPassword,
  takeOutKey,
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
  /** The browser's id of the passkey, if it was one. */
  credential?: string;
}

export async function prove({ email }: Account, who: Who): Promise<Proof> {
  if (who.by === "passkey") {
    const { id, proof, unlocker } = await usePasskey(await api.startPasskeyConfirm());
    return { copies: await api.confirmPasskey(proof), unlocker, credential: id };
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
  account: Account,
  proof: Proof,
  added: Unlocker,
): Promise<WrappedCopy> {
  return withCopy(account, proof, async (copy, unlocker) => {
    const made = await addUnlocker(copy, unlocker, added);
    // Bound inside the copy, whatever the server said about it.
    return made.vault === account.vault ? made : undefined;
  });
}

/** For "Change my lock": the key itself. */
export const keyFrom = (account: Account, proof: Proof): Promise<string> =>
  withCopy(account, proof, takeOutKey);

/**
 * What a copy in a file gets, to open with today's recovery code and password.
 * The password's is one that has just opened the vault. Nobody can say that of
 * the code's, so it is the one that the server names first: the one in use.
 */
export async function waysIn(account: Account, proof: Proof): Promise<WrappedCopy[]> {
  const mine = proof.copies.filter(({ vault }) => vault === account.vault);
  const code = mine.find(({ kind }) => kind === "recovery");
  if (!code) throw new VaultError("damaged");
  if (proof.unlocker?.kind !== "password") return [code];
  const password = await withCopy(account, proof, async (copy, unlocker) => {
    await takeOutKey(copy, unlocker);
    return copy;
  });
  return [password, code];
}

/**
 * The key of a vault from before a fresh start. Undefined if none of the copies
 * for one of these vaults opens with it.
 */
export async function keyBefore(
  copies: readonly WrappedCopy[],
  unlocker: Unlocker,
): Promise<{ vault: string; key: string } | undefined> {
  for (const copy of copies) {
    if (copy.kind !== unlocker.kind) continue;
    try {
      return { vault: copy.vault, key: await takeOutKey(copy, unlocker) };
    } catch (error) {
      if (!unfit(error)) throw error;
    }
  }
  return undefined;
}

const unfit = (error: unknown) =>
  error instanceof VaultError && ["wrong_unlock", "damaged"].includes(error.code);

/** Tries the copies of the current vault that fit, until one opens. */
async function withCopy<T>(
  { vault }: Account,
  { copies, unlocker }: Proof,
  use: (copy: WrappedCopy, unlocker: Unlocker) => Promise<T | undefined>,
): Promise<T> {
  for (const copy of copies) {
    if (!unlocker || copy.kind !== unlocker.kind || copy.vault !== vault) continue;
    try {
      const made = await use(copy, unlocker);
      if (made !== undefined) return made;
    } catch (error) {
      if (!unfit(error)) throw error;
    }
  }
  throw new VaultError("wrong_unlock");
}
