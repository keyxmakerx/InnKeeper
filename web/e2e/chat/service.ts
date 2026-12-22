import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface Asked {
  model: string;
  max_tokens?: number;
  messages: { role: string; content: string }[];
}

/** How the pretend service treats one request. */
type Answer = (response: ServerResponse, asked: Asked) => void | Promise<void>;

const piece = (content: string, finish_reason: string | null = null) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason }] })}\n\n`;

/** Says all of it. */
export const say =
  (...words: string[]): Answer =>
  (response) => {
    for (const word of words) response.write(piece(word));
    response.write(piece("", "stop"));
    response.end("data: [DONE]\n\n");
  };

/** Begins, and then says no more until the page hangs up. */
export const begin =
  (words: string): Answer =>
  (response) =>
    void response.write(piece(words));

export const silence: Answer = (response) => response.flushHeaders();

export const breakOff =
  (words: string): Answer =>
  (response) => {
    response.write(piece(words), () => setTimeout(() => response.destroy(), 50));
  };

export const refuse: Answer = (response) => {
  response.write(piece("I would rather "));
  response.write(piece("", "content_filter"));
  response.end("data: [DONE]\n\n");
};

export const fail: Answer = (response) => {
  response.writeHead(500, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: { message: "the kettle is broken" } }));
};

/** An AI service on this computer that says what the test tells it to. */
export class PretendService {
  readonly asked: Asked[] = [];
  /** One for each request to come. After the last, it nods. */
  answers: Answer[] = [];
  /** What the Ledger asked, and the changes it is told, one list for each request. */
  readonly read: Asked[] = [];
  changes: object[][] = [];
  /** The small questions who is next. They get no usable answer. */
  readonly questions: Asked[] = [];
  private constructor(private readonly server: Server) {}

  static async start(): Promise<PretendService> {
    const server = createServer((request, response) => {
      response.setHeader("access-control-allow-origin", "*");
      response.setHeader("access-control-allow-headers", "*, authorization, content-type");
      if (request.method === "OPTIONS") return void response.writeHead(204).end();
      let body = "";
      request.on("data", (part: Buffer) => (body += part.toString()));
      request.on("end", () => {
        const asked = JSON.parse(body) as Asked;
        if (asked.max_tokens === 1000) {
          service.read.push(asked);
          const changes = service.changes.shift() ?? [];
          return void say(JSON.stringify({ changes }))(response, asked);
        }
        if (asked.max_tokens === 500) {
          service.questions.push(asked);
          return void say("Who knows?")(response, asked);
        }
        service.asked.push(asked);
        void (service.answers.shift() ?? say("She nods."))(response, asked);
      });
    });
    const service = new PretendService(server);
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    return service;
  }

  get address(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): void {
    this.server.closeAllConnections();
    this.server.close();
  }
}
