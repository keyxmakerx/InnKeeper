import type { AdminAccount } from "../protocol/AdminAccount";
import type { AdminConfirm } from "../protocol/AdminConfirm";
import type { AdminInfo } from "../protocol/AdminInfo";
import type { AdminSetup } from "../protocol/AdminSetup";
import type { AdminSetupStart } from "../protocol/AdminSetupStart";
import type { AdminSignIn } from "../protocol/AdminSignIn";
import type { ErrorBody } from "../protocol/ErrorBody";
import type { ErrorCode } from "../protocol/ErrorCode";
import type { InviteInfo } from "../protocol/InviteInfo";
import type { NewInvite } from "../protocol/NewInvite";
import type { UserInfo } from "../protocol/UserInfo";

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

/** Every call goes through here. Bodies only: an address may end up in a log. */
async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/admin/api/${path}`, {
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

const read = async <Answer>(path: string) => (await (await call("GET", path)).json()) as Answer;
const send = async <Answer>(path: string, body: unknown) =>
  (await (await call("POST", path, body)).json()) as Answer;
const tell = async (path: string, body: unknown = {}) => void (await call("POST", path, body));

/** Authenticator apps show codes as "123 456". */
const digits = (code: string) => code.replaceAll(/\s/g, "");

export const startSetup = (code: string) => send<AdminSetupStart>("auth/setup/start", { code });
export const finishSetup = (setup: AdminSetup) =>
  send<AdminAccount>("auth/setup/finish", { ...setup, totp: digits(setup.totp) });
export const signIn = (proof: AdminSignIn) =>
  send<AdminAccount>("auth/sign-in", { ...proof, totp: digits(proof.totp) });
export const confirm = (proof: AdminConfirm) =>
  tell("auth/confirm", { ...proof, totp: digits(proof.totp) });
export const signOut = () => tell("auth/sign-out");
export const account = () => read<AdminAccount>("auth/session");
export const noticesRead = (upTo: number) => tell("auth/notices/read", { up_to: upTo });

export const admins = () => read<AdminInfo[]>("auth/admins");
export const removeAdmin = (id: string) => tell("auth/admins/remove", { id });
export const changePassword = (password: string) => tell("auth/password/change", { password });
export const endOtherSessions = () => tell("auth/sessions/end-others");

export const invites = () => read<InviteInfo[]>("invites");
export const makeInvite = (note: string) => send<NewInvite>("invites", { note });
export const cancelInvite = (id: string) => tell("invites/cancel", { id });
export const users = () => read<UserInfo[]>("users");
