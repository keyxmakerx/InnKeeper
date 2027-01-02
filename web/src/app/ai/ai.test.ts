// @vitest-environment node
import { readFileSync } from "node:fs";
import { createServer, type RequestListener, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { OfferedModel } from "../../protocol/OfferedModel";
import type { ProviderKind } from "../../protocol/ProviderKind";
import { initSync } from "../../wasm/inn_wasm";
import { FakeComfy, WORKFLOW } from "./comfy.fake";
import { readWorkflow } from "./own";
import { isOurs, KEEPS_NOTHING, listens, originOf, PRESETS, purposesAt, SAYS, staysHere } from "./service";
import {
  AiError,
  accepts,
  askAgain,
  type Chat,
  checkWorks,
  choose,
  decide,
  explain,
  isLocal,
  listGlobalModels,
  listOwnModels,
  makePicture,
  type OwnService,
  type ReplyEvent,
  readerOf,
  settingsTable,
  speak,
  stream,
  type Target,
  voicesOf,
} from "./index";

const root = new URL("../../../../", import.meta.url);
const recorded = (name: string) =>
  readFileSync(new URL(`crates/inn-providers/tests/replies/${name}.txt`, root));

const OWN = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
const READER = "b81d0c5e-1f0a-4b7e-8c22-5a9e7d3f6c02";

const chat: Chat = {
  messages: [{ role: "user", content: "Any rooms?" }],
  params: { max_tokens: 300 },
};

let server: Server | undefined;

beforeAll(() => {
  const wasm = new URL("../../wasm/inn_wasm_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(wasm) });
});

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function serve(answer: RequestListener): Promise<string> {
  const started = createServer(answer);
  server = started;
  await new Promise<void>((resolve) => started.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(started.address() as AddressInfo).port}`;
}

/** Our own server's addresses have no host, which only a browser can fill in. */
async function serveApi(answer: RequestListener): Promise<void> {
  const address = await serve(answer);
  const real = fetch;
  vi.stubGlobal("fetch", (path: string, options: RequestInit) => real(address + path, options));
}

const own = (base_url: string, kind: ProviderKind = "openai_compatible"): OwnService => ({
  id: OWN,
  kind,
  base_url,
  key: "sk-test",
  model: "small",
  no_retention: true,
});

const offered: OfferedModel = {
  id: "m1",
  reader: READER,
  service_name: "Home server",
  local: true,
  name: "The small",
  purpose: "chat",
  context_tokens: null,
  explicit_allowed: true,
  accepts: { settings: [], tools: true, tools_note: null, low_saves: false, thinks_first: false, can_skip_thinking: false, low_for_replies: false },
  starts_as: [],
};

/** A reply from a service the user agreed to. */
const ask = (target: Target, signal?: AbortSignal) =>
  stream(target, chat, [readerOf(target)], signal);

async function collect(events: AsyncIterable<ReplyEvent>): Promise<ReplyEvent[]> {
  const all: ReplyEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
}

const said = (events: ReplyEvent[]) =>
  events.map((event) => (event.type === "delta" ? event.text : "")).join("");

async function problem(work: Promise<unknown>): Promise<[string, string | null]> {
  const thrown = await work.then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(thrown).toBeInstanceOf(AiError);
  return [(thrown as AiError).problem, (thrown as AiError).detail];
}

test("answers from a list come back as numbers", async () => {
  const bodies: string[] = [];
  const address = await serve(async (request, response) => {
    let body = "";
    for await (const piece of request) body += piece;
    bodies.push(body);
    if (body.includes("response_format")) response.writeHead(400).end("{}");
    else {
      const content = JSON.stringify('{"a":"2","b":"9"}');
      response.end(`data: {"choices":[{"delta":{"content":${content}},"finish_reason":"stop"}]}\n\n`);
    }
  });
  const target = { own: own(address) };
  const question = { ...chat, choices: [3, 4] };
  expect(await problem(choose(target, question, []))).toEqual(["not_agreed", null]);
  expect(bodies).toHaveLength(0);
  expect(await choose(target, question, [readerOf(target)])).toEqual([2, null]);
  expect(await choose(target, question, [readerOf(target)])).toEqual([2, null]);
  // Refused, then without the list, and the second time without it at once.
  expect(bodies.map((body) => body.includes("response_format"))).toEqual([true, false, false]);
});

test("a model that directs scenes answers with likelihoods, both ways", async () => {
  const seen: [string, unknown][] = [];
  const reply = (url = "") =>
    url.startsWith("/api")
      ? { type: "answered", answers: [[0.25, 0.75], null] }
      : { answers: { q1: { probabilities: { Ash: 0.75, "7": 0.25 } } } };
  const answer: RequestListener = async (request, response) => {
    let body = "";
    for await (const piece of request) body += piece;
    seen.push([request.url ?? "", JSON.parse(body)]);
    response.end(JSON.stringify(reply(request.url)));
  };
  // A name that is a number would come first in an object of this language.
  const questions = [
    { ask: "Who is next?", options: [{ name: "Ash", about: "a guest" }, { name: "7" }] },
    { ask: "Has it ended?" },
  ].map((question) => ({ ...question, options: question.options?.toReversed() }));
  const state = '{"b":1,"a":2}';
  const mine = { own: own(await serve(answer)) };
  expect(await problem(decide(mine, state, questions, []))).toEqual(["not_agreed", null]);
  expect(await problem(decide(mine, state, [], [readerOf(mine)]))).toEqual(["bad_input", null]);
  expect(await problem(decide({ global: offered }, state, questions, [readerOf(mine)]))).toEqual([
    "not_agreed",
    null,
  ]);
  expect(seen).toEqual([]);
  expect(await decide(mine, state, questions, [readerOf(mine)])).toEqual([[0.25, 0.75], null]);
  server?.close();

  await serveApi(answer);
  const theirs = { global: offered };
  expect(await decide(theirs, state, questions, [readerOf(theirs)])).toEqual([[0.25, 0.75], null]);
  expect(seen.map(([url]) => url)).toEqual(["/systemone", "/api/relay/decide"]);
  expect(seen[1]![1]).toEqual({
    model: "m1",
    reader: READER,
    state,
    questions: JSON.parse(JSON.stringify(questions)),
  });
});

/** One grey dot, with a comment that a program could have hidden in it. */
const DOT = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==",
  "base64",
);
const HIDDEN = Buffer.concat([
  DOT.subarray(0, 33),
  Buffer.from([0, 0, 0, 7]),
  Buffer.from("tEXta\0otter"),
  Buffer.from([0, 0, 0, 0]),
  DOT.subarray(33),
]);
const lamp = { description: "A lamp", shape: "wide" } as const;

test("a picture comes from a program of the user's own, once it writes nothing down", async () => {
  let flags: string | undefined = '{"no_prompt_history":true}';
  const seen: string[] = [];
  const address = await serve(async (request, response) => {
    let body = "";
    for await (const piece of request) body += piece;
    seen.push(`${request.url} ${body}`);
    if (request.url === "/sdapi/v1/cmd-flags") response.writeHead(flags ? 200 : 404).end(flags);
    else response.end(JSON.stringify({ images: [HIDDEN.toString("base64")], info: "A lamp" }));
  });
  const setup = { side: 512, steps: 4, guidance: 1 };
  const target = { own: { ...own(address, "automatic1111"), picture_setup: setup } };
  const readers = [readerOf(target)];
  expect(await problem(makePicture(target, lamp, []))).toEqual(["not_agreed", null]);
  const nothing = { ...lamp, description: " " };
  expect(await problem(makePicture(target, nothing, readers))).toEqual(["bad_input", null]);
  expect(seen).toEqual([]);

  const file = await makePicture(target, lamp, readers);
  expect(file.type).toBe("image/png");
  expect(Buffer.from(await file.arrayBuffer()).equals(DOT)).toBe(true);
  expect(JSON.parse(seen[1]!.split(" ").slice(1).join(" "))).toMatchObject({
    prompt: expect.stringMatching(/^A lamp\n.*adult/),
    width: 608,
    height: 416,
    steps: 4,
    cfg_scale: 1,
  });

  flags = '{"no_prompt_history":false}';
  seen.length = 0;
  expect(await problem(makePicture(target, lamp, readers))).toEqual(["keeps_record", null]);
  expect(seen).toHaveLength(1);
  await makePicture(target, lamp, readers, { anyway: true });
  expect(seen).toHaveLength(2);
  flags = undefined;
  await makePicture(target, lamp, readers);
  expect(seen).toHaveLength(4);
});

const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt "), Buffer.alloc(40)]);
const hello = { text: "Any rooms?", voice: "af_heart", speed: 1 };

test("a user's own service reads aloud, once it may read the story", async () => {
  const seen: string[] = [];
  let answer: Buffer = WAV;
  const address = await serve(async (request, response) => {
    let body = "";
    for await (const piece of request) body += piece;
    seen.push(`${request.url} ${body}`);
    if (request.url!.endsWith("/voices")) response.end('{"voices":["af_heart","am_michael"]}');
    else response.end(answer);
  });
  const target = { own: own(address) };
  const readers = [readerOf(target)];
  expect(await problem(speak(target, hello, []))).toEqual(["not_agreed", null]);
  expect(await problem(speak(target, { ...hello, text: "a".repeat(2_001) }, readers))).toEqual(["bad_input", null]);
  expect(seen).toEqual([]);
  expect((await voicesOf(target)).voices.map(({ id }) => id)).toEqual(["af_heart", "am_michael"]);
  expect(Buffer.from(await speak(target, hello, readers)).equals(WAV)).toBe(true);
  expect(seen[0]).toMatch(/^\/audio\/voices/);
  expect(seen[1]).toMatch(/^\/audio\/speech \{.*"Any rooms\?"/);
  answer = Buffer.from("<html>Not today</html>");
  expect((await problem(speak(target, hello, readers)))[0]).toBe("service_failed");
});

test("speech from a model the admin offers comes whole or not at all", async () => {
  const global = { id: "m1", reader: READER } as OfferedModel;
  const readers = [readerOf({ global })];
  const frame = (kind: number, content: Buffer, size = content.length) => {
    const head = Buffer.from([kind, 0, 0, 0, 0]);
    head.writeUInt32BE(size, 1);
    return Buffer.concat([head, content]);
  };
  const asked: unknown[] = [];
  let answer = frame(1, WAV);
  await serveApi(async (request, response) => {
    let body = "";
    for await (const piece of request) body += piece;
    asked.push([request.url, JSON.parse(body)]);
    response.end(answer);
  });
  expect(await problem(speak({ global }, hello, []))).toEqual(["not_agreed", null]);
  expect(asked).toEqual([]);
  expect(Buffer.from(await speak({ global }, hello, readers)).equals(WAV)).toBe(true);
  expect(asked).toEqual([["/api/relay/speak", { model: "m1", reader: READER, utterance: hello }]]);
  answer = frame(1, WAV, WAV.length + 1);
  expect((await problem(speak({ global }, hello, readers)))[0]).toBe("interrupted");
  answer = Buffer.concat([Buffer.from([2]), Buffer.from('{"code":"rate_limited"}')]);
  expect((await problem(speak({ global }, hello, readers)))[0]).toBe("rate_limited");
  // Only the admin can pay there.
  answer = Buffer.concat([Buffer.from([2]), Buffer.from('{"code":"out_of_credit"}')]);
  expect((await problem(speak({ global }, hello, readers)))[0]).toBe("shared_out_of_credit");
});

test("Gemini can decline a picture in an answer that is otherwise well", async () => {
  const drawn = { content: { parts: [{ inlineData: { data: HIDDEN.toString("base64") } }] } };
  let candidate: object = drawn;
  const address = await serve((_, response) => {
    response.end(JSON.stringify({ candidates: [candidate] }));
  });
  const target = { own: own(address, "gemini") };
  const readers = [readerOf(target)];
  const file = await makePicture(target, lamp, readers);
  expect(Buffer.from(await file.arrayBuffer()).equals(DOT)).toBe(true);
  candidate = { finishReason: "IMAGE_SAFETY" };
  expect(await problem(makePicture(target, lamp, readers))).toEqual(["refused", null]);
  candidate = { finishReason: "NO_IMAGE" };
  expect(await problem(makePicture(target, lamp, readers))).toEqual(["bad_picture", null]);
});

test("a picture comes from the user's own ComfyUI, which keeps nothing of it", async () => {
  const comfy = new FakeComfy(HIDDEN);
  const address = await serve(async (request, response) => {
    let body = "";
    for await (const piece of request) body += piece;
    const answer = comfy.answer(request.url!, body);
    response.writeHead(answer ? 200 : 404).end(answer);
  });
  comfy.listen(server!);
  const parts = await readWorkflow(WORKFLOW);
  expect(parts?.texts.map(({ label }) => label)).toEqual(["Bad: text", "Good: text"]);
  expect(await readWorkflow('{"nodes":[]}')).toBeUndefined();

  const setup = { side: 1024, steps: null, guidance: null };
  const bare = { own: { ...own(address, "comfyui"), key: null, picture_setup: setup } };
  const readers = [readerOf(bare)];
  expect(await problem(makePicture(bare, lamp, readers))).toEqual(["needs_workflow", null]);
  expect(await problem(makePicture(bare, lamp, []))).toEqual(["not_agreed", null]);
  const withFlow = (graph: string) => ({
    own: { ...bare.own, picture_setup: { ...setup, workflow: { ...parts!.guess!, graph } } },
  });
  const saves = withFlow(WORKFLOW.replace("VAEDecode", "Image Save"));
  expect(await problem(makePicture(saves, lamp, readers))).toEqual(["keeps_record", null]);
  expect(comfy.seen).toEqual([]);

  const target = withFlow(WORKFLOW);
  const file = await makePicture(target, lamp, readers);
  expect(Buffer.from(await file.arrayBuffer()).equals(DOT)).toBe(true);
  const cleaned = () => vi.waitFor(() => {
    expect(comfy.running).toBeUndefined();
    expect(comfy.history.size).toBe(0);
    expect(comfy.seen.at(-1)![0]).toBe("/api/history");
  });
  await cleaned();
  expect(comfy.seen.map(([path]) => path.split("?")[0])).toEqual([
    "/ws",
    "/api/prompt",
    "/api/history",
  ]);
  const sent = comfy.seen[1]![1] as { prompt: Record<string, { inputs: Record<string, unknown> }> };
  expect(sent.prompt["7"]!.inputs.text).toMatch(/^A lamp\n.*adult/);
  expect(sent.prompt["5"]!.inputs).toEqual({ width: 1216, height: 832 });

  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const pass = async (seconds: number) => {
    for (let second = 0; second < seconds; second++) {
      await vi.advanceTimersByTimeAsync(1_000);
      // Its requests are real and take a moment.
      await new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
    }
  };
  comfy.version = "0.3.56";
  comfy.seen.length = 0;
  expect(await problem(makePicture(target, lamp, readers))).toEqual(["too_old", null]);
  expect(comfy.seen).toEqual([]);
  comfy.version = "0.4.0";
  comfy.rename = () => crypto.randomUUID();
  expect(await problem(makePicture(target, lamp, readers))).toEqual(["too_old", null]);
  await pass(5);
  await cleaned();
  comfy.rename = (id) => id;

  comfy.mood = "breaks";
  expect(await problem(makePicture(target, lamp, readers))).toEqual(["bad_picture", null]);
  await cleaned();

  for (const mood of ["hangs", "late", "loads", "lost"] as const) {
    comfy.mood = mood;
    const stop = new AbortController();
    const waiting = makePicture(target, lamp, readers, { signal: stop.signal }).catch(String);
    await vi.waitFor(() => expect(comfy.running ?? comfy.waiting).toBeDefined());
    stop.abort("stopped");
    expect(await waiting).toBe("stopped");
    await pass(90);
    await cleaned();
  }
});

test("a picture from a model the admin offers arrives in frames", async () => {
  const frame = (data: Buffer, length = data.length) => {
    const head = Buffer.alloc(5);
    head[0] = 1;
    head.writeUInt32BE(length, 1);
    return Buffer.concat([head, data]);
  };
  let answer: Buffer[] = [];
  const seen: unknown[] = [];
  await serveApi((request, response) => {
    request.on("data", (body) => seen.push(JSON.parse(String(body))));
    const send = () => {
      const piece = answer.shift();
      if (!piece) return response.end();
      response.write(piece);
      setTimeout(send, 5);
    };
    send();
  });
  const target = { global: offered };
  const ask = () => makePicture(target, lamp, [readerOf(target)]);
  const whole = frame(HIDDEN);
  answer = [Buffer.from([0]), Buffer.from([0, 0, 1]), whole.subarray(1, 9), whole.subarray(9)];
  expect(Buffer.from(await (await ask()).arrayBuffer()).equals(DOT)).toBe(true);
  expect(seen).toEqual([{ model: "m1", reader: READER, picture: lamp }]);
  for (const [frames, expected] of [
    [[Buffer.from('\x00\x02{"code":"refused"}')], "refused"],
    [[Buffer.from("\x02{")], "interrupted"],
    [[Buffer.from([0])], "interrupted"],
    [[], "interrupted"],
    [[frame(HIDDEN, HIDDEN.length + 1)], "interrupted"],
    [[frame(Buffer.from("<html>"))], "bad_picture"],
  ] as const) {
    answer = [...frames];
    expect(await problem(ask())).toEqual([expected, null]);
  }
});

test("what goes wrong while asking a model that directs scenes is an AiError", async () => {
  let reply: [number, string] = [200, "<html>"];
  const address = await serve((_, response) => {
    response.writeHead(reply[0]).end(reply[1]);
  });
  const target = { own: own(address) };
  const asked = () => problem(decide(target, "Rain.", [{ ask: "Rain?" }], [readerOf(target)]));
  expect(await asked()).toEqual(["service_failed", null]);
  reply = [501, '{"error":"not a decision model"}'];
  expect(await asked()).toEqual(["service_failed", "not a decision model"]);
  server?.close();

  const theirs = { global: offered };
  await serveApi((_, response) => response.end('{"type":"failed","code":"timed_out"}'));
  expect(
    await problem(decide(theirs, "Rain.", [{ ask: "Rain?" }], [readerOf(theirs)])),
  ).toEqual(["timed_out", null]);
});

test.each([
  ["openai_compatible", "ollama", "Wet boots off"],
  ["anthropic", "anthropic", "Hello! 🍞"],
  ["gemini", "gemini", "Good evening."],
] as const)("streams from a user's own %s service", async (kind, name, text) => {
  const address = await serve((_, response) => {
    // Cut in the middle of whatever stands there.
    const reply = recorded(name);
    response.write(reply.subarray(0, 700));
    setTimeout(() => response.end(reply.subarray(700)), 20);
  });
  const events = await collect(ask({ own: own(address, kind) }));
  expect(said(events)).toBe(text);
  expect(events.at(-1)?.type).toBe("done");
});

test("passes tool calls on", async () => {
  const address = await serve((_, response) => response.end(recorded("ollama-tools")));
  const events = await collect(ask({ own: own(address) }));
  const calls = events.filter((event) => event.type === "tool_call");
  expect(calls.map((call) => call.arguments)).toEqual(['{"text":"tea"}', '{"text":"rain"}']);
});

test("explains what went wrong with a user's own service", async () => {
  const refuse = await serve((request, response) => {
    if (request.url?.startsWith("/moved")) {
      response.writeHead(307, { location: "/elsewhere" }).end();
    } else if (request.url?.startsWith("/cut")) {
      response.end(recorded("ollama").subarray(0, 300));
    } else {
      response.writeHead(400).end('{"error":{"message":"no such setting"}}');
    }
  });
  const failure = (address: string) =>
    problem((async () => collect(ask({ own: own(address) })))());
  expect(await failure(refuse)).toEqual(["service_failed", "no such setting"]);
  expect(await failure(`${refuse}/moved`)).toEqual(["local_silent", null]);
  expect(await failure(`${refuse}/cut`)).toEqual(["service_failed", null]);
  expect(await failure("http://127.0.0.1:9")).toEqual(["local_silent", null]);
  expect(await failure("https://nowhere.invalid/v1")).toEqual(["unreachable", null]);
  for (const address of ["", "openrouter.ai/api/v1", "javascript:alert(1)//"]) {
    expect(await failure(address)).toEqual(["bad_address", null]);
  }
});

test("a reply is over with its last word, also if the service stays on the line", async () => {
  const address = await serve((_, response) => {
    response.write('data: {"choices":[{"delta":{"content":"Yes."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  const events = await collect(ask({ own: own(address) }));
  expect(events.at(-1)).toEqual({ type: "done", reason: "stop" });
});

test("gives up on a service that falls silent", async () => {
  let sent = "";
  let arrived = () => {};
  const address = await serve((_, response) => {
    response.flushHeaders();
    if (sent) response.write(sent);
    arrived();
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const word = 'data: {"choices":[{"delta":{"content":"rain"}}]}\n\n';
  for (const [text, seconds] of [
    ["", 300],
    [": still here\n\n", 300],
    [word, 60],
  ] as const) {
    sent = text;
    const asked = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    let over = false;
    const failure = problem(collect(ask({ own: own(address) }))).finally(() => {
      over = true;
    });
    await asked;
    // Real time for what was sent to get here.
    const settle = () => new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
    for (let turn = 0; turn < 50; turn += 1) await settle();
    vi.advanceTimersByTime((seconds - 1) * 1000);
    await settle();
    expect(over).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(await failure).toEqual(["silent", null]);
  }
});

test("gives up on a service that never ends", async () => {
  let response: ServerResponse | undefined;
  const address = await serve((_, answer) => {
    answer.write(": still here\n\n");
    response = answer;
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const settle = async () => {
    for (let turn = 0; turn < 100; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  for (const work of [
    () => collect(ask({ own: own(address) })),
    () => listOwnModels(own(address)),
  ]) {
    response = undefined;
    const failure = problem(work());
    while (!response) await settle();
    // Each time a little before the service counts as silent.
    for (let minutes = 0; minutes < 16; minutes += 4) {
      await settle();
      vi.advanceTimersByTime(4 * 60_000);
      (response as ServerResponse).write(": still here\n\n");
    }
    expect(await failure).toEqual(["timed_out", null]);
  }
});

test("reads no more than it has to from a service", async () => {
  let sent = 0;
  const address = await serve((request, response) => {
    sent = 0;
    response.writeHead(request.method === "GET" ? 200 : 429);
    const more = () => {
      while (!response.destroyed && response.write(Buffer.alloc(1 << 20, "x"))) sent += 1;
    };
    response.on("drain", more);
    more();
  });
  expect(await problem(collect(ask({ own: own(address) })))).toEqual(["rate_limited", null]);
  expect(sent).toBeLessThan(40);
  expect(await problem(listOwnModels(own(address)))).toEqual(["service_failed", null]);
  expect(sent).toBeLessThan(40);
});

test("what cannot be sent is an error like any other", async () => {
  const target = { own: own("http://localhost:1") };
  const half = { messages: [{ role: "user" as const, content: "\ud83c" }], params: {} };
  const reply = stream(target, half, [readerOf(target)]);
  expect(await problem(collect(reply))).toEqual(["bad_input", null]);
  const kind = "other" as ProviderKind;
  expect(await problem(accepts({ own: own("http://localhost:1", kind) }))).toEqual(["bad_input", null]);
});

test("a refusal is an error and not a reply", async () => {
  const address = await serve((_, response) => {
    response.end('data: {"choices":[{"delta":{"refusal":"No."},"finish_reason":"stop"}]}\n\n');
  });
  expect(await problem(collect(ask({ own: own(address) })))).toEqual(["refused", null]);
});

test("sends nothing to a service that may not read the roleplay", async () => {
  let calls = 0;
  await serveApi((_, response) => {
    calls += 1;
    response.end();
  });
  const mine = { own: own("http://localhost:11434/v1") };
  expect(readerOf(mine)).toEqual({ own: OWN });
  for (const target of [mine, { global: offered }]) {
    for (const readers of [[], [{ own: READER }, { global: OWN }]]) {
      expect(await problem(collect(stream(target, chat, readers)))).toEqual(["not_agreed", null]);
    }
  }
  expect(calls).toBe(0);
});

test("a model from the server cannot pass for the user's own service", async () => {
  const target = { global: { ...offered, reader: OWN } };
  const allowed = [readerOf({ own: own("http://localhost:1") })];
  expect(await problem(collect(stream(target, chat, allowed)))).toEqual(["not_agreed", null]);
});

test.each([
  "https:/openrouter.ai/api/v1",
  "https:openrouter.ai/api/v1",
  " https://openrouter.ai\\api\\v1",
  "https://openrouter%2Eai/api/v1",
])("OpenRouter is asked to keep nothing at %s", async (address) => {
  const sent = vi.fn(async (_url: string, _options: RequestInit) => new Response(recorded("ollama")));
  vi.stubGlobal("fetch", sent);
  await collect(ask({ own: own(address) }));
  const [url, options] = sent.mock.calls[0]!;
  expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
  expect(JSON.parse(String(options.body)).provider).toMatchObject({ zdr: true });
});

test("a service that finds nobody who keeps nothing is not asked again without that", async () => {
  const refusal = { error: { message: "No providers are available.", type: "not_found_error" } };
  const sent = vi.fn(
    async (_url: string, _options: RequestInit) =>
      new Response(JSON.stringify(refusal), { status: 404 }),
  );
  vi.stubGlobal("fetch", sent);
  const target = { own: own("https://api.redpill.ai/v1") };
  expect(await problem(collect(ask(target)))).toEqual([
    "service_failed",
    "No providers are available.",
  ]);
  expect(sent).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String(sent.mock.calls[0]![1].body));
  expect(body.provider).toEqual({ aci_verified: true, zdr: true });
});

test("nothing is sent where the wish to keep nothing is not heard", async () => {
  const sent = vi.fn();
  vi.stubGlobal("fetch", sent);
  const picture = { description: "A lamp", unwanted: "", shape: "square", intimate: false } as const;
  const hosts = ["api.redpill.ai", "api.nano-gpt.com/api", "wise.hemmingway.io"];
  for (const address of hosts.map((host) => `https://${host}`)) {
    const other = own(address, "anthropic");
    expect(await problem(collect(ask({ own: other })))).toEqual(["keeps_text", null]);
    expect(await problem(listOwnModels(other))).toEqual(["wrong_language", null]);
    expect(listens("anthropic", address)).toBe(false);
    const mine = { own: own(`${address}/v1`) };
    const making = makePicture(mine, picture, [readerOf(mine)]);
    expect(await problem(making)).toEqual(["keeps_text", null]);
    expect(purposesAt("openai_compatible", `${address}/v1`)).toEqual(["chat", "decisions"]);
  }
  const memory = { own: { ...own("https://api.nano-gpt.com/api/v1"), model: "a/b:memory" } };
  expect(await problem(collect(ask(memory)))).toEqual(["keeps_text", null]);
  const search = { own: { ...own("https://openrouter.ai/api/v1"), model: "a/b:online" } };
  expect(await problem(collect(ask(search)))).toEqual(["keeps_text", null]);
  const passedOn = { own: { ...own("https://attested.lebrel.ai/v1"), model: "a/b" } };
  expect(await problem(collect(ask(passedOn)))).toEqual(["keeps_text", null]);
  expect(sent).not.toHaveBeenCalled();
  expect(purposesAt("openai_compatible", "https://notredpill.ai/v1")).toContain("pictures");
});

