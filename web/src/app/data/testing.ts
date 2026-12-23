import { type ChildProcess, execFile, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { initSync } from "../../wasm/inn_wasm";
import type { Account } from "../../protocol/Account";
import type { ChangeVault } from "../../protocol/ChangeVault";
import type { NewPassword } from "../../protocol/NewPassword";
import type { SignUp } from "../../protocol/SignUp";
import type { StartFresh } from "../../protocol/StartFresh";
import {
  createVault,
  newRecoveryCode,
  type OpenVault,
  type PasswordKeys,
  takeOutKey,
  toBase64,
  type Unlocker,
  type WrappedCopy,
} from "../vault";
import { SETUP_CODE, setUp } from "../../../e2e/servers";
import { acceptPassword } from "../vault/strength";
import { unlocker } from "../vault/unlocker";
import { Data } from "./index";
import { done } from "./local";

globalThis.IDBKeyRange = IDBKeyRange;

const repository = resolve(import.meta.dirname, "../../../..");
const program = ["--quiet", "--locked", "-p", "innkeeper-server"];
const run = ["run", ...program];
const cargo = (args: string[]) => promisify(execFile)("cargo", args, { cwd: repository });

/** Loads the vault's compiled code, which a page does by itself. */
export function loadVault(): void {
  const wasm = new URL("../../wasm/inn_wasm_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(wasm) });
}

/** Someone who signed up, in one signed-in browser. */
export interface Person {
  user: string;
  vault: OpenVault;
  password: NewPassword;
  /** `fetch` as their page would see it. */
  fetch: typeof fetch;
  recoveryCode: string;
  /** What the recovery code opens, for a change of the vault key. */
  recovery: { copy: WrappedCopy; unlocker: Unlocker };
  email: string;
}

export interface NewLock {
  /** The same person once the change is done. */
  next: Person;
  /** The old key. */
  key: string;
  change: (seq: number) => Promise<number>;
}

/** Stands in for a password where a test is not about it. The real one is slow. */
async function quickPassword(): Promise<PasswordKeys> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const opener = await unlocker("password", secret, salt);
  acceptPassword(opener);
  return {
    salt: toBase64(salt),
    kdf: 1,
    signIn: toBase64(crypto.getRandomValues(new Uint8Array(32))),
    unlocker: opener,
  };
}

/** The real server on a temporary folder. */
export class TestServer {
  private process: ChildProcess | undefined;

  private constructor(
    private readonly root: string,
    private readonly port: number,
    private readonly env: Record<string, string>,
  ) {}

  /** What the server keeps: the database and its secret. */
  get dir(): string {
    return join(this.root, "data");
  }

  static async start(env: Record<string, string> = {}): Promise<TestServer> {
    // First, because a slow first build would use up the time of a single test.
    await cargo(["build", ...program, "--bins", "--example", "invite"]);
    const root = mkdtempSync(join(tmpdir(), "innkeeper-"));
    const server = new TestServer(root, await freePort(), env);
    mkdirSync(server.dir);
    await server.run();
    await setUp(server.url(""));
    return server;
  }

  /** Copies everything while the server is stopped, as an admin would. */
  async backUp(): Promise<void> {
    await this.halt();
    cpSync(this.dir, join(this.root, "backup"), { recursive: true });
    await this.run();
  }

  async restore(): Promise<void> {
    await this.halt();
    rmSync(this.dir, { recursive: true });
    cpSync(join(this.root, "backup"), this.dir, { recursive: true });
    await this.run();
  }

  /** Signs up someone new with an invite, as the app does. */
  async signUp(password?: PasswordKeys): Promise<Person> {
    loadVault();
    const { salt, kdf, signIn, unlocker } = password ?? (await quickPassword());
    const recovery = await newRecoveryCode();
    const { vault, copies, proof } = await createVault([unlocker, recovery.unlocker]);
    const file = join(this.root, "invite");
    await cargo([...run, "--example", "invite", "--", this.dir, file]);
    const email = `${crypto.randomUUID()}@inn.example`;
    const newPassword = { kdf, salt, proof: signIn };
    const body: SignUp = {
      invite: readFileSync(file, "utf8"),
      email,
      agreement: { adult: true, terms: 1 },
      password: newPassword,
      passkey: null,
      keys: copies.map(({ method, ...copy }) => ({ id: method, ...copy })),
      vault_proof: proof,
      trust_device: false,
    };
    const response = await this.fetchWith("")("/api/auth/sign-up", {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Signing up answered ${response.status}`);
    const { user } = (await response.json()) as Account;
    return {
      user,
      vault,
      fetch: this.fetchWith(cookiesOf(response)),
      password: newPassword,
      recoveryCode: recovery.code,
      recovery: { copy: copies[1]!, unlocker: recovery.unlocker },
      email,
    };
  }

  /** The same person in another session, which has not shown their key. */
  async signInAgain(person: Person): Promise<Person> {
    const body = { email: person.email, proof: person.password.proof, trust_device: false };
    const answer = await this.fetchWith("")("/api/auth/password/sign-in", {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!answer.ok) throw new Error(`Signing in answered ${answer.status}`);
    return { ...person, fetch: this.fetchWith(cookiesOf(answer)) };
  }

  /** What somebody does who can sign in and not unlock. Ends all other sessions,
   * and the password stays. */
  async startFresh(person: Person): Promise<Person> {
    const { unlocker } = await quickPassword();
    const recovery = await newRecoveryCode();
    const { vault, copies, proof } = await createVault([unlocker, recovery.unlocker]);
    const body: StartFresh = {
      password: person.password,
      passkey: null,
      keys: copies.map(({ method, ...copy }) => ({ id: method, ...copy })),
      vault_proof: proof,
    };
    const init = { method: "POST", body: JSON.stringify(body) };
    const answer = await person.fetch("/api/auth/start-fresh", init);
    if (!answer.ok) throw new Error(`Starting fresh answered ${answer.status}`);
    return { ...person, vault, recovery: { copy: copies[1]!, unlocker: recovery.unlocker } };
  }

  /** What is needed to move someone to a new vault, and the call that does it. */
  async newLock(person: Person): Promise<NewLock> {
    const { salt, kdf, signIn, unlocker } = await quickPassword();
    const recovery = await newRecoveryCode();
    const { vault, copies, proof } = await createVault([unlocker, recovery.unlocker]);
    const before = person.recovery;
    const ready = JSON.stringify({ vault: vault.id, proof });
    const answer = await person.fetch("/api/auth/vault/prepare", { method: "POST", body: ready });
    if (!answer.ok) throw new Error(`Making the vault ready answered ${answer.status}`);
    return {
      next: {
        ...person,
        vault,
        password: { kdf, salt, proof: signIn },
        recoveryCode: recovery.code,
        recovery: { copy: copies[1]!, unlocker: recovery.unlocker },
      },
      key: await takeOutKey(before.copy, before.unlocker),
      change: async (seq) => {
        const body: ChangeVault = {
          from: person.vault.id,
          seq,
          password: { kdf, salt, proof: signIn },
          keys: copies.map(({ method, ...copy }) => ({ id: method, ...copy })),
          passkeys: [],
        };
        const init = { method: "POST", body: JSON.stringify(body) };
        return (await person.fetch("/api/auth/vault/change", init)).status;
      },
    };
  }

  async stop(): Promise<void> {
    await this.halt();
    rmSync(this.root, { recursive: true });
  }

  private fetchWith(cookies: string): typeof fetch {
    return (path, init) => {
      const headers = new Headers(init?.headers);
      headers.set("origin", this.url(""));
      headers.set("cookie", cookies);
      return fetch(this.url(String(path)), { ...init, headers });
    };
  }

  private async run(): Promise<void> {
    const process = spawn("cargo", run, {
      cwd: repository,
      env: {
        ...globalThis.process.env,
        INNKEEPER_BIND: `127.0.0.1:${this.port}`,
        INNKEEPER_ORIGIN: this.url(""),
        INNKEEPER_DATA_DIR: this.dir,
        INNKEEPER_SETUP_CODE: SETUP_CODE,
        ...this.env,
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
    this.process = process;
    while (!(await fetch(this.url("/api/health")).catch(() => null))?.ok) {
      if (process.exitCode !== null) throw new Error("The test server did not start");
      await new Promise((wake) => setTimeout(wake, 100));
    }
  }

  private async halt(): Promise<void> {
    const gone = new Promise((wake) => this.process?.once("exit", wake));
    this.process?.kill();
    await gone;
  }

  private url(path: string): string {
    return `http://localhost:${this.port}${path}`;
  }
}

function cookiesOf(response: Response): string {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

function freePort(): Promise<number> {
  return new Promise((found) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => found(typeof address === "object" && address ? address.port : 0));
    });
  });
}

/** One browser: its own storage, and a connection that can be cut. */
export class Device {
  /** What happens to each request. Tests replace it to break the network. */
  network: (
    send: () => Promise<Response>,
    init?: RequestInit,
    path?: string,
  ) => Promise<Response> = (send) => send();

  private constructor(readonly storage: IDBFactory) {}

  data!: Data;

  static async open(
    { user, vault, fetch }: Pick<Person, "user" | "vault" | "fetch">,
    storage = new IDBFactory(),
  ): Promise<Device> {
    const device = new Device(storage);
    device.data = await Data.open({
      user,
      vault,
      indexedDB: storage,
      fetch: (path, init) => device.network(() => fetch(path, init), init, String(path)),
    });
    return device;
  }
}

/** Reads this browser's storage directly, without the data module. */
export async function rows(storage: IDBFactory, store: string): Promise<unknown[]> {
  const [info] = await storage.databases();
  const db = await done(storage.open(info!.name!));
  const all = await done(db.transaction(store).objectStore(store).getAll());
  db.close();
  return all;
}
