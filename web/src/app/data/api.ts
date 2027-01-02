import type { Account } from "../../protocol/Account";
import type { Collection } from "../../protocol/Collection";
import type { ErrorBody } from "../../protocol/ErrorBody";
import type { ErrorCode } from "../../protocol/ErrorCode";
import type { KeepPictures } from "../../protocol/KeepPictures";
import type { PictureId } from "../../protocol/PictureId";
import type { PicturePage } from "../../protocol/PicturePage";
import type { PictureQuery } from "../../protocol/PictureQuery";
import type { RecordBatch } from "../../protocol/RecordBatch";
import type { RecordPage } from "../../protocol/RecordPage";
import type { RecordQuery } from "../../protocol/RecordQuery";
import type { RecordWrite } from "../../protocol/RecordWrite";
import type { ShowVaultKey } from "../../protocol/ShowVaultKey";
import type { OpenVault } from "../vault";

/**
 * `restored` means the server went back to an older backup: see `Data.resend`.
 * `closed` means the vault locked, or another tab signed out: take the content
 * off the screen. Every later call fails with it. `conflict` means that the
 * account uses another vault by now, so nothing more may be written with this one.
 */
export type Problem = ErrorCode | "offline" | "restored" | "closed";

/** A call that failed. Carries a fixed code and never any content. */
export class ApiError extends Error {
  constructor(readonly code: Problem) {
    super(code);
  }
}

export type Key = Pick<OpenVault, "id" | "proof">;

/** How often a picture is asked for that has to wait behind others. */
const PICTURE_TRIES = 5;

/** The connection ended in the middle of an answer. */
function brokenOff(): never {
  throw new ApiError("offline");
}

/** The time that our own server tells with every answer. Null before the first one. The
 * clock of the device is not asked, because it can be years off. */
export class ServerClock {
  private heard: { time: number; at: number } | undefined;

  hear(date: string | null): void {
    const time = Date.parse(date ?? "");
    if (!Number.isNaN(time)) this.heard = { time, at: performance.now() };
  }

  now(): number | null {
    return this.heard ? Math.round(this.heard.time + performance.now() - this.heard.at) : null;
  }
}

/** The record store's calls. Everything passed in is already encrypted. */
export class RecordApi {
  /** What was shown, and whether the server took it. */
  private readonly shown = new Map<string, boolean>();
  /** How many keys the server has taken so far. */
  private taken = 0;

  constructor(
    private readonly fetch: typeof globalThis.fetch,
    /** For requests the page makes by itself. They do not count as use, so an
     * open tab still locks after a while. */
    private readonly background = false,
    /** The keys that this page has, for when the server asks for one. */
    private readonly keys: () => Iterable<Key> = () => [],
    private readonly clock = new ServerClock(),
  ) {}

  async changes(since: number): Promise<RecordPage> {
    return (await this.shownCall(`/api/records/changes?since=${since}`)).json().catch(brokenOff);
  }

  async list(collection: Collection, parent: string | null, before?: number): Promise<RecordPage> {
    const query: RecordQuery = { collection, parent, before: before ?? null, limit: null };
    return (await this.shownCall("/api/records/list", post(query))).json().catch(brokenOff);
  }

  async write(writes: RecordWrite[]): Promise<void> {
    await this.shownCall("/api/records/batch", post({ writes } satisfies RecordBatch));
  }

  async putPicture(id: string, record: string, blob: Uint8Array<ArrayBuffer>): Promise<void> {
    const headers = { "x-picture-id": id, "x-record-id": record };
    await this.shownCall("/api/blobs", { method: "PUT", headers, body: blob });
  }

  async getPicture(id: string): Promise<Uint8Array<ArrayBuffer>> {
    for (let tries = 1; ; tries++) {
      try {
        const response = await this.shownCall("/api/blobs/get", post({ id } satisfies PictureId));
        return new Uint8Array(await response.arrayBuffer().catch(brokenOff));
      } catch (error) {
        // A few at a time, and the server has let this one wait for a minute.
        const busy = error instanceof ApiError && error.code === "rate_limited";
        if (!busy || tries === PICTURE_TRIES) throw error;
      }
    }
  }

  async pictures(after: string | null): Promise<PicturePage> {
    return (await this.shownCall("/api/blobs/list", post({ after } satisfies PictureQuery))).json();
  }

  async deletePicture(id: string): Promise<void> {
    await this.shownCall("/api/blobs/delete", post({ id } satisfies PictureId));
  }

  async keepPictures(pictures: KeepPictures): Promise<void> {
    await this.shownCall("/api/blobs/keep", post(pictures));
  }

  /** So that each sync shows the keys again if the server asks for one. */
  forgetShown(): void {
    this.shown.clear();
  }

  /** Whether the server knows that this session holds the key. */
  hasShown({ proof }: Key): boolean {
    return proof !== undefined && this.shown.get(proof) === true;
  }

  /**
   * Everything here takes a session that has shown the key of the vault in use,
   * replacing and deleting also that of what is there. `vault_unproven` after that
   * means that no key here fits.
   */
  private async shownCall(path: string, init: RequestInit = {}): Promise<Response> {
    const before = this.taken;
    try {
      return await this.call(path, init);
    } catch (error) {
      if (!isUnproven(error)) throw error;
      // Another request may have shown the key while this one was on its way.
      if (!(await this.showKeys()) && this.taken === before) throw error;
      return this.call(path, init);
    }
  }

  look(path: string): Promise<Response> {
    return this.shownCall(path);
  }

  /** For the other parts whose routes want the key shown. */
  send(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    return this.shownCall(path, { ...post(body), ...(signal && { signal }) });
  }

  /** The same for bytes that are not JSON. */
  put(path: string, headers: Record<string, string>, body: Uint8Array<ArrayBuffer>): Promise<Response> {
    return this.shownCall(path, { method: "PUT", headers, body });
  }

  /** Shows each key once. True if the server took any. */
  private async showKeys(): Promise<boolean> {
    let any = false;
    for (const { id: vault, proof } of [...this.keys()]) {
      if (!proof || this.shown.has(proof)) continue;
      const good = await this.call("/api/auth/vault/show", post({ vault, proof } satisfies ShowVaultKey)).then(
        () => true,
        (error) => {
          if (isUnproven(error)) return false;
          throw error;
        },
      );
      this.shown.set(proof, good);
      if (good) this.taken++;
      any ||= good;
    }
    return any;
  }

  /** The vault that the account uses now. */
  async vaultInUse(): Promise<string> {
    return ((await (await this.call("/api/auth/session")).json()) as Account).vault;
  }

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.background) headers.set("x-innkeeper-background", "1");
    let response: Response;
    try {
      response = await this.fetch(path, { ...init, headers });
    } catch {
      throw new ApiError("offline");
    }
    if (response.ok) {
      this.clock.hear(response.headers.get("date"));
      return response;
    }
    // A proxy in front of the server may answer with something else.
    const body = (await response.json().catch(() => null)) as ErrorBody | null;
    throw new ApiError(body?.code ?? (response.status >= 502 ? "offline" : "internal"));
  }
}

function isUnproven(error: unknown): boolean {
  return error instanceof ApiError && error.code === "vault_unproven";
}

/** Ids go in the body, because proxies write addresses into their logs. */
function post(body: unknown): RequestInit {
  const headers = { "content-type": "application/json" };
  return { method: "POST", headers, body: JSON.stringify(body) };
}