test("the page may contact every service it suggests", () => {
  const policy = readFileSync("../server/src/security.rs", "utf8").split("#[cfg(test)]")[0]!;
  for (const { base_url, local } of PRESETS) {
    if (!local) expect(policy).toContain(originOf(base_url)!);
  }
  const suggested = new Set(PRESETS.map(({ base_url }) => originOf(base_url)));
  for (const origin of Object.keys({ ...SAYS, ...KEEPS_NOTHING })) {
    expect(suggested).toContain(origin);
  }
});

test("Maple is reached only through a program on this computer, and counts as elsewhere", async () => {
  const policy = readFileSync("../server/src/security.rs", "utf8").split("#[cfg(test)]")[0]!;
  expect(policy).not.toMatch(/maple/i);
  const sent = vi.fn();
  vi.stubGlobal("fetch", sent);
  const maple = (address: string) => ({ ...own(address), through: "maple" as const });
  for (const address of ["http://maple-proxy:8080/v1", "https://192.168.1.5/v1"]) {
    const target = { own: maple(address) };
    expect(await problem(listOwnModels(target.own))).toEqual(["helper_elsewhere", null]);
    expect(await problem(collect(ask(target)))).toEqual(["helper_elsewhere", null]);
  }
  expect(sent).not.toHaveBeenCalled();
  expect(staysHere(maple("http://127.0.0.1:8080/v1"))).toBe(false);
  expect(staysHere(own("http://127.0.0.1:8080/v1"))).toBe(true);
});

