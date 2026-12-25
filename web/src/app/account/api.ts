import type { Account as AccountBody } from "../../protocol/Account";
import type { InviteFor } from "../../protocol/InviteFor";
import type { JoinInfo } from "../../protocol/JoinInfo";
import type { Notice } from "../../protocol/Notice";
import type { ResetInfo } from "../../protocol/ResetInfo";
import type { EmailToConfirm } from "../../protocol/EmailToConfirm";
import type { ChangeVault } from "../../protocol/ChangeVault";
import type { StartFresh } from "../../protocol/StartFresh";
import type { ChangePassword } from "../../protocol/ChangePassword";
import type { ChangeRecovery } from "../../protocol/ChangeRecovery";
import type { AuthenticatorStart } from "../../protocol/AuthenticatorStart";
import type { AuthenticatorTurnedOn } from "../../protocol/AuthenticatorTurnedOn";
import type { ErrorBody } from "../../protocol/ErrorBody";
import type { ErrorCode } from "../../protocol/ErrorCode";
import type { NewPassword } from "../../protocol/NewPassword";
import type { PasskeyAdded } from "../../protocol/PasskeyAdded";
import type { PasskeyInfo } from "../../protocol/PasskeyInfo";
import type { PasskeyStart } from "../../protocol/PasskeyStart";
import type { PasswordHint } from "../../protocol/PasswordHint";
import type { SessionInfo } from "../../protocol/SessionInfo";
import type { SessionKey } from "../../protocol/SessionKey";
import type { SignInAnswer } from "../../protocol/SignInAnswer";
import type { PrepareVault } from "../../protocol/PrepareVault";
import type { ShowVaultKey } from "../../protocol/ShowVaultKey";
import type { SignUp } from "../../protocol/SignUp";
import type { UnlockKeys } from "../../protocol/UnlockKeys";
import type { WrappedKey } from "../../protocol/WrappedKey";
import { AGREED } from "../../ui/Terms.svelte";
import type { OpenVault, PasswordKeys, WrappedCopy } from "../vault";

/** The only file that knows how the server words sign-in and its answers. */

/** `offline` means that no answer came. */
export type FailureCode = ErrorCode | "offline";

export class ApiFailure extends Error {
  readonly code: FailureCode;
  /** Seconds to wait, if the server asked for that. */
  readonly wait: number | undefined;

  constructor(code: FailureCode, wait?: number) {
    super(code);
    this.name = "ApiFailure";
    this.code = code;
    this.wait = wait;
  }
}

/**
 * Whether the server may have done what was asked although it seems to have
 * failed. The answer can get lost, and a proxy can give one of its own.
 */
export const mayHaveWorked = (error: unknown): boolean =>
  error instanceof ApiFailure && (error.code === "offline" || error.code === "internal");

export interface Account {
  user: string;
  email: string;
  /** Its owner has opened a link that was sent there. */
  emailConfirmed: boolean;
  /** They allow resets by email. */
  emailReset: boolean;
  /** Without this no reset reaches anybody. */
  sendsEmail: boolean;
  /** What happened to the account and was not read yet, oldest first. */
  notices: Notice[];
  /** They said yes to the terms as they are now. */
  agreed: boolean;
  /** The vault that new records use. */
  vault: string;
  /** Without one, a passkey is the way in. */
  password: boolean;
  /** Signing in with the password takes a code too. */
  authenticator: boolean;
  /** This session's half of the vault, if there is one. */
  sessionKey: SessionKey | null;
}

export interface SignedIn {
  account: Account;
  copies: WrappedCopy[];
}

const CODES: Record<ErrorCode, true> = {
  bad_request: true,
  unauthorized: true,
  forbidden: true,
  confirm_needed: true,
  vault_unproven: true,
  terms_needed: true,
  not_found: true,
  conflict: true,
  too_large: true,
  storage_full: true,
  rate_limited: true,
  allowance_spent: true,
  story_closed: true,
  internal: true,
};

