import type { AddModel } from "../protocol/AddModel";
import type { AddService } from "../protocol/AddService";
import type { AdminAccount } from "../protocol/AdminAccount";
import type { AdminConfirm } from "../protocol/AdminConfirm";
import type { AdminInfo } from "../protocol/AdminInfo";
import type { AdminPasskeyInfo } from "../protocol/AdminPasskeyInfo";
import type { AdminSetup } from "../protocol/AdminSetup";
import type { AdminSetupStart } from "../protocol/AdminSetupStart";
import type { AdminSignIn } from "../protocol/AdminSignIn";
import type { Allowances } from "../protocol/Allowances";
import type { AvailableModels } from "../protocol/AvailableModels";
import type { Backups } from "../protocol/Backups";
import type { BackupSettings } from "../protocol/BackupSettings";
import type { ChangeModel } from "../protocol/ChangeModel";
import type { ChangeService } from "../protocol/ChangeService";
import type { CorrectItem } from "../protocol/CorrectItem";
import type { DirectorTime } from "../protocol/DirectorTime";
import type { ErrorBody } from "../protocol/ErrorBody";
import type { ErrorCode } from "../protocol/ErrorCode";
import type { FirstAdmin } from "../protocol/FirstAdmin";
import type { InviteInfo } from "../protocol/InviteInfo";
import type { ItemRead } from "../protocol/ItemRead";
import type { Joining } from "../protocol/Joining";
import type { JoinSettings } from "../protocol/JoinSettings";
import type { LibraryDesk } from "../protocol/LibraryDesk";
import type { LibraryItem } from "../protocol/LibraryItem";
import type { LibraryLevel } from "../protocol/LibraryLevel";
import type { MailSetup } from "../protocol/MailSetup";
import type { MailTest } from "../protocol/MailTest";
import type { NewInvite } from "../protocol/NewInvite";
import type { NewResetLink } from "../protocol/NewResetLink";
import type { PasskeyAdded } from "../protocol/PasskeyAdded";
import type { PasskeyStart } from "../protocol/PasskeyStart";
import type { ReportedContent } from "../protocol/ReportedContent";
import type { ReportedMessages } from "../protocol/ReportedMessages";
import type { ReportedShare } from "../protocol/ReportedShare";
import type { RestoreCode } from "../protocol/RestoreCode";
import type { RestoreState } from "../protocol/RestoreState";
import type { SaveMailSettings } from "../protocol/SaveMailSettings";
import type { ServiceId } from "../protocol/ServiceId";
import type { ServiceInfo } from "../protocol/ServiceInfo";
import type { ServiceMeter } from "../protocol/ServiceMeter";
import type { SetAllowance } from "../protocol/SetAllowance";
import type { SetStartingModel } from "../protocol/SetStartingModel";
import type { SetupBegun } from "../protocol/SetupBegun";
import type { SetupState } from "../protocol/SetupState";
import type { StopUser } from "../protocol/StopUser";
import type { TakeItemDown } from "../protocol/TakeItemDown";
import type { UserInfo } from "../protocol/UserInfo";
import type { WorkflowParts } from "../protocol/WorkflowParts";
import { AGREED } from "../ui/Terms.svelte";
import { makePasskey, usePasskey } from "./passkey";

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
async function call(
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  const raw = body === undefined || body instanceof Blob;
  let response: Response;
  try {
    response = await fetch(`/admin/api/${path}`, {
      method,
      headers: { ...(!raw && { "content-type": "application/json" }), ...headers },
      ...(body !== undefined && { body: raw ? body : JSON.stringify(body) }),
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
const fetchBytes = async (path: string, body: unknown) =>
  new Uint8Array(await (await call("POST", path, body)).arrayBuffer());
const tell = async (path: string, body: unknown = {}) => void (await call("POST", path, body));

/** Authenticator apps show codes as "123 456". */
const digits = (code: string) => code.replaceAll(/\s/g, "");

/** Whether the server is set up, and if not, where that has to happen. */
export const setup = () => read<SetupState>("setup");

/** The first admin of a new server, whose person knew the setup code. The token
    stays in the page's memory. */
export interface FirstSteps {
  token: string;
  started: AdminSetupStart;
}
const step = async <Answer>(token: string, path: string, body: unknown) =>
  (await (await call("POST", path, body, { "x-innkeeper-setup": token })).json()) as Answer;
export async function beginSetup(code: string): Promise<FirstSteps> {
  const { token } = await send<SetupBegun>("setup/begin", { code });
  return { token, started: await step(token, "setup/account/start", {}) };
}
export async function makeFirstAdmin(token: string, admin: FirstAdmin): Promise<AdminAccount> {
  const made = { ...admin, totp: digits(admin.totp) };
  const account = await step<AdminAccount>(token, "setup/account/finish", made);
  await hasRestarted();
  return account;
}

/** Bytes in one piece of a backup: many proxies refuse more than a megabyte. */
const PIECE = 900 * 1024;
const TRIES = 5;

/** Bringing back a backup in place of making a first admin. */
export class Restoring {
  readonly #token: string;

  constructor(token: string) {
    this.#token = token;
  }

  #ask(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<Response> {
    return call(method, `setup/restore${path}`, body, { "x-innkeeper-setup": this.#token });
  }

  async state(): Promise<RestoreState> {
    return (await (await this.#ask("GET", "")).json()) as RestoreState;
  }

  /** Sends the file in pieces, and goes on where the server got to when the
      connection breaks. */
  async send(file: File, sent: (bytes: number) => void): Promise<void> {
    await this.#ask("POST", "/start", { bytes: file.size });
    let at = 0;
    let failures = 0;
    while (at < file.size) {
      const end = Math.min(at + PIECE, file.size);
      try {
        await this.#ask("PUT", `/piece/${at}`, file.slice(at, end));
        at = end;
        failures = 0;
      } catch (error) {
        if (!(error instanceof ApiFailure) || error.code !== "offline") throw error;
        if (++failures === TRIES) throw error;
        await pause(1000 * failures);
        const state = await this.state().catch(() => undefined);
        if (state?.state === "receiving") at = state.received;
      }
      sent(at);
    }
  }

  /** Opens the file with its restore code and waits until all of it is checked. */
  async open(code: string): Promise<RestoreState> {
    try {
      await this.#ask("POST", "/open", { code });
    } catch (error) {
      // The state says why the file cannot be opened.
      if (!(error instanceof ApiFailure) || error.code !== "conflict") throw error;
    }
    for (;;) {
      const state = await this.state();
      if (state.state !== "checking") return state;
      await pause(500);
    }
  }

  async use(): Promise<void> {
    await this.#ask("POST", "/use", {});
    await hasRestarted();
  }

  cancel = async () => void (await this.#ask("POST", "/cancel", {}));
}

const pause = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

/** The server starts its service anew once it is set up, which takes a moment. */
async function hasRestarted(): Promise<void> {
  for (let tries = 0; tries < 40; tries++) {
    const done = await setup().then(
      (state) => state.done,
      () => false,
    );
    if (done) return;
    await pause(250);
  }
}

export const startSetup = (code: string) => send<AdminSetupStart>("auth/setup/start", { code });
export const finishSetup = (setup: AdminSetup) =>
  send<AdminAccount>("auth/setup/finish", { ...setup, totp: digits(setup.totp) });
export const signIn = (proof: AdminSignIn) =>
  send<AdminAccount>("auth/sign-in", { ...proof, totp: digits(proof.totp) });
export const confirm = (proof: AdminConfirm) =>
  tell("auth/confirm", { ...proof, totp: digits(proof.totp) });
const ask = (path: string) => send<PasskeyStart>(`auth/${path}/start`, {});
export const signInWithPasskey = async () =>
  send<AdminAccount>("auth/passkey/sign-in", await usePasskey(await ask("passkey/sign-in")));
export const confirmWithPasskey = async () =>
  tell("auth/confirm/passkey", await usePasskey(await ask("confirm/passkey")));
export const passkeys = () => read<AdminPasskeyInfo[]>("auth/passkeys");
export const addPasskey = async () =>
  send<PasskeyAdded>("auth/passkeys/add/finish", await makePasskey(await ask("passkeys/add")));
export const removePasskey = (id: string) => tell("auth/passkeys/remove", { id });
export const signOut = () => tell("auth/sign-out");
/** Of age, and yes to the terms. */
export const agree = () => tell("auth/terms", AGREED);
export const account = () => read<AdminAccount>("auth/session");
export const noticesRead = (upTo: number) => tell("auth/notices/read", { up_to: upTo });

export const backups = () => read<Backups>("backups");
export const newRestoreCode = async () => (await send<RestoreCode>("backups/code", {})).code;
export const confirmRestoreCode = (code: string) => tell("backups/code/confirm", { code });
export const setBackups = (settings: BackupSettings) => tell("backups/settings", settings);
export const makeBackup = () => tell("backups/make");
export const removeBackup = (name: string) => tell("backups/remove", { name });
/** For a link: the browser saves it, so that a big file never fills the memory. */
export const backupAddress = (name: string) =>
  `/admin/api/backups/${encodeURIComponent(name)}`;

export const admins = () => read<AdminInfo[]>("auth/admins");
export const removeAdmin = (id: string) => tell("auth/admins/remove", { id });
export const changePassword = (password: string) => tell("auth/password/change", { password });
export const endOtherSessions = () => tell("auth/sessions/end-others");

export const invites = () => read<InviteInfo[]>("invites");
export const makeInvite = (note: string) => send<NewInvite>("invites", { note });
export const cancelInvite = (id: string) => tell("invites/cancel", { id });
export const users = () => read<UserInfo[]>("users");
export const switchUser = (id: string, off: boolean) => tell("users/switch", { id, off });
export const removeCodes = (id: string) => tell("users/remove-codes", { id });
export const makeResetLink = (id: string) => send<NewResetLink>("users/reset-link", { id });
export const setVisitor = (id: string, visitor: boolean) => tell("users/visitor", { id, visitor });
export const joining = () => read<Joining>("joining");
export const saveJoining = (settings: JoinSettings) => tell("joining/save", settings);
export const removeUser = (id: string) => tell("users/remove", { id });
export const allowances = () => read<Allowances>("allowances");
export const setAllowance = (of: keyof Allowances, set: SetAllowance) =>
  tell(`allowances/${of}`, set);
export const clearAllowance = (of: keyof Allowances, id: string) =>
  tell(`allowances/${of}/clear`, { id });
export const stopUser = (stop: StopUser) => tell("users/stop", stop);

export const library = () => read<LibraryDesk>("library");
export const libraryItem = (id: string) => send<LibraryItem>("library/item", { id });
export const libraryPicture = (id: string) => fetchBytes("library/picture", { id });
/** Each decision names the revision that was read. A newer one is a `conflict`. */
export const dismissReports = (item: ItemRead) => tell("library/dismiss", item);
export const correctItem = (change: CorrectItem) => tell("library/correct", change);
export const takeDown = (item: TakeItemDown) => tell("library/take-down", item);
export const setHighestLevel = (level: LibraryLevel) => tell("library/highest-level", { level });
export const reportedShares = () => read<ReportedShare[]>("shares");
/** The secret, which has 32 bytes, and then the locked copy. */
export const readShare = (id: string) => fetchBytes("shares/read", { id });
export const closeShare = (id: string) => tell("shares/close", { id });

/** Messages from stories that several people play. */
export const reportedMessages = () => read<ReportedMessages[]>("together");
export const readMessages = (id: string) => send<ReportedContent[]>("together/read", { id });
export const messagePicture = (id: string) => fetchBytes("together/picture", { id });
export const closeMessages = (id: string) => tell("together/close", { id });

export const mail = () => read<MailSetup>("mail/settings");
export const saveMail = (settings: SaveMailSettings) => tell("mail/save", settings);
export const removeMail = () => tell("mail/remove");
/** Sends a message to the admin who asks. */
export const testMail = () => send<MailTest>("mail/test", {});

export const services = () => read<ServiceInfo[]>("services");
export const addService = (service: AddService) => send<ServiceId>("services", service);
export const changeService = (change: ChangeService) => tell("services/change", change);
export const removeService = (id: string) => tell("services/remove", { id });
/** Which model a job begins with, for whoever has picked none. */
export const setStartingModel = (start: SetStartingModel) => tell("services/starting", start);
/** What the service says about the account that pays for it. */
export const serviceMeter = (id: string) => send<ServiceMeter>("services/usage", { id });
/** Asks the service itself, so this can take up to 20 seconds. */
export const availableModels = (id: string) => send<AvailableModels>("services/available", { id });
/** Finds the places in a workflow for ComfyUI, or gives nothing if it is none. */
export const readWorkflow = (graph: string) =>
  send<WorkflowParts>("services/workflow", { graph }).catch((thrown: unknown) => {
    if (thrown instanceof ApiFailure && thrown.code === "bad_request") return undefined;
    throw thrown;
  });
/** How long one choice takes. Without a model, this asks the container that
    comes with InnKeeper. */
export const timeDirector = (model: string | null) => send<DirectorTime>("director/time", { model });
export const addDirector = () => tell("director/add");
export const addModel = (model: AddModel) => send<ServiceId>("models", model);
export const changeModel = (change: ChangeModel) => tell("models/change", change);
export const removeModel = (id: string) => tell("models/remove", { id });