test("InnKeeper's own address is not an AI service", async () => {
  const sent = vi.fn();
  vi.stubGlobal("fetch", sent);
  for (const [page, address] of [
    ["https://inn.example/#/services", "https://inn.example/v1"],
    ["https://inn.example/", "http://inn.example:443/v1"],
    ["http://localhost:8080/", "http://127.0.0.1:8080/v1"],
  ] as const) {
    vi.stubGlobal("location", { href: page });
    expect(await problem(listOwnModels(own(address)))).toEqual(["own_server", null]);
    expect(await problem(collect(ask({ own: own(address) })))).toEqual(["own_server", null]);
  }
  expect(sent).not.toHaveBeenCalled();
  vi.stubGlobal("location", { href: "http://localhost:8080/" });
  expect(isOurs("http://localhost:11434/v1")).toBe(false);
  expect(isOurs("https://openrouter.ai/api/v1")).toBe(false);
});

test("only this computer counts as local", () => {
  for (const address of ["http://localhost:1", "http://127.0.0.1/v1", "http://[::1]:80"]) {
    expect(isLocal(address)).toBe(true);
  }
  for (const address of ["https://127.evil.example", "https://localhost.example", "local"]) {
    expect(isLocal(address)).toBe(false);
  }
});

test("an error never carries the service's words in its message", async () => {
  expect(String(new AiError("service_failed", "Any rooms?"))).toBe("AiError: service_failed");
});

