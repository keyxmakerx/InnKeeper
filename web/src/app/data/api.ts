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

/** The record store's calls. Everything passed in is already encrypted. */
export class RecordApi {
  constructor(
    private readonly fetch: typeof globalThis.fetch,
    /** For requests the page makes by itself. They do not count as use, so an
     * open tab still locks after a while. */
    private readonly background = false,
  ) {}

  async changes(since: number): Promise<RecordPage> {
    return (await this.call(`/api/records/changes?since=${since}`)).json();
  }

  async list(collection: Collection, parent: string | null, before?: number): Promise<RecordPage> {
    const query: RecordQuery = { collection, parent, before: before ?? null, limit: null };
    return (await this.call("/api/records/list", post(query))).json();
  }

  async write(writes: RecordWrite[]): Promise<void> {
    await this.call("/api/records/batch", post({ writes } satisfies RecordBatch));
  }

  async putPicture(id: string, record: string, blob: Uint8Array<ArrayBuffer>): Promise<void> {
    const headers = { "x-picture-id": id, "x-record-id": record };
    await this.call("/api/blobs", { method: "PUT", headers, body: blob });
  }

  async getPicture(id: string): Promise<Uint8Array<ArrayBuffer>> {
    const response = await this.call("/api/blobs/get", post({ id } satisfies PictureId));
    return new Uint8Array(await response.arrayBuffer());
  }

  async pictures(after: string | null): Promise<PicturePage> {
    return (await this.call("/api/blobs/list", post({ after } satisfies PictureQuery))).json();
  }

  async deletePicture(id: string): Promise<void> {
    await this.call("/api/blobs/delete", post({ id } satisfies PictureId));
  }

  async keepPictures(pictures: KeepPictures): Promise<void> {
    await this.call("/api/blobs/keep", post(pictures));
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
    if (response.ok) return response;
    // A proxy in front of the server may answer with something else.
    const body = (await response.json().catch(() => null)) as ErrorBody | null;
    throw new ApiError(body?.code ?? (response.status >= 502 ? "offline" : "internal"));
  }
}

/** Ids go in the body, because proxies write addresses into their logs. */
function post(body: unknown): RequestInit {
  const headers = { "content-type": "application/json" };
  return { method: "POST", headers, body: JSON.stringify(body) };
}
