import {
  acceptEntered,
  createVault,
  dropUnlocker,
  enterPassword,
  keepOnDevice,
  lockCount,
  lockVault,
  newPassword,
  newRecoveryCode,
  oldPasswordUnlocker,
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
import { type Data, NotReady } from "../data";
import * as api from "./api";
import { type Account, ApiFailure } from "./api";
import { forgetVault, knowsOther, rememberVault } from "./known";
import { makePasskey, type UsedPasskey, usePasskey } from "./passkeys";
import { wrapFor } from "./security/proof.svelte";

/**
 * `signOutFailed`: they asked to sign out, but the server did not answer.
 * `brokenOff`: they signed in, and then it stopped answering before the vault opened.
 */
type StillHere = { signOutFailed?: boolean; brokenOff?: boolean };

/** Where someone stands between the front door and their own rooms. */
export type Place =
  | { at: "starting" }
  /** The server could not be reached. */
  | { at: "failed" }
  /**
   * `deleted`: with their account, a moment ago. `follows`: nobody signed out in
   * this tab, so it opens the next page when somebody signs in in another one.
   */
  | { at: "out"; deleted?: true; follows?: true }
  /** Signed in, but the vault is closed. */
  /** `copies` came with a passkey that could not open any of them. */
  | ({ at: "locked"; account: Account; copies?: WrappedCopy[] } & StillHere)
  /**
   * What signed them in opens nothing, such as a password from an emailed reset.
   * `password` is that password, which gets a copy once something else opens.
   */
  | ({
      at: "recovery";
      account: Account;
      copies: WrappedCopy[];
      password?: PasswordKeys;
    } & StillHere)
  /** The server names another vault than the one this browser knew. */
  | ({ at: "changed"; account: Account } & StillHere)
  /** `passwordOpensNothing`: it could not get its copy after a reset. */
  | { at: "open"; account: Account; vault: OpenVault; passwordOpensNothing?: boolean };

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

/** Tells the other tabs that this browser has a new session. */
const signedIn = new BroadcastChannel("innkeeper-signed-in");
/** Rises with every new session that another tab has started. */
let sessions = 0;
signedIn.onmessage = () => {
  sessions += 1;
  void lookAgain(false);
};

/** What a request for signing in answers. The browser has its new cookie by then. */
async function announced<T>(request: Promise<T>): Promise<T> {
  const answer = await request;
  signedIn.postMessage(null);
  return answer;
}

/** `open`: whether the vault may open, if this device can open it by itself. */
async function look(open = true): Promise<Place> {
  const account = await api.currentAccount();
  if (!account) return { at: "out" };
  if (await changed(account)) return { at: "changed", account };
  const { sessionKey } = account;
  if (open && sessionKey?.vault === account.vault) {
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

/** `email`: what they typed, if they did. */
const changed = (account: Account, email = account.email): Promise<boolean> =>
  knowsOther({ user: account.user, email }, account.vault);

/** The person says that they started fresh, so the other vault is right. */
export async function acceptVault(): Promise<void> {
  if (place.at !== "changed") return;
  await rememberVault(place.account, place.account.vault);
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
    const { vault, copies, proof } = await createVault(all);
    await lockOthers();
    const { account } = await announced(
      api.signUp({
        invite,
        email,
        ...(password && { password }),
        ...(passkey && { passkey: passkey.proof }),
        copies,
        vaultProof: proof,
        trusted,
      }),
    );
    // The one made here, whatever the server says.
    await rememberVault({ user: account.user, email }, vault.id);
    place = await enterMade(account, copies, first, trusted);
    all.forEach(dropUnlocker);
    // Many servers can't send email, and it can be done later in the settings.
    void api.sendEmailLink(email).catch(() => {});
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
    const answer = await announced(api.signIn(email, keys, trusted));
    if ("ticket" in answer) {
      return {
        finish: (code) =>
          alone(async () => {
            await lockOthers();
            const { account, copies } = await announced(api.signInWithCode(answer.ticket, code));
            place = await orLocked(account, enterBy(account, copies, { keys, password, email }, trusted));
          }),
        drop: () => dropUnlocker(keys.unlocker),
      };
    }
    const { account, copies } = answer;
    place = await orLocked(account, enterBy(account, copies, { keys, password, email }, trusted));
    return undefined;
  });
}

/** With the token from an emailed link. Nothing opens yet with the new password. */
export function resetPassword(
  token: string,
  password: string,
  code: string,
  trusted: boolean,
): Promise<void> {
  return alone(async () => {
    const keys = await newPassword(password);
    await lockOthers();
    const { account, copies } = await announced(
      api.finishReset({ token, password: keys, code, trusted }),
    );
    const typed = { keys, password, email: account.email };
    place = await orLocked(account, enterBy(account, copies, typed, trusted));
  });
}

export function signInWithPasskey(trusted: boolean): Promise<void> {
  return alone(async () => {
    const { proof, unlocker } = await usePasskey(await api.startPasskeySignIn());
    try {
      await lockOthers();
      const { account, copies } = await announced(api.signInWithPasskey(proof, trusted));
      if (await changed(account)) return void (place = { at: "changed", account });
      const next = unlocker && (await orLocked(account, enter(account, copies, unlocker, trusted)));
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
    const typed = { keys, password, email: account.email };
    const next = await enterBy(account, copies, typed, trusted);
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
      const next = unlocker && (await openWith(account, copies, unlocker, trusted));
      check();
      if (next) place = next;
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
  if (!account || !("account" in place)) return;
  const same = account.user === place.account.user && account.vault === place.account.vault;
  if (same) place = { ...place, account };
}

/** After a change of password, which always brings its copy along. */
export function passwordOpens(): void {
  if (place.at === "open") place = { at: "open", account: place.account, vault: place.vault };
}

export function unlockWithCode(code: string): Promise<void> {
  return whileSignedIn(async () => {
    await unlockWithOne([await recoveryUnlocker(code)]);
  });
}

/** After a reset, with the password from before it. */
export function unlockWithOldPassword(password: string): Promise<void> {
  return whileSignedIn(async () => {
    if (place.at !== "recovery") return;
    const old = oldPasswordCopies(place);
    await unlockWithOne(await Promise.all(old.map(({ blob }) => oldPasswordUnlocker(password, blob))));
  });
}

/** Copies that an earlier password may open. */
export const oldPasswordCopies = ({ account, copies }: { account: Account; copies: WrappedCopy[] }) =>
  copies.filter(({ kind, vault }) => kind === "password" && vault === account.vault);

/** From the page that asks for another way. */
async function unlockWithOne(unlockers: readonly Unlocker[]): Promise<void> {
  try {
    if (place.at !== "recovery") return;
    const { account, copies } = place;
    const check = unlessLocked();
    const trusted = await api.sessionTrusted();
    check();
    for (const unlocker of unlockers) {
      const next = await openWith(account, copies, unlocker, trusted);
      check();
      if (next) {
        place = next;
        return;
      }
    }
    throw new VaultError("wrong_unlock");
  } finally {
    unlockers.forEach(dropUnlocker);
  }
}

/** Opens the vault, and lets the password that signed them in open it from now on. */
async function openWith(
  account: Account,
  copies: WrappedCopy[],
  unlocker: Unlocker,
  trusted: boolean,
): Promise<Place | undefined> {
  const password = place.at === "recovery" ? place.password : undefined;
  const vault = await open(account, copies, unlocker, trusted);
  if (!vault) return undefined;
  const done = !password || (await giveCopy(account, copies, unlocker, password));
  const next = inside(account, vault);
  return next.at === "open" && !done ? { ...next, passwordOpensNothing: true } : next;
}

async function giveCopy(
  account: Account,
  copies: WrappedCopy[],
  using: Unlocker,
  password: PasswordKeys,
): Promise<boolean> {
  try {
    const copy = await wrapFor(account, { copies, unlocker: using }, password.unlocker);
    const save = () => api.changePassword(password, copy);
    try {
      await save();
    } catch (error) {
      // They took their time to find the code.
      const late = error instanceof ApiFailure && error.code === "confirm_needed";
      if (!late || account.authenticator) throw error;
      await api.confirmPassword(password);
      await save();
    }
    return true;
  } catch {
    return false;
  } finally {
    dropUnlocker(password.unlocker);
  }
}

/** Someone just proved who they are. Opens their vault, or says what is missing. */
async function enter(
  account: Account,
  copies: WrappedCopy[],
  unlocker: Unlocker,
  trusted: boolean,
  email?: string,
): Promise<Place> {
  if (await changed(account, email)) return { at: "changed", account };
  const vault = await open(account, copies, unlocker, trusted);
  return vault ? inside(account, vault) : { at: "recovery", account, copies };
}

/** For a vault made just now. The server got its proof along with it. */
async function enterMade(
  account: Account,
  copies: WrappedCopy[],
  unlocker: Unlocker,
  trusted: boolean,
): Promise<Place> {
  if (await changed(account)) return { at: "changed", account };
  const vault = await open(account, copies, unlocker, trusted, true);
  return vault ? inside(account, vault) : { at: "recovery", account, copies };
}

/** After signing in: they are, even if the server stops answering before the vault
 * is open. */
async function orLocked(account: Account, next: Promise<Place>): Promise<Place> {
  try {
    return await next;
  } catch (error) {
    if (!(error instanceof ApiFailure) || isSignedOut(error)) throw error;
    return { at: "locked", account, brokenOff: true };
  }
}

/** The same as `enter` with a password, which is kept if it opens nothing yet. */
async function enterBy(
  account: Account,
  copies: WrappedCopy[],
  typed: { keys: PasswordKeys; password: string; email: string },
  trusted: boolean,
): Promise<Place> {
  const { keys, password, email } = typed;
  let keep = false;
  try {
    const next = await enter(account, copies, keys.unlocker, trusted, email);
    if (next.at !== "recovery" || !(await acceptEntered(keys, password, [email]))) return next;
    keep = true;
    return { ...next, password: keys };
  } finally {
    if (!keep) dropUnlocker(keys.unlocker);
  }
}

/**
 * Undefined if none of the copies opens with this. A vault opens only once the server has
 * seen its key, because after a reload nothing here could show it any more. `shown`: the
 * server has.
 */
async function open(
  account: Account,
  copies: readonly WrappedCopy[],
  unlocker: Unlocker,
  trusted: boolean,
  shown = false,
): Promise<OpenVault | undefined> {
  for (const copy of copies) {
    if (copy.kind !== unlocker.kind || copy.vault !== account.vault) continue;
    const vault = await tryCopy(copy, unlocker);
    if (vault?.id !== account.vault) continue;
    await rememberVault(account, vault.id);
    if (!shown) await show(vault);
    await stayOpen(copy, unlocker, trusted);
    return vault;
  }
  return undefined;
}

async function show(vault: OpenVault): Promise<void> {
  for (const wait of [500, 2000, 0]) {
    try {
      return await api.showKeys([vault]);
    } catch (error) {
      if (wait && !isSignedOut(error)) {
        await new Promise((done) => setTimeout(done, wait));
        continue;
      }
      await lock();
      throw error;
    }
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

/** Another vault counts by now. This page finds that out, unless it is the one
 * that is changing it. */
export async function vaultMoved(): Promise<void> {
  if (!busy) await lock();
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
    place = { at: "out" };
  });
}

/** Deletes the account, right after someone has proved that it is theirs. Then
 * the store still has to be forgotten. */
export function deleteAccount(account: Account): Promise<void> {
  return alone(async () => {
    try {
      await api.deleteAccount();
    } catch (error) {
      // The answer may have been lost.
      if (!api.mayHaveWorked(error) || (await api.currentAccount())) throw error;
    }
    await forgetVault(account);
    await lock();
    place = { at: "out", deleted: true };
  });
}

/** Call this when any request comes back `unauthorized`. */
export async function sessionEnded(): Promise<void> {
  if (place.at === "recovery" && place.password) dropUnlocker(place.password.unlocker);
  await lock();
  // An answer from before somebody signed out here can still arrive after it.
  if (place.at !== "out") place = { at: "out", follows: true };
}

onLock((vaults) => {
  if (place.at !== "open" || (vaults && !vaults.includes(place.vault.id))) return;
  // At once, because text already on the screen is outside the vault.
  place = { at: "locked", account: place.account };
  // Another tab may have signed out.
  if (!busy) void lookAgain(false);
});

/** What opens the new, empty vault beside the recovery code. One of the two. */
export type FreshWay =
  | { password: PasswordKeys }
  /** `id` is the server's id for it. */
  | { passkey: { id: string; unlocker: Unlocker } };

export interface FreshStart {
  code: string;
  /** Can be called again if it failed. */
  begin: () => Promise<void>;
  drop: () => void;
}

/** Everything a fresh start needs. The server hears of it only at `begin`. */
export async function freshStart(account: Account, way: FreshWay): Promise<FreshStart> {
  const { code, unlocker: recovery } = await newRecoveryCode();
  const first = "password" in way ? way.password.unlocker : way.passkey.unlocker;
  const { vault, copies, proof } = await createVault([first, recovery]);
  dropUnlocker(recovery);
  const ways = "password" in way ? { password: way.password } : { passkey: way.passkey.id };

  let begun = false;

  const begin = () =>
    whileSignedIn(async () => {
      const trusted = await api.sessionTrusted();
      try {
        await api.startFresh(copies, proof, ways);
      } catch (error) {
        // The answer to this or an earlier try may have been lost.
        const now = await api.currentAccount().catch(() => undefined);
        if (now?.vault !== vault.id) throw error;
      }
      await rememberVault(account, vault.id);
      // Locking takes the page away that would drop what opens the new vault.
      begun = true;
      await lock();
      try {
        const fresh = await api.currentAccount();
        if (!fresh) return await sessionEnded();
        place = await enterMade(fresh, copies, first, trusted);
      } finally {
        dropUnlocker(first);
      }
    });
  return { code, begin, drop: () => (begun ? undefined : dropUnlocker(first)) };
}

/** What opens the new lock beside the recovery code. */
export interface LockWays {
  password?: PasswordKeys | undefined;
  /** By the browser's own id. The others are removed. */
  passkeys: readonly { credential: string; unlocker: Unlocker }[];
}

export interface NewLock {
  code: string;
  /** Can be called again if it failed. */
  begin: () => Promise<void>;
  drop: () => void;
}

/** What the person looked at and said is theirs. */
export interface Checked {
  email: string;
  authenticator: boolean;
  /** From `Data.servicesNow`. */
  services: string;
}

/** Somebody has changed how one gets into the account in the meantime. */
export class NotTheSame extends Error {}

/** No answer came, so either lock may count now. */
export class UnsureLock extends Error {}

/**
 * Everything a new vault key needs. `key` is the old one. The server hears of it
 * only at `begin`, so that the person has the new recovery code before. `last` runs
 * right before the change counts, for what nobody can undo.
 */
export async function newLock(
  account: Account,
  data: Data,
  key: string,
  { password, passkeys }: LockWays,
  checked: Checked,
  last: () => Promise<void> = async () => {},
): Promise<NewLock> {
  const { code, unlocker: recovery } = await newRecoveryCode();
  const main = password ? [password.unlocker, recovery] : [recovery];
  const all = [...main, ...passkeys.map(({ unlocker }) => unlocker)];
  const first = password?.unlocker ?? passkeys[0]?.unlocker;
  if (!first) throw new Error("Nothing here can unlock");
  type Made = Awaited<ReturnType<typeof createVault>>;
  /** One for each try, because an earlier one can still turn out to count. */
  const tried: Made[] = [];
  const drop = () => all.forEach(dropUnlocker);
  let begun = false;
  let unsure = false;

  /** The new lock, if one of them counts. Throws `UnsureLock` if the server does not say. */
  async function inUse(): Promise<Made | undefined> {
    const now = await api.currentAccount().catch(() => {
      throw new UnsureLock();
    });
    // Signed out, which happens to every other session at a change.
    if (!now) throw new ApiFailure("unauthorized");
    return tried.find(({ vault }) => vault.id === now.vault);
  }

  /** Something may be written elsewhere in between, so it takes more than one try.
   * The server takes each new vault once, so every try makes its own. */
  async function change(tries = 3): Promise<Made> {
    const made = await createVault(all);
    tried.push(made);
    const { vault, copies, proof } = made;
    const moved = passkeys.map(({ credential }, n) => ({ credential, copy: copies[main.length + n]! }));
    try {
      await api.prepareVault(vault.id, proof);
      const seq = await data.prepare(vault, key, checked.services);
      const now = await api.currentAccount();
      if (now?.email !== checked.email || now.authenticator !== checked.authenticator) {
        throw new NotTheSame();
      }
      await last();
      unsure = true;
      await api.changeVault(account.vault, seq, copies.slice(0, main.length), moved, password);
      return made;
    } catch (error) {
      let changed = unsure && (await inUse());
      if (changed) return changed;
      // Once this is done, a request that is still on its way comes too late.
      const undone = await data.unprepare().then(
        () => true,
        () => false,
      );
      changed = unsure && (await inUse());
      if (changed) return changed;
      if (unsure && !undone) throw new UnsureLock();
      unsure = false;
      const again = error instanceof NotReady ? error.reason === "busy" : isConflict(error);
      if (!again || tries === 1) throw error;
      return change(tries - 1);
    }
  }

  const begin = () =>
    whileSignedIn(async () => {
      const trusted = await api.sessionTrusted();
      // The answer to an earlier try may have been lost.
      const { vault, copies } = (unsure && (await inUse())) || (await change());
      await rememberVault(account, vault.id);
      // Locking takes the page away that would drop what opens the new vault.
      begun = true;
      await lock();
      try {
        const now = await api.currentAccount();
        if (!now) return await sessionEnded();
        place = await enterMade(now, copies, first, trusted);
      } finally {
        drop();
      }
    });
  return { code, begin, drop: () => (begun ? undefined : drop()) };
}

const isConflict = (error: unknown) => error instanceof ApiFailure && error.code === "conflict";

const waits = () => place.at === "locked" || (place.at === "out" && place.follows);

/**
 * For a closed tab: another one may have unlocked, signed out or signed in since.
 * `seen`: somebody has just turned to this tab. Until then it stays closed.
 */
export async function lookAgain(seen = true): Promise<void> {
  if (busy || !waits()) return;
  const before = sessions;
  const next = await look(seen).catch(() => undefined);
  // While another tab signs in, the old session is gone and the new one is not
  // here yet. Its message has this tab look once more, and that answer counts.
  if (!next || busy || !waits() || sessions !== before) return;
  // Still the same, and what came with the passkey is worth keeping.
  const copies = place.at === "locked" && place.copies && place.account.user;
  if (next.at === "locked" && copies === next.account.user) return;
  place = next.at === "out" ? { at: "out", follows: true } : next;
}