test.each(["signal", "leaving the loop"])("stopping by %s hangs up", async (how) => {
  let closed = () => {};
  const hungUp = new Promise<void>((resolve) => {
    closed = resolve;
  });
  const address = await serve((_, response) => {
    response.on("close", closed);
    response.write('data: {"choices":[{"delta":{"content":"rain"}}]}\n\n');
  });
  const stop = new AbortController();
  const events = ask({ own: own(address) }, stop.signal);
  const work = (async () => {
    for await (const _ of events) {
      if (how === "signal") stop.abort();
      else break;
    }
  })();
  if (how === "signal") await expect(work).rejects.toThrow("aborted");
  else await work;
  await hungUp;
});

test("lists the models of a service", async () => {
  const address = await serve((request, response) => {
    expect(request.headers.authorization).toBe("Bearer sk-test");
    response.end(request.url === "/v1/models" ? '{"data":[{"id":"small"}]}' : "<html>");
  });
  expect(await listOwnModels(own(`${address}/v1`))).toEqual([
    { id: "small", name: "small", purpose: "chat", context_tokens: null, tools: null, reads_scans: false },
  ]);
  expect(await problem(listOwnModels(own(address)))).toEqual(["service_failed", null]);
});

test("says which settings a model takes", async () => {
  const claude = { ...own("https://api.anthropic.com", "anthropic"), model: "claude-opus-5-6" };
  const { settings, tools } = await accepts({ own: claude });
  expect(settings.map((answer) => answer.key)).toEqual(
    (await settingsTable()).map((setting) => setting.key),
  );
  const used = settings.filter((answer) => answer.used === "yes").map((answer) => answer.key);
  expect(used).toEqual(["max_tokens", "context_tokens", "reasoning_effort", "stop"]);
  expect(tools).toBe(true);
  expect(await accepts({ global: offered })).toBe(offered.accepts);
});

