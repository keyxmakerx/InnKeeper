import type { Account as AccountBody } from "../../protocol/Account";
import type { ErrorBody } from "../../protocol/ErrorBody";
import type { ErrorCode } from "../../protocol/ErrorCode";
import type { NewPassword } from "../../protocol/NewPassword";
import type { PasswordHint } from "../../protocol/PasswordHint";
import type { SessionInfo } from "../../protocol/SessionInfo";
import type { SessionKey } from "../../protocol/SessionKey";
import type { SignedIn as SignedInBody } from "../../protocol/SignedIn";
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

export interface Account {
  user: string;
  email: string;
  /** The vault that new records use. */
  vault: string;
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

const account = ({ user, email, vault, session_key }: AccountBody): Account => ({
  user,
  email,
  vault,
  sessionKey: session_key,
});

const copies = (keys: readonly WrappedKey[]): WrappedCopy[] =>
  keys.map(({ id, kind, vault, blob }) => ({ method: id, kind, vault, blob }));

async function signedIn(response: Response): Promise<SignedIn> {
  const body = (await response.json()) as SignedInBody;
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
  password: PasswordKeys;
  copies: readonly WrappedCopy[];
  trusted: boolean;
}): Promise<SignedIn> {
  const body: SignUp = {
    invite: details.invite,
    email: details.email,
    adult: true,
    password: passwordBody(details.password),
    passkey: null,
    keys: details.copies.map(copyBody),
    trust_device: details.trusted,
  };
  return signedIn(await call("POST", "sign-up", body));
}

export async function passwordHint(email: string): Promise<PasswordHint> {
  return (await call("POST", "password/hint", { email })).json();
}

export async function signIn(
  email: string,
  { signIn: proof }: PasswordKeys,
  trusted: boolean,
): Promise<SignedIn> {
  return signedIn(await call("POST", "password/sign-in", { email, proof, trust_device: trusted }));
}

/** Proves who is asking, and gives the copies that can unlock. */
export async function confirmPassword({ signIn: proof }: PasswordKeys): Promise<WrappedCopy[]> {
  const response = await call("POST", "confirm/password", { proof });
  return copies(((await response.json()) as UnlockKeys).keys);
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

/** Whether the person keeps this device signed in for longer. */
export async function sessionTrusted(): Promise<boolean> {
  const sessions = (await (await call("GET", "sessions")).json()) as SessionInfo[];
  return sessions.some(({ current, trusted }) => current && trusted);
}

export const saveSessionKey = (key: SessionKey) => call("PUT", "session/key", { key });

export const signOut = () => call("POST", "sign-out");
