import type { ErrorBody } from "../../protocol/ErrorBody";
import type { OpenShare } from "../../protocol/OpenShare";
import type { ShareDone } from "../../protocol/ShareDone";
import type { ShareInfo } from "../../protocol/ShareInfo";
import type { StopShare } from "../../protocol/StopShare";
import { fetchShown } from "../account/shown";
import { ApiError } from "../data";

/** The calls about private shares. The server never gets a link's secret, except in a report. */
export class ShareApi {
  constructor(private readonly fetch: typeof globalThis.fetch = fetchShown) {}

  /** `conflict` if this very copy was shared before. Seal it again. */
  async make(findHash: string, blob: Uint8Array<ArrayBuffer>): Promise<ShareInfo> {
    const headers = { "content-type": "application/octet-stream", "x-find-hash": findHash };
    return (await this.call("", { method: "POST", headers, body: blob })).json();
  }

  async list(): Promise<ShareInfo[]> {
    return (await this.call("")).json();
  }

  /** `conflict` if it was opened in the meantime. */
  async stop(id: string): Promise<void> {
    await this.call("/stop", post({ id } satisfies StopShare));
  }

  /** Uses up the link. The same token gets the same copy again until `done`. */
  async open(find: string, token: string): Promise<Uint8Array<ArrayBuffer>> {
    const response = await this.call("/open", post({ find, token } satisfies OpenShare));
    return new Uint8Array(await response.arrayBuffer());
  }

  /** The server deletes its copy. Answers the last day for a report. */
  async done(find: string, token: string): Promise<number> {
    const response = await this.call("/done", post({ find, token } satisfies OpenShare));
    return ((await response.json()) as ShareDone).last_day;
  }

  /** From then on, whoever runs the server can read this copy. */
  async report(secret: Uint8Array, blob: Uint8Array): Promise<void> {
    const body = new Uint8Array(secret.length + blob.length);
    body.set(secret);
    body.set(blob, secret.length);
    const headers = { "content-type": "application/octet-stream" };
    await this.call("/report", { method: "POST", headers, body });
  }

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetch(`/api/shares${path}`, init);
    } catch {
      throw new ApiError("offline");
    }
    if (response.ok) return response;
    // A proxy in front of the server may answer with something else.
    const body = (await response.json().catch(() => null)) as ErrorBody | null;
    throw new ApiError(body?.code ?? (response.status >= 502 ? "offline" : "internal"));
  }
}

function post(body: unknown): RequestInit {
  const headers = { "content-type": "application/json" };
  return { method: "POST", headers, body: JSON.stringify(body) };
}