test("work in the background asks for little thinking, but only where that saves", async () => {
  const sent: Record<string, unknown>[] = [];
  const address = await serve(async (request, response) => {
    let body = "";
    for await (const piece of request) body += piece;
    sent.push(JSON.parse(body) as Record<string, unknown>);
    response.end();
  });
  const claude = { ...own(address, "anthropic"), model: "claude-sonnet-5-6" };
  for (const service of [claude, own(address)]) {
    const target = { own: service };
    for (const background of ["facts", undefined] as const) {
      const asked = stream(target, { ...chat, background }, [readerOf(target)]);
      await collect(asked).catch(() => {});
    }
  }
  expect(sent.map(({ output_config }) => output_config)).toEqual([
    { effort: "low" },
    undefined,
    undefined,
    undefined,
  ]);
  expect(JSON.stringify(sent)).not.toMatch(/reasoning_effort|background/);
  // What was given is not changed.
  expect(chat.params).toEqual({ max_tokens: 300 });
});

test.each([
  ["form", true, 32_000, { no_thoughts: true }],
  ["form", false, 32_000, { reasoning_effort: "low", max_tokens: 4_300 }],
  ["facts", true, 32_000, { reasoning_effort: "low", max_tokens: 4_300 }],
  // What is asked takes 1,000 of these, as it is counted.
  ["facts", true, 3_300, { reasoning_effort: "low", max_tokens: 2_300 }],
  ["facts", true, 1_000, { reasoning_effort: "low", max_tokens: 300 }],
] as const)("for %s, a model that can skip thinking (%s) and holds %i tokens gets %o", async (background, can_skip_thinking, context, more) => {
  const sent: { params: unknown }[] = [];
  await serveApi(async (request, response) => {
    let body = "";
    for await (const piece of request) body += piece;
    sent.push(JSON.parse(body) as { params: unknown });
    response.end();
  });
  const messages = [{ role: "user" as const, content: "ä".repeat(1_500) }];
  const accepts = { ...offered.accepts, low_saves: true, thinks_first: true, can_skip_thinking };
  const target = { global: { ...offered, accepts } };
  await collect(stream(target, { ...chat, messages, background, context }, [readerOf(target)])).catch(() => {});
  expect(sent[0]?.params).toEqual({ max_tokens: 300, ...more });
});