/** An answer that breaks off counts as none: the server has done the work. */
async function read<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiFailure("offline");
  }
}

async function call(method: string, path: string, body?: unknown): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api/auth/${path}`, {
      method,
      ...(body !== undefined && {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new ApiFailure("offline");
  }
  if (response.ok) return response;
  // A proxy in between may answer with a page or an error of its own.
  const said = (await response.json().catch(() => null)) as Partial<ErrorBody> | null;
  const code = said?.code && Object.hasOwn(CODES, said.code) ? said.code : "internal";
  throw new ApiFailure(code, Number(response.headers.get("retry-after")) || undefined);
}

const account = (body: AccountBody): Account => ({
  user: body.user,
  email: body.email,
  emailConfirmed: body.email_confirmed,
  emailReset: body.email_reset,
  sendsEmail: body.sends_email,
  notices: body.notices,
  agreed: body.agreed,
  vault: body.vault,
  password: body.password,
  authenticator: body.authenticator,
  sessionKey: body.session_key,
});

const copies = (keys: readonly WrappedKey[]): WrappedCopy[] =>
  keys.map(({ id, kind, vault, blob }) => ({ method: id, kind, vault, blob }));

async function signedIn(response: Response): Promise<SignedIn> {
  const answer = await signInAnswer(response);
  // Only a password can be asked for a code.
  if ("ticket" in answer) throw new ApiFailure("internal");
  return answer;
}

async function signInAnswer(response: Response): Promise<SignedIn | { ticket: string }> {
  const body = await read<SignInAnswer>(response);
  if (body.status === "code_needed") return { ticket: body.ticket };
  return { account: account(body.account), copies: copies(body.keys) };
}

const passwordBody = ({ kdf, salt, signIn }: PasswordKeys): NewPassword => ({
  kdf,
  salt,
  proof: signIn,
});

const copyBody = ({ method, vault, kind, blob }: WrappedCopy): WrappedKey => ({
  id: method,
  vault,
  kind,
  blob,
});

/** The only address that the invite works for, or null if it was made by an admin. */
export const checkInvite = async (invite: string): Promise<string | null> =>
  (await read<InviteFor>(await call("POST", "invite", { invite }))).email;

/** Whether anyone can make an account here. */
export const joinInfo = async () => read<JoinInfo>(await call("GET", "join"));

/** Sends a link, or says in a message that there is an account already. `not_found`:
 * nobody can sign up now without an invite. */
export const askToJoin = (email: string) => call("POST", "join/ask", { email });

export async function signUp(details: {
  invite: string;
  email: string;
  /** One of these at least. The passkey has answered once already. */
  password?: PasswordKeys;
  passkey?: PasskeyProof;
  copies: readonly WrappedCopy[];
  vaultProof: string;
  trusted: boolean;
}): Promise<SignedIn> {
  const body: SignUp = {
    invite: details.invite,
    email: details.email,
    agreement: AGREED,
    password: details.password ? passwordBody(details.password) : null,
    passkey: details.passkey ?? null,
    keys: details.copies.map(copyBody),
    vault_proof: details.vaultProof,
    trust_device: details.trusted,
  };
  return signedIn(await call("POST", "sign-up", body));
}

export async function passwordHint(email: string): Promise<PasswordHint> {
  return read(await call("POST", "password/hint", { email }));
}

/** A ticket means that the password was right and a code is needed too. */
export async function signIn(
  email: string,
  { signIn: proof }: PasswordKeys,
  trusted: boolean,
): Promise<SignedIn | { ticket: string }> {
  const body = { email, proof, trust_device: trusted };
  return signInAnswer(await call("POST", "password/sign-in", body));
}

export async function signInWithCode(ticket: string, code: string): Promise<SignedIn> {
  return signedIn(await call("POST", "second-factor", { ticket, code }));
}

/**
 * Proves who is asking, and gives the copies that can unlock. An account that
 * uses an authenticator needs the code as well.
 */
export async function confirmPassword(
  { signIn: proof }: PasswordKeys,
  code?: string,
): Promise<WrappedCopy[]> {
  return unlockKeys(await call("POST", "confirm/password", { proof, code: code || null }));
}

const unlockKeys = async (response: Response) =>
  copies((await read<UnlockKeys>(response)).keys);

const started = async (response: Response) => read<PasskeyStart>(response);

/** What the browser's passkey said, without the secret that unlocks. */
export interface PasskeyProof {
  ticket: string;
  credential: Record<string, unknown>;
}

export const startPasskeySignIn = async () => started(await call("POST", "passkey/sign-in/start"));
export const startPasskeyConfirm = async () => started(await call("POST", "confirm/passkey/start"));

/** Gives the passkey's own copy, if it has one, and the recovery code's. */
export async function signInWithPasskey(proof: PasskeyProof, trusted: boolean): Promise<SignedIn> {
  return signedIn(await call("POST", "passkey/sign-in", { ...proof, trust_device: trusted }));
}

export async function confirmPasskey(proof: PasskeyProof): Promise<WrappedCopy[]> {
  return unlockKeys(await call("POST", "confirm/passkey", proof));
}

/** For someone who has no account yet. */
export const startJoinPasskey = async (invite: string, email: string) =>
  started(await call("POST", "passkey/join/start", { invite, email }));

/** Asks for the new passkey again. That answer goes into `signUp`. */
export const madeJoinPasskey = async (proof: PasskeyProof) =>
  started(await call("POST", "passkey/join/made", proof));

export async function passkeys(): Promise<PasskeyInfo[]> {
  return read(await call("GET", "passkeys"));
}

/** The account of this session, or undefined if nobody is signed in here. */
export async function currentAccount(): Promise<Account | undefined> {
  try {
    return account(await read(await call("GET", "session")));
  } catch (error) {
    if (error instanceof ApiFailure && error.code === "unauthorized") return undefined;
    throw error;
  }
}

/** Everywhere the person is signed in, the last used first. */
export async function sessions(): Promise<SessionInfo[]> {
  return read(await call("GET", "sessions"));
}

/** Whether the person keeps this device signed in for longer. */
export async function sessionTrusted(): Promise<boolean> {
  return (await sessions()).some(({ current, trusted }) => current && trusted);
}

export const saveSessionKey = (key: SessionKey) => call("PUT", "session/key", { key });

export const endSession = (id: string) => call("POST", "sessions/end", { id });
export const endOtherSessions = () => call("POST", "sessions/end-others");

export const signOut = () => call("POST", "sign-out");

/** For good. Refused as a `conflict` for 30 days after an emailed reset. */
export const deleteAccount = () => call("POST", "account/delete", {});

/** Of age, and yes to the terms. Only once the stories are open. */
export const agree = () => call("POST", "terms", AGREED);

export const readNotices = (upTo: number) => call("POST", "notices/read", { up_to: upTo });

/** The last 90 days, newest first. Nobody can clear them. */
export const allNotices = async () => read<Notice[]>(await call("GET", "notices"));

/** The address that a link is for. Works only in the session that asked for it. */
export const linkedEmail = async (token: string) =>
  (await read<EmailToConfirm>(await call("POST", "email/check", { token }))).email;

/** Only after the person has seen the address and said yes. */
export const confirmEmail = (token: string) => call("POST", "email/confirm", { token });

/** Tells nobody whether the address has an account. `not_found`: no email from here. */
export const requestReset = (email: string) => call("POST", "reset/request", { email });

/** Whose password the link changes, and whether that takes a code from the authenticator
 * app too. */
export const resetInfo = async (token: string): Promise<ResetInfo> =>
  read(await call("POST", "reset/check", { token }));

/** Signs in with the new password, which opens nothing yet. */
export async function finishReset(details: {
  token: string;
  password: PasswordKeys;
  code: string;
  trusted: boolean;
}): Promise<SignedIn> {
  return signedIn(
    await call("POST", "reset/finish", {
      token: details.token,
      password: passwordBody(details.password),
      code: details.code || null,
      trust_device: details.trusted,
    }),
  );
}

/** The rest of this file needs a proof of who is asking just before. */
export const startNewPasskey = async () => started(await call("POST", "passkeys/add/start"));

export async function addPasskey(proof: PasskeyProof): Promise<string> {
  return (await read<PasskeyAdded>(await call("POST", "passkeys/add/finish", proof))).id;
}

/** Only once the passkey has opened this copy in a test. */
export const savePasskeyCopy = (passkey: string, copy: WrappedCopy) =>
  call("POST", "passkeys/key", { passkey, key: copyBody(copy) });

/** Ends all other sessions too. */
export const removePasskey = (id: string) => call("POST", "passkeys/remove", { id });

export async function startAuthenticator(): Promise<AuthenticatorStart> {
  return read(await call("POST", "authenticator/start"));
}

/** Turns codes on and gives the backup codes. */
export async function finishAuthenticator(ticket: string, code: string): Promise<string[]> {
  const response = await call("POST", "authenticator/finish", { ticket, code });
  return (await read<AuthenticatorTurnedOn>(response)).backup_codes;
}

/** Ends all other sessions too, and turns codes off. */
export const removePassword = () => call("POST", "password/remove");

export const stopAuthenticator = () => call("POST", "authenticator/stop");

/** Ends all other sessions too. */
export async function changePassword(password: PasswordKeys, copy: WrappedCopy): Promise<void> {
  const body: ChangePassword = { password: passwordBody(password), key: copyBody(copy) };
  await call("POST", "password/change", body);
}

/** Sends a link to an address, the one in use or a new one. */
export const sendEmailLink = (email: string) => call("POST", "email/start", { email });

export const allowReset = (allowed: boolean) => call("POST", "reset/allow", { allowed });

/** The account uses a new vault from then on. Ends all other sessions too. */
export async function startFresh(
  copies: readonly WrappedCopy[],
  vaultProof: string,
  { password, passkey }: { password?: PasswordKeys | undefined; passkey?: string | undefined },
): Promise<void> {
  const body: StartFresh = {
    password: password ? passwordBody(password) : null,
    passkey: passkey ?? null,
    keys: copies.map(copyBody),
    vault_proof: vaultProof,
  };
  await call("POST", "start-fresh", body);
}

/**
 * Shows that this session holds the keys of these vaults. Only then may it replace
 * or delete what they lock, until it ends.
 */
export async function showKeys(vaults: Iterable<Pick<OpenVault, "id" | "proof">>): Promise<void> {
  for (const { id: vault, proof } of vaults) {
    if (!proof) continue;
    const body: ShowVaultKey = { vault, proof };
    try {
      await call("POST", "vault/show", body);
    } catch (error) {
      // Made before there were proofs. What needs one says so itself.
      if (!(error instanceof ApiFailure) || error.code !== "vault_unproven") throw error;
    }
  }
}

/** Lets records for a new vault be written before the account changes to it. */
export async function prepareVault(vault: string, proof: string): Promise<void> {
  const body: PrepareVault = { vault, proof };
  await call("POST", "vault/prepare", body);
}

/** Every copy is for a vault that this session has prepared. Passkeys that are not in the list are removed. */
export async function changeVault(
  from: string,
  seq: number,
  copies: readonly WrappedCopy[],
  passkeys: readonly { credential: string; copy: WrappedCopy }[],
  password?: PasswordKeys,
): Promise<void> {
  const body: ChangeVault = {
    from,
    seq,
    password: password ? passwordBody(password) : null,
    keys: copies.map(copyBody),
    passkeys: passkeys.map(({ credential, copy }) => ({ credential, key: copyBody(copy) })),
  };
  await call("POST", "vault/change", body);
}

export async function changeRecovery(copy: WrappedCopy): Promise<void> {
  const body: ChangeRecovery = { key: copyBody(copy) };
  await call("POST", "recovery/change", body);
}
