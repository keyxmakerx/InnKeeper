import {
  createVault,
  dropUnlocker,
  enterPassword,
  keepOnDevice,
  lockCount,
  lockVault,
  newPassword,
  newRecoveryCode,
  onLock,
  type OpenVault,
  openVault,
  type PasswordKeys,
  recoveryUnlocker,
  reopenOnDevice,
  TRUSTED_IDLE,
  type Unlocker,
  VaultError,
  type WrappedCopy,
} from "../vault";
import * as api from "./api";
import { type Account, ApiFailure } from "./api";
import { knownVault, rememberVault } from "./known";
import { makePasskey, type UsedPasskey, usePasskey } from "./passkeys";

/** They asked to sign out, but the server did not answer. */
type StillHere = { signOutFailed?: boolean };

/** Where someone stands between the front door and their own rooms. */
export type Place =
  | { at: "starting" }
  /** The server could not be reached. */
  | { at: "failed" }
  | { at: "out" }
  /** Signed in, but the vault is closed. */
  /** `copies` came with a passkey that could not open any of them. */
  | ({ at: "locked"; account: Account; copies?: WrappedCopy[] } & StillHere)
  /** Only the recovery code is left to open the vault. */
  | ({ at: "recovery"; account: Account; copies: WrappedCopy[] } & StillHere)
  /** The server names another vault than the one this browser knew. */
  | ({ at: "changed"; account: Account } & StillHere)
  | { at: "open"; account: Account; vault: OpenVault };

let place = $state.raw<Place>({ at: "starting" });

/** For the screens: `here.place` follows every change. */
export const here = {
  get place(): Place {
    return place;
  },
};

/** Set while a function below is at work, which then decides where things end. */
let busy = false;

async function alone<T>(work: () => Promise<T>): Promise<T> {
  busy = true;
  try {
    return await work();
  } finally {
    busy = false;
  }
}

/** Finds out who is signed in, and opens the vault if this browser still can. */
export async function start(): Promise<void> {
  try {
    place = await look();
  } catch {
    place = { at: "failed" };
  }
}

async function look(): Promise<Place> {
  const account = await api.currentAccount();
  if (!account) return { at: "out" };
  if (changed(account)) return { at: "changed", account };
  const { sessionKey } = account;
  if (sessionKey?.vault === account.vault) {
    // Storage may be blocked. Then nothing was kept, and the password is needed.
    const vault = await reopenOnDevice(sessionKey.blob).catch(() => undefined);
    if (vault?.id === account.vault) return inside(account, vault);
  }
  return { at: "locked", account };
}

/** A lock may have come since the vault opened. */
function inside(account: Account, vault: OpenVault): Place {
  return vault.locked ? { at: "locked", account } : { at: "open", account, vault };
}

function changed({ user, vault }: Account): boolean {
  const known = knownVault(user);
  return known !== undefined && known !== vault;
}

/** The person says that they started fresh, so the other vault is right. */
export async function acceptVault(): Promise<void> {
  if (place.at !== "changed") return;
  rememberVault(place.account.user, place.account.vault);
  await start();
}

/** What signing up needs, made in the browser before the server hears of it. */
export interface NewKeys {
  code: string;
  recovery: Unlocker;
  /** One of these at least. Without a password, the passkey has an unlocker. */
  password?: PasswordKeys;
  passkey?: UsedPasskey;
}

/** Makes a passkey for someone who is joining. Returns how to try it. */
export async function firstPasskey(
  invite: string,
  email: string,
): Promise<() => Promise<UsedPasskey>> {
  const made = await makePasskey(await api.startJoinPasskey(invite, email));
  if (made.unlocker) dropUnlocker(made.unlocker);
  const question = await api.madeJoinPasskey(made.proof);
  // Many passkeys give their unlock secret only when they are used.
  return () => usePasskey(question, made.id);
}

/** `before` keeps the recovery code that the person may have saved already. */
export async function prepare(
  email: string,
  { password, passkey }: { password?: string | undefined; passkey?: UsedPasskey | undefined },
  before?: NewKeys,
): Promise<NewKeys> {
  if (before?.password) dropUnlocker(before.password.unlocker);
  const [keys, { code, unlocker }] = await Promise.all([
    password === undefined ? undefined : newPassword(password, [email]),
    before ? { code: before.code, unlocker: before.recovery } : newRecoveryCode(),
  ]);
  return { code, recovery: unlocker, ...(keys && { password: keys }), ...(passkey && { passkey }) };
}