test.each([
  ["that nobody knew to think", false, {}],
  ["that thinks although it is told not to", true, { no_thoughts: true }],
] as const)("a model %s gets room for it from the second request on", async (name, can_skip_thinking, more) => {
  const sent: { params: unknown }[] = [];
  await serveApi(async (request, response) => {
    let body = "";
    for await (const piece of request) body += piece;
    sent.push(JSON.parse(body) as { params: unknown });
    response.write('data: {"type":"reasoning","text":"Bread or soup?"}\n\n');
    response.end('data: {"type":"done","reason":"length"}\n\n');
  });
  const accepts = { ...offered.accepts, can_skip_thinking };
  const target = { global: { ...offered, id: name, accepts } };
  for (let i = 0; i < 2; i++)
    await collect(stream(target, { ...chat, background: "form", context: 32_000 }, [readerOf(target)]));
  expect(sent.map(({ params }) => params)).toEqual([
    { max_tokens: 300, ...more },
    { max_tokens: 4_300, ...more },
  ]);
});

test("streams from a model the admin offers", async () => {
  const seen: unknown[] = [];
  await serveApi((request, response) => {
    if (request.url === "/api/relay/models") {
      response.end("[]");
      return;
    }
    request.on("data", (body) => seen.push(JSON.parse(String(body))));
    const bread = Buffer.from('data: {"type":"delta","text":"🍞"}\n\n');
    response.write(": waiting\n\n");
    response.write(bread.subarray(0, 30));
    setTimeout(() => {
      response.write(bread.subarray(30));
      response.end('data: {"type":"done","reason":"stop"}\n\n');
    }, 20);
  });
  expect(await listGlobalModels()).toEqual([]);
  expect(await collect(ask({ global: offered }))).toEqual([
    { type: "delta", text: "🍞" },
    { type: "done", reason: "stop" },
  ]);
  expect(seen).toEqual([{ ...chat, model: "m1", reader: READER }]);
});

