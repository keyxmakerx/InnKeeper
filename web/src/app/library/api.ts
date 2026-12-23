import type { CataloguePage } from "../../protocol/CataloguePage";
import type { Creator } from "../../protocol/Creator";
import type { ErrorBody } from "../../protocol/ErrorBody";
import type { ErrorCode } from "../../protocol/ErrorCode";
import type { LibraryItem } from "../../protocol/LibraryItem";
import type { LibraryPicture } from "../../protocol/LibraryPicture";
import type { MyLibrary } from "../../protocol/MyLibrary";
import type { Publish } from "../../protocol/Publish";
import type { Published } from "../../protocol/Published";
import type { ReportReason } from "../../protocol/ReportReason";
import { fetchShown } from "../account/shown";

/** `offline` means that no answer came: it may have worked all the same. */
export type LibraryProblem = ErrorCode | "offline";

/** A call that failed. Carries a fixed code and never any content. */
export class LibraryError extends Error {
  constructor(readonly code: LibraryProblem) {
    super(code);
  }
}

/**
 * The library's calls. What goes in here can be read by the server, so only
 * what the person chose to publish does. Ids go in the body, because proxies
 * write addresses into their logs.
 */
export class LibraryApi {
  constructor(private readonly fetch: typeof globalThis.fetch = fetchShown) {}

  catalogue = async (since: number): Promise<CataloguePage> =>
    (await this.call(`catalogue?since=${since}`, {})).json();
  item = async (id: string): Promise<LibraryItem> => (await this.post("item", { id })).json();
  picture = async (id: string): Promise<Blob> => (await this.post("picture", { id })).blob();
  report = (id: string, reason: ReportReason) => this.post("report", { id, reason });

  mine = async (): Promise<MyLibrary> => (await this.call("mine", {})).json();
  addCreator = async (name: string): Promise<Creator> =>
    (await this.post("creators/add", { name })).json();
  renameCreator = (id: string, name: string) => this.post("creators/rename", { id, name });
  deleteCreator = (id: string) => this.post("creators/delete", { id });

  publish = async (item: Publish): Promise<Published> => (await this.post("publish", item)).json();
  withdraw = (id: string) => this.post("withdraw", { id });
  addPicture = async (bytes: Uint8Array<ArrayBuffer>): Promise<LibraryPicture> =>
    (await this.call("pictures", { method: "PUT", body: bytes })).json();
  discardPicture = (id: string) => this.post("pictures/discard", { id });

  private post(path: string, body: unknown): Promise<Response> {
    const headers = { "content-type": "application/json" };
    return this.call(path, { method: "POST", headers, body: JSON.stringify(body) });
  }

  private async call(path: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetch(`/api/library/${path}`, init);
    } catch {
      throw new LibraryError("offline");
    }
    if (response.ok) return response;
    // A proxy in front of the server may answer with something else.
    const body = (await response.json().catch(() => null)) as ErrorBody | null;
    throw new LibraryError(body?.code ?? (response.status >= 502 ? "offline" : "internal"));
  }
}
