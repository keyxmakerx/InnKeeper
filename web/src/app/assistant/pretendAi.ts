import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { ChatMessage } from "../../protocol/ChatMessage";
import type { Choice } from "../ai/mine.svelte";

export interface Asked {
  messages: ChatMessage[];
  tools?: unknown[];
  max_tokens?: number;
  reasoning_effort?: string;
}

/** What the pretend AI does next: say something, or call tools. */
export type Move = string | { [tool: string]: object } | { status: number; body: string };

/** An AI service on this computer that does whatever the test wants. */
export class PretendAi {
  readonly asked: Asked[] = [];
  moves: Move[] = [];
  /** Happens while an answer is on its way. */
  meanwhile: () => Promise<void> = async () => {};
  /** What it thinks before each answer. */
  thoughts = "";
  /** Happens between its thoughts and the answer. */
  afterThoughts: () => Promise<void> = async () => {};
  /** Happens after all of its calls but the last have arrived, and before the end. */
  beforeEnd: () => Promise<void> = async () => {};
  /** Why its words end. */
  ends: "stop" | "length" | "content_filter" = "stop";
  /** What becomes of an answer after all of its move but the last call or word. */
  breaks: "" | "off" | "silent" | "half" | "refusal" = "";
  /** How many of its answers run out of room in the middle of a last draft. */
  halves = 0;
  private constructor(private readonly server: Server) {}

  static async start(): Promise<PretendAi> {
    const server = createServer(async (request, response) => {
      response.setHeader("access-control-allow-origin", request.headers.origin ?? "*");
      if (request.method === "OPTIONS") {
        const wanted = request.headers["access-control-request-headers"] ?? "";
        response.setHeader("access-control-allow-headers", wanted).writeHead(204).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      // Taken back before anything of it arrived.
      if (!chunks.length) return void response.destroy();
      ai.asked.push(JSON.parse(Buffer.concat(chunks).toString()) as Asked);
      await ai.meanwhile();
      const move = ai.moves.shift() ?? "Done.";
      if (typeof move === "object" && "status" in move) {
        response.writeHead(move.status as number).end(move.body);
        return;
      }
      const send = (delta: object, finish_reason: string | null = null) =>
        response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
      const half = (index: number) => send({ tool_calls: [{ index, id: "half", function: { name: "draft", arguments: '{"kind":"char' } }] });
      if (ai.thoughts) send({ reasoning_content: ai.thoughts });
      await ai.afterThoughts();
      // A slow machine takes a while to read what came before.
      const cut = () => {
        if (ai.breaks === "off") setTimeout(() => response.destroy(), 500);
      };
      if (typeof move === "string") {
        send({ content: move });
        if (ai.breaks) return cut();
        if (ai.halves > 0) half(0);
        send({}, ai.halves-- > 0 ? "length" : ai.ends);
      } else {
        const tool_calls = Object.entries(move).map(([name, wanted], index) => ({
          index,
          id: `call-${ai.asked.length}-${index}`,
          type: "function",
          // A move may call one tool twice, as `read` and `read#2`.
          function: { name: name.split("#")[0], arguments: JSON.stringify(wanted) },
        }));
        for (const one of tool_calls) send({ tool_calls: [one] });
        await ai.beforeEnd();
        if (ai.halves > 0) half(tool_calls.length);
        if (ai.breaks) {
          half(tool_calls.length);
          if (ai.breaks === "refusal") send({ refusal: "No." });
          if (ai.breaks !== "half") return cut();
        }
        send({}, ai.halves-- > 0 ? "length" : ai.ends === "stop" ? "tool_calls" : ai.ends);
      }
      response.end("data: [DONE]\n\n");
    });
    const ai: PretendAi = new PretendAi(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return ai;
  }

  stop(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  /** Everything it was ever sent, as one text. */
  get sent(): string {
    return JSON.stringify(this.asked);
  }

  /** What the last tool calls gave back. */
  get results(): Record<string, unknown>[] {
    const { messages } = this.asked.at(-1)!;
    const last = messages.findLastIndex(({ role }) => role !== "tool");
    return messages.slice(last + 1).map(({ content }) => JSON.parse(content));
  }

  get address(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }

  choice(id: string, name = "The Attic", context_tokens: number | null = 100_000): Choice {
    return {
      ref: { service: { own: id }, model: "small" },
      target: {
        own: {
          id,
          kind: "openai_compatible",
          base_url: this.address,
          key: null,
          model: "small",
          no_retention: true,
        },
      },
      name: "Small One",
      service: name,
      context_tokens,
    };
  }
}