export function join(
  invite: string,
  email: string,
  { password, passkey, recovery }: NewKeys,
  trusted: boolean,
): Promise<void> {
  return alone(async () => {
    const first = password?.unlocker ?? passkey?.unlocker;
    if (!first) throw new Error("Nothing here can unlock");
    const all = [password?.unlocker, passkey?.unlocker, recovery].filter((one) => one !== undefined);
    const { copies } = await createVault(all);
    await lockOthers();
    const { account } = await api.signUp({
      invite,
      email,
      ...(password && { password }),
      ...(passkey && { passkey: passkey.proof }),
      copies,
      trusted,
    });
    place = await enter(account, copies, first, trusted);
    all.forEach(dropUnlocker);
  });
}

/** The password was right, and now the account wants a code. */
export interface CodeStep {
  finish(code: string): Promise<void>;
  /** Call this if they do something else. */
  drop(): void;
}

export function signIn(
  email: string,
  password: string,
  trusted: boolean,
): Promise<CodeStep | undefined> {
  return alone(async () => {
    const keys = await enterPassword(password, await api.passwordHint(email));
    await lockOthers();
    const answer = await api.signIn(email, keys, trusted);
    if ("ticket" in answer) {
      return {
        finish: (code) => finishSignIn(answer.ticket, code, keys.unlocker, trusted),
        drop: () => dropUnlocker(keys.unlocker),
      };
    }
    place = await enter(answer.account, answer.copies, keys.unlocker, trusted);
    return undefined;
  });
}

const finishSignIn = (ticket: string, code: string, unlocker: Unlocker, trusted: boolean) =>
  alone(async () => {
    await lockOthers();
    const { account, copies } = await api.signInWithCode(ticket, code);
    place = await enter(account, copies, unlocker, trusted);
  });

export function signInWithPasskey(trusted: boolean): Promise<void> {
  return alone(async () => {
    const { proof, unlocker } = await usePasskey(await api.startPasskeySignIn());
    try {
      await lockOthers();
      const { account, copies } = await api.signInWithPasskey(proof, trusted);
      const next = unlocker && (await enter(account, copies, unlocker, trusted));
      const unopened = !next || next.at === "recovery";
      // The password comes first then. The recovery code is the other way.
      const at = account.password ? "locked" : "recovery";
      place = unopened ? { at, account, copies } : next;
    } finally {
      if (unlocker) dropUnlocker(unlocker);
    }
  });
}

/**
 * All tabs share one session, and signing in replaces it. A tab with somebody
 * else's stories would stay open and send its requests as the new person.
 */
const lockOthers = lock;

/**
 * Returns a check to call after waiting. It throws `locked` if the vault was
 * locked or the person signed out since, because then it must not open.
 */
function unlessLocked(): () => void {
  const before = lockCount();
  return () => {
    if (lockCount() !== before) throw new VaultError("locked");
  };
}

/** Like `alone`, for someone whose session may have ended by now. */
const whileSignedIn = (work: () => Promise<void>) => alone(() => orSignedOut(work));

/** Closes everything if the server says that the session is over. */
export async function orSignedOut<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (error) {
    if (!isSignedOut(error)) throw error;
    await sessionEnded();
    return undefined;
  }
}

const isSignedOut = (error: unknown) =>
  error instanceof ApiFailure && error.code === "unauthorized";

export function unlock(account: Account, password: string, code?: string): Promise<void> {
  return whileSignedIn(async () => {
    const check = unlessLocked();
    const keys = await enterPassword(password, await api.passwordHint(account.email));
    const [copies, trusted] = await Promise.all([
      api.confirmPassword(keys, code),
      api.sessionTrusted(),
    ]);
    check();
    const next = await enter(account, copies, keys.unlocker, trusted);
    check();
    place = next;
  });
}

export function unlockWithPasskey(account: Account): Promise<void> {
  return whileSignedIn(async () => {
    const check = unlessLocked();
    const { proof, unlocker } = await usePasskey(await api.startPasskeyConfirm());
    try {
      const [copies, trusted] = await Promise.all([
        api.confirmPasskey(proof),
        api.sessionTrusted(),
      ]);
      check();
      const vault = unlocker && (await open(account, copies, unlocker, trusted));
      check();
      if (vault) place = inside(account, vault);
      else if (account.password) throw new VaultError("wrong_unlock");
      else place = { at: "recovery", account, copies };
    } finally {
      if (unlocker) dropUnlocker(unlocker);
    }
  });
}

