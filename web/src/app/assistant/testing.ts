import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { newPiece } from "../../engine";
import type { ChatMessage } from "../../protocol/ChatMessage";
import type { Collection } from "../../protocol/Collection";
import type { Piece } from "../../protocol/Piece";
import type { Reader } from "../../protocol/Reader";
import type { Section } from "../../protocol/Section";
import type { Choice, ModelRef, Models } from "../ai/mine.svelte";
import type { Change, Data, Draft, Item } from "../data";

/** The parts of `Data` that the assistant uses, without a server or locks. */
export class Store {
  problem: string | null = null;
  private readonly items = new Map<string, Item>();
  private readonly listeners = new Set<(changes: Change[]) => void>();

  put(collection: Collection, content: { id: string }, parent: string | null = null): void {
    const { id } = content;
    this.items.set(id, { id, collection, parent, synced: true, state: "open", content });
    this.tell([{ id, collection, parent }]);
  }
  close(): void {
    this.problem = "closed";
    this.items.clear();
    this.tell([]);
  }
  get = async (id: string) => this.items.get(id);
  list = async (collection: Collection, parent: string | null = null) =>
    [...this.items.values()].filter((one) => one.collection === collection && one.parent === parent);
  save = async ({ id, collection, parent, content }: Draft) => {
    this.put(collection, { ...(content as object), id: id! }, parent ?? null);
    return id!;
  };
  subscribe = (listener: (changes: Change[]) => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private tell(changes: Change[]): void {
    for (const listener of this.listeners) listener(changes);
  }
  get data(): Data {
    return this as unknown as Data;
  }
}

export const section = (title: string, text: string, reader: Reader = "everyone"): Section => ({
  id: crypto.randomUUID(),
  title,
  text,
  reader,
  locked: false,
  place: null,
});

export const person = (name: string, part: Partial<Piece> = {}): Piece => ({
  ...newPiece({ built_in: "person" }, []),
  name,
  ...part,
});

export interface Asked {
  messages: ChatMessage[];
  tools?: unknown[];
}

/** What the pretend AI does next: say something, or call tools. */
export type Move = string | { [tool: string]: object } | { status: number; body: string };

/** An AI service on this computer that does whatever the test wants. */
export class PretendAi {
  readonly asked: Asked[] = [];
  moves: Move[] = [];
  private constructor(private readonly server: Server) {}

  static async start(): Promise<PretendAi> {
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      ai.asked.push(JSON.parse(Buffer.concat(chunks).toString()) as Asked);
      const move = ai.moves.shift() ?? "Done.";
      if (typeof move === "object" && "status" in move) {
        response.writeHead(move.status as number).end(move.body);
        return;
      }
      const send = (delta: object, finish_reason: string | null = null) =>
        response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
      if (typeof move === "string") {
        send({ content: move });
        send({}, "stop");
      } else {
        const tool_calls = Object.entries(move).map(([name, wanted], index) => ({
          index,
          id: `call-${ai.asked.length}-${index}`,
          type: "function",
          // A move may call one tool twice, as `read` and `read#2`.
          function: { name: name.split("#")[0], arguments: JSON.stringify(wanted) },
        }));
        send({ tool_calls });
        send({}, "tool_calls");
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

  choice(id: string, name = "The Attic", context_tokens: number | null = 100_000): Choice {
    const { port } = this.server.address() as AddressInfo;
    return {
      ref: { service: { own: id }, model: "small" },
      target: {
        own: {
          id,
          kind: "openai_compatible",
          base_url: `http://127.0.0.1:${port}/v1`,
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

export const modelsOf = (choices: Choice[]): Models =>
  ({
    choices,
    default: choices[0]?.ref ?? null,
    find: (ref: ModelRef) => choices.find((one) => JSON.stringify(one.ref) === JSON.stringify(ref)),
  }) as unknown as Models;