test("explains what went wrong with a global model", async () => {
  let answer: [number, string] = [200, ""];
  await serveApi((_, response) => {
    response.writeHead(answer[0]).end(answer[1]);
  });
  for (const [status, body, expected] of [
    [429, '{"code":"allowance_spent"}', ["allowance_spent", null]],
    [429, '{"code":"rate_limited"}', ["slow_down", null]],
    [401, '{"code":"unauthorized"}', ["signed_out", null]],
    [404, '{"code":"not_found"}', ["model_gone", null]],
    [409, '{"code":"conflict"}', ["model_moved", null]],
    [502, "<html>", ["service_failed", null]],
    [200, 'data: {"type":"delta","text":"Come"}\n\n', ["interrupted", null]],
    [200, "data: Any rooms?\n\n", ["interrupted", null]],
    [
      200,
      'data: {"type":"error","code":"rate_limited","detail":"slow down"}\n\n',
      ["rate_limited", "slow down"],
    ],
    // The person who writes can do nothing about these.
    [
      200,
      'data: {"type":"error","code":"out_of_credit","detail":null}\n\n',
      ["shared_out_of_credit", null],
    ],
    [
      200,
      'data: {"type":"error","code":"bad_credentials","detail":null}\n\n',
      ["shared_no_access", null],
    ],
    [
      200,
      'data: {"type":"error","code":"unreachable","detail":null}\n\n',
      ["shared_unreachable", null],
    ],
    [
      200,
      'data: {"type":"error","code":"not_allowed","detail":null}\n\n',
      ["shared_no_access", null],
    ],
  ] as const) {
    answer = [status, body];
    expect(await problem(collect(ask({ global: offered })))).toEqual(expected);
  }
});

