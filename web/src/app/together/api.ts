import type { JoinLinkContent } from "../../protocol/JoinLinkContent";
import type { TogetherNews } from "../../protocol/TogetherNews";
import { ApiError } from "../data";
import { type Key, RecordApi } from "../data/api";
import type { Server } from "./parts";

/** The host's story waits for a guest's portrait. On a bad connection it is tried again
 * later. */
const PICTURE_MS = 60_000;

/** The server's routes for several people in one story. Everything passed in is
 * already locked. */
export function togetherApi(
  /** The key of the person's own vault. The server wants it shown before a change. */
  own: Key,
  fetch: typeof globalThis.fetch = (...all) => globalThis.fetch(...all),
): Server {
  const api = new RecordApi(fetch, false, () => [own]);
  // An open request must not keep a session alive for ever.
  const quiet = new RecordApi(fetch, true, () => [own]);
  const send = (path: string, body: unknown) => api.send(`/api/together/${path}`, body);
  const ask = async <T>(path: string, body: unknown): Promise<T> => read(await send(path, body));
  const tell = async (path: string, body: unknown): Promise<void> => void (await send(path, body));

  return {
    list: async () => read(await api.look("/api/together/stories")),
    start: (what) => ask("start", what),
    changes: (query) => ask("changes", query),
    write: (batch) => tell("write", batch),
    news: (what, signal) => listen(quiet, what, signal),
    doing: (what) => tell("doing", what),
    play: (here) => tell("play", here),
    newLink: (link) => ask("links/new", link),
    links: (story) => ask("links", { story }),
    stopLink: (link) => tell("links/stop", link),
    openLink: async (find) => (await ask<JoinLinkContent>("links/open", { find })).blob,
    ask: (what) => tell("ask", what),
    asks: (story) => ask("asks", { story }),
    refuse: (who) => tell("asks/refuse", who),
    letIn: (what) => ask("let-in", what),
    newKey: (what) => ask("key", what),
    takeOut: (who) => tell("take-out", who),
    leave: (what) => tell("leave", what),
    erase: (who) => tell("erase", who),
    end: (story) => tell("end", { story }),
    putPicture: async ({ story, id }, record, blob) => {
      const headers = { "x-story-id": story, "x-picture-id": id, "x-record-id": record };
      await api.put("/api/together/pictures", headers, blob);
    },
    getPicture: async (picture) => {
      const limit = AbortSignal.timeout(PICTURE_MS);
      const response = await api.send("/api/together/pictures/get", picture, limit);
      const bytes = await response.arrayBuffer().catch(() => undefined);
      if (!bytes) throw new ApiError("offline");
      return new Uint8Array(bytes);
    },
    removePicture: (picture) => tell("pictures/delete", picture),
    report: (message) => tell("report", message),
  };
}

/** One piece of news in each line, for as long as the request stays open. */
async function* listen(api: RecordApi, what: Parameters<Server["news"]>[0], signal: AbortSignal): AsyncGenerator<TogetherNews> {
  const { body } = await api.send("/api/together/news", what, signal);
  if (!body) throw new ApiError("offline");
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const lines = (rest + value).split("\n");
      rest = lines.pop()!;
      // An empty one only keeps the request open.
      for (const line of lines) if (line !== "") yield JSON.parse(line) as TogetherNews;
    }
  } catch (error) {
    if (signal.aborted) return;
    throw error instanceof SyntaxError ? error : new ApiError("offline");
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** An answer that breaks off counts as none. */
async function read<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError("offline");
  }
}
