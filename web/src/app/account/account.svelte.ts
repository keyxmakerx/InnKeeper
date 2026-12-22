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

/** They asked to sign out, but the server did not answer. */
type StillHere = { signOutFailed?: boolean };

/** Where someone stands between the front door and their own rooms. */
export type Place =
  | { at: "starting" }
  /** The server could not be reached. */
  | { at: "failed" }
  | { at: "out" }
  /** Signed in, but the vault is closed. */
  | ({ at: "locked"; account: Account } & StillHere)
  /** The password is right but no copy of the vault opens with it. */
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
  password: PasswordKeys;
}

/** `before` keeps the recovery code that the person may have saved already. */
export async function prepare(
  email: string,
  password: string,
  before?: NewKeys,
): Promise<NewKeys> {
  if (before) dropUnlocker(before.password.unlocker);
  const [keys, { code, unlocker }] = await Promise.all([
    newPassword(password, [email]),
    before ? { code: before.code, unlocker: before.recovery } : newRecoveryCode(),
  ]);
  return { code, recovery: unlocker, password: keys };
}

export function join(
  invite: string,
  email: string,
  { password, recovery }: NewKeys,
  trusted: boolean,
): Promise<void> {
  return alone(async () => {
    const { copies } = await createVault([password.unlocker, recovery]);
    await lockOthers();
    const { account } = await api.signUp({ invite, email, password, copies, trusted });
    place = await enter(account, copies, password.unlocker, trusted);
    dropUnlocker(recovery);
  });
}

export function signIn(email: string, password: string, trusted: boolean): Promise<void> {
  return alone(async () => {
    const keys = await enterPassword(password, await api.passwordHint(email));
    await lockOthers();
    const { account, copies } = await api.signIn(email, keys, trusted);
    place = await enter(account, copies, keys.unlocker, trusted);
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
function whileSignedIn(work: () => Promise<void>): Promise<void> {
  return alone(async () => {
    try {
      await work();
    } catch (error) {
      if (!isSignedOut(error)) throw error;
      await sessionEnded();
    }
  });
}

const isSignedOut = (error: unknown) =>
  error instanceof ApiFailure && error.code === "unauthorized";

export function unlock(account: Account, password: string): Promise<void> {
  return whileSignedIn(async () => {
    const check = unlessLocked();
    const keys = await enterPassword(password, await api.passwordHint(account.email));
    const [copies, trusted] = await Promise.all([
      api.confirmPassword(keys),
      api.sessionTrusted(),
    ]);
    check();
    const next = await enter(account, copies, keys.unlocker, trusted);
    check();
    place = next;
  });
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
  if (next && !busy && place.at === "locked") place = next;
}