test("a model that wants money is not asked again by itself, and is named", async () => {
  let status = 402;
  const address = await serve((_, response) => {
    if (status !== 200) return void response.writeHead(status).end();
    response.end('data: {"choices":[{"delta":{"content":"Aye"},"finish_reason":"stop"}]}\n\n');
  });
  const target = { own: { ...own(address), model: "a$&b" } };
  const other = { own: { ...own(address), model: "small" } };
  const tell = () => collect(stream(target, chat, [readerOf(target)]));
  const thrown = await tell().catch((error: unknown) => error as AiError);
  expect(explain(thrown as AiError)).toContain("before “a$&b” can answer");
  expect(explain("out_of_credit")).toContain("before this model can answer");
  expect(() => checkWorks(target)).toThrow("out_of_credit");
  // The plan may hold another model there.
  expect(() => checkWorks(other)).not.toThrow();
  askAgain();
  expect(() => checkWorks(target)).not.toThrow();
  for (const [next, problem] of [
    [403, "not_allowed"],
    [401, "bad_credentials"],
  ] as const) {
    status = next;
    await expect(tell()).rejects.toThrow(problem);
    expect(() => checkWorks(target)).toThrow(problem);
  }
  // Whatever a person asks for is sent, and an answer settles it.
  status = 200;
  await tell();
  expect(() => checkWorks(target)).not.toThrow();
  status = 500;
  await expect(tell()).rejects.toThrow("service_failed");
  expect(() => checkWorks(target)).not.toThrow();
});

/** A piece of a tool call, as services in the OpenAI format send it. */
const toolPiece = (index: number, name: string, text: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index, id: name, function: { name, arguments: text } }] } }] })}\n\n`;

test("whatever ends a reply too early, the calls that were whole come out first", async () => {
  let end = (_: ServerResponse) => {};
  const address = await serve((_, response) => {
    response.write(toolPiece(0, "a", "{}") + toolPiece(1, "b", "{}") + toolPiece(2, "c", '{"n'));
    end(response);
  });
  const names: string[] = [];
  const read = async (signal?: AbortSignal) => {
    names.length = 0;
    const chat = { messages: [], params: {}, tools: [] } as unknown as Parameters<typeof stream>[1];
    for await (const event of stream({ own: own(address) }, chat, [{ own: own(address).id }], signal)) {
      if (event.type === "tool_call") names.push(event.name);
    }
  };
  end = (response) => setTimeout(() => response.destroy(), 20);
  expect(await problem(read())).toEqual(["interrupted", null]);
  expect(names).toEqual(["a", "b"]);

  const stop = new AbortController();
  end = () => setTimeout(() => stop.abort(), 50);
  await expect(read(stop.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(names).toEqual(["a", "b"]);
});

test("our own server counts as gone after 45 seconds without a word", async () => {
  let answer: ServerResponse | undefined;
  await serveApi((_, response) => {
    response.write(": waiting\n\n");
    answer = response;
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const settle = async () => {
    for (let turn = 0; turn < 100; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  let over = false;
  const failure = problem(collect(ask({ global: offered }))).finally(() => (over = true));
  while (!answer) await settle();
  // A sign of life is enough, for as long as it takes.
  for (let quarter = 0; quarter < 8; quarter += 1) {
    await settle();
    vi.advanceTimersByTime(40_000);
    answer.write(": waiting\n\n");
  }
  await settle();
  expect(over).toBe(false);
  vi.advanceTimersByTime(44_000);
  await settle();
  expect(over).toBe(false);
  vi.advanceTimersByTime(1_000);
  expect(await failure).toEqual(["interrupted", null]);
});

test("a line on which nothing has come yet is not given up", async () => {
  let answer: ServerResponse | undefined;
  await serveApi((_, response) => {
    response.flushHeaders();
    answer = response;
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const settle = async () => {
    for (let turn = 0; turn < 100; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  const reply = collect(ask({ global: offered }));
  while (!answer) await settle();
  await settle();
  vi.advanceTimersByTime(10 * 60_000);
  await settle();
  // The proxy lets go of all of it at once.
  answer.end(': waiting\n\ndata: {"type":"delta","text":"Late."}\n\ndata: {"type":"done","reason":"stop"}\n\n');
  expect(said(await reply)).toBe("Late.");
});
