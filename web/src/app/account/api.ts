import type { Account as AccountBody } from "../../protocol/Account";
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
import type { SignUp } from "../../protocol/SignUp";
import type { UnlockKeys } from "../../protocol/UnlockKeys";
import type { WrappedKey } from "../../protocol/WrappedKey";
import type { PasswordKeys, WrappedCopy } from "../vault";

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
  // A proxy in between may answer with a page of its own.
  const { code } = (await response.json().catch(() => ({ code: "internal" }))) as ErrorBody;
  throw new ApiFailure(code, Number(response.headers.get("retry-after")) || undefined);
}

const account = ({
  user,
  email,
  vault,
  password,
  authenticator,
  session_key,
}: AccountBody): Account => ({
  user,
  email,
  vault,
  password,
  authenticator,
  sessionKey: session_key,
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
  const body = (await response.json()) as SignInAnswer;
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

export const checkInvite = (invite: string) => call("POST", "invite", { invite });

export async function signUp(details: {
  invite: string;
  email: string;
  /** One of these at least. The passkey has answered once already. */
  password?: PasswordKeys;
  passkey?: PasskeyProof;
  copies: readonly WrappedCopy[];
  trusted: boolean;
}): Promise<SignedIn> {
  const body: SignUp = {
    invite: details.invite,
    email: details.email,
    adult: true,
    password: details.password ? passwordBody(details.password) : null,
    passkey: details.passkey ?? null,
    keys: details.copies.map(copyBody),
    trust_device: details.trusted,
  };
  return signedIn(await call("POST", "sign-up", body));
}

export async function passwordHint(email: string): Promise<PasswordHint> {
  return (await call("POST", "password/hint", { email })).json();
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
  copies(((await response.json()) as UnlockKeys).keys);

const started = async (response: Response) => (await response.json()) as PasskeyStart;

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
  return (await call("GET", "passkeys")).json();
}

/** The account of this session, or undefined if nobody is signed in here. */
export async function currentAccount(): Promise<Account | undefined> {
  try {
    return account(await (await call("GET", "session")).json());
  } catch (error) {
    if (error instanceof ApiFailure && error.code === "unauthorized") return undefined;
    throw error;
  }
}

/** Everywhere the person is signed in, the last used first. */
export async function sessions(): Promise<SessionInfo[]> {
  return (await call("GET", "sessions")).json();
}

/** Whether the person keeps this device signed in for longer. */
export async function sessionTrusted(): Promise<boolean> {
  return (await sessions()).some(({ current, trusted }) => current && trusted);
}

export const saveSessionKey = (key: SessionKey) => call("PUT", "session/key", { key });

export const endSession = (id: string) => call("POST", "sessions/end", { id });
export const endOtherSessions = () => call("POST", "sessions/end-others");

export const signOut = () => call("POST", "sign-out");

/** The rest of this file needs a proof of who is asking just before. */
export const startNewPasskey = async () => started(await call("POST", "passkeys/add/start"));

export async function addPasskey(proof: PasskeyProof): Promise<string> {
  return ((await (await call("POST", "passkeys/add/finish", proof)).json()) as PasskeyAdded).id;
}

/** Only once the passkey has opened this copy in a test. */
export const savePasskeyCopy = (passkey: string, copy: WrappedCopy) =>
  call("POST", "passkeys/key", { passkey, key: copyBody(copy) });

/** Ends all other sessions too. */
export const removePasskey = (id: string) => call("POST", "passkeys/remove", { id });

export async function startAuthenticator(): Promise<AuthenticatorStart> {
  return (await call("POST", "authenticator/start")).json();
}

/** Turns codes on and gives the backup codes. */
export async function finishAuthenticator(ticket: string, code: string): Promise<string[]> {
  const response = await call("POST", "authenticator/finish", { ticket, code });
  return ((await response.json()) as AuthenticatorTurnedOn).backup_codes;
}

/** Ends all other sessions too, and turns codes off. */
export const removePassword = () => call("POST", "password/remove");

export const stopAuthenticator = () => call("POST", "authenticator/stop");

/** Ends all other sessions too. */
export async function changePassword(password: PasswordKeys, copy: WrappedCopy): Promise<void> {
  const body: ChangePassword = { password: passwordBody(password), key: copyBody(copy) };
  await call("POST", "password/change", body);
}

export async function changeRecovery(copy: WrappedCopy): Promise<void> {
  const body: ChangeRecovery = { key: copyBody(copy) };
  await call("POST", "recovery/change", body);
}
