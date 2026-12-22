import { expect, test } from "vitest";
import type { TogetherNews } from "../../protocol/TogetherNews";
import { togetherApi } from "./api";

const story = crypto.randomUUID();
const news = (latest: number): TogetherNews => ({
  latest, private: 0, state: "open", players: 1, asks: 0, here: [], writing: [], goes_on: false, plays: null,
});

/** Answers each request with the next of these, and notes what was asked. */
function pretend(...answers: Response[]) {
  const asked: { path: string; body: unknown; quiet: boolean }[] = [];
  const fetch = async (path: RequestInfo | URL, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    asked.push({ path: String(path), body, quiet: new Headers(init.headers).has("x-innkeeper-background") });
    return answers.shift()!;
  };
  return { asked, api: togetherApi({ id: "vault", proof: "proof" }, fetch) };
}
async function all<T>(from: AsyncIterable<T>): Promise<T[]> {
  const found: T[] = [];
  for await (const one of from) found.push(one);
  return found;
}
const refusal = (code: string, status = 403) => Response.json({ code }, { status });

test("news arrives line by line, however the bytes are cut", async () => {
  const text = `${JSON.stringify(news(1))}\n\n${JSON.stringify(news(2))}\n${JSON.stringify(news(3))}\n`;
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream({
    start(to) {
      for (let at = 0; at < bytes.length; at += 7) to.enqueue(bytes.slice(at, at + 7));
      to.close();
    },
  });
  const { api, asked } = pretend(new Response(body));
  const heard: number[] = [];
  for await (const { latest } of api.news({ story, tab: story, unseen: false }, new AbortController().signal)) heard.push(latest);
  expect(heard).toEqual([1, 2, 3]);
  expect(asked).toEqual([{ path: "/api/together/news", body: { story, tab: story, unseen: false }, quiet: true }]);
});

test("a request that breaks counts as no connection, and one that was ended does not", async () => {
  for (const isEnded of [false, true]) {
    const stop = new AbortController();
    const body = new ReadableStream({
      pull(to) {
        if (isEnded) stop.abort();
        to.error(new TypeError("network"));
      },
    });
    const { api } = pretend(new Response(body));
    const heard = all(api.news({ story, tab: story, unseen: true }, stop.signal));
    if (isEnded) await expect(heard).resolves.toEqual([]);
    else await expect(heard).rejects.toMatchObject({ code: "offline" });
  }
});

test("shows the key once if the server asks for it, and tries again", async () => {
  const { api, asked } = pretend(refusal("vault_unproven"), new Response(), new Response());
  await api.end(story);
  expect(asked.map(({ path }) => path)).toEqual(["/api/together/end", "/api/auth/vault/show", "/api/together/end"]);
  const other = pretend(refusal("story_closed", 409));
  await expect(other.api.leave({ story, erase: true })).rejects.toMatchObject({ code: "story_closed" });
});