/** From the locked page, when a passkey signed in but opened nothing. */
export function chooseRecovery(): void {
  if (place.at === "locked" && place.copies) place = { ...place, at: "recovery", copies: place.copies };
}

/** Asks the server again, after a change to how the person signs in. */
export async function accountChanged(): Promise<void> {
  const account = await api.currentAccount();
  if (!account || place.at !== "open") return;
  const same = account.user === place.account.user && account.vault === place.account.vault;
  if (same) place = { ...place, account };
}

export function unlockWithCode(code: string): Promise<void> {
  return whileSignedIn(async () => {
    if (place.at !== "recovery") return;
    const { account, copies } = place;
    const check = unlessLocked();
    const unlocker = await recoveryUnlocker(code);
    const trusted = await api.sessionTrusted();
    check();
    const vault = await open(account, copies, unlocker, trusted);
    check();
    if (!vault) throw new VaultError("wrong_unlock");
    place = inside(account, vault);
  });
}

/** Someone just proved who they are. Opens their vault, or says what is missing. */
async function enter(
  account: Account,
  copies: WrappedCopy[],
  unlocker: Unlocker,
  trusted: boolean,
): Promise<Place> {
  if (changed(account)) {
    dropUnlocker(unlocker);
    return { at: "changed", account };
  }
  const vault = await open(account, copies, unlocker, trusted);
  return vault ? inside(account, vault) : { at: "recovery", account, copies };
}

/** Undefined if none of the copies opens with this. */
async function open(
  account: Account,
  copies: readonly WrappedCopy[],
  unlocker: Unlocker,
  trusted: boolean,
): Promise<OpenVault | undefined> {
  try {
    for (const copy of copies) {
      if (copy.kind !== unlocker.kind || copy.vault !== account.vault) continue;
      const vault = await tryCopy(copy, unlocker);
      if (vault?.id !== account.vault) continue;
      rememberVault(account.user, vault.id);
      await stayOpen(copy, unlocker, trusted);
      return vault;
    }
    return undefined;
  } finally {
    dropUnlocker(unlocker);
  }
}

async function tryCopy(copy: WrappedCopy, unlocker: Unlocker): Promise<OpenVault | undefined> {
  try {
    return await openVault(copy, unlocker);
  } catch (error) {
    const unfit = error instanceof VaultError && ["wrong_unlock", "damaged"].includes(error.code);
    if (unfit) return undefined;
    throw error;
  }
}

/** Lets a reload find the vault open. Without it, a reload asks for the password. */
async function stayOpen(copy: WrappedCopy, unlocker: Unlocker, trusted: boolean): Promise<void> {
  try {
    const blob = await keepOnDevice(copy, unlocker, trusted ? TRUSTED_IDLE : undefined);
    await api.saveSessionKey({ vault: copy.vault, blob });
  } catch (error) {
    if (error instanceof VaultError && error.code === "locked") throw error;
  }
}

/** Closes the vault in every tab. The person stays signed in. */
export async function lock(): Promise<void> {
  // Without storage, nothing was kept there. The tabs lock all the same.
  await lockVault().catch(() => {});
}

export function signOut(): Promise<void> {
  return alone(async () => {
    try {
      await api.signOut();
    } catch (error) {
      if (!isSignedOut(error)) {
        await lock();
        if (place.at === "locked" || place.at === "recovery" || place.at === "changed") {
          place = { ...place, signOutFailed: true };
        }
        return;
      }
    }
    await sessionEnded();
  });
}

/** Call this when any request comes back `unauthorized`. */
export async function sessionEnded(): Promise<void> {
  await lock();
  place = { at: "out" };
}

onLock((vaults) => {
  if (place.at !== "open" || (vaults && !vaults.includes(place.vault.id))) return;
  // At once, because text already on the screen is outside the vault.
  place = { at: "locked", account: place.account };
  // Another tab may have signed out.
  if (!busy) void lookAgain();
});

/** For a locked tab: another one may have unlocked or signed out since. */
export async function lookAgain(): Promise<void> {
  if (busy || place.at !== "locked") return;
  const next = await look().catch(() => undefined);
  if (!next || busy || place.at !== "locked") return;
  // Still the same, and what came with the passkey is worth keeping.
  if (next.at === "locked" && place.copies && next.account.user === place.account.user) return;
  place = next;
}
