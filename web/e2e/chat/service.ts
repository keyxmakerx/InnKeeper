import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface Asked {
  model: string;
  max_tokens?: number;
  temperature?: number;
  messages: { role: string; content: string }[];
}

interface Decision {
  instructions: string;
  criteria?: Record<string, unknown>;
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

/** Uses one of the tools that it was offered. */
export const call =
  (name: string, wanted: object): Answer =>
  (response) => {
    const tool = { index: 0, id: `call-${name}`, type: "function", function: { name, arguments: JSON.stringify(wanted) } };
    for (const choice of [{ delta: { tool_calls: [tool] } }, { delta: {}, finish_reason: "tool_calls" }]) {
      response.write(`data: ${JSON.stringify({ choices: [{ index: 0, ...choice }] })}\n\n`);
    }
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
  /** What memory asked, and what it is told to remember, one for each request. */
  readonly remembering: Asked[] = [];
  finds: object[][] = [];
  /** The small questions who is next. They get no usable answer. */
  readonly questions: Asked[] = [];
  /** What the scene director was asked, and who it says is next, by name. */
  readonly directing: { state: unknown; questions: Record<string, Decision> }[] = [];
  directions: string[] = [];
  /** The descriptions it was asked to paint, and the PNG that it always makes. */
  readonly painted: string[] = [];
  picture = "";
  private constructor(private readonly server: Server) {}

  static async start(): Promise<PretendService> {
    const server = createServer((request, response) => {
      response.setHeader("access-control-allow-origin", "*");
      response.setHeader("access-control-allow-headers", "*, authorization, content-type");
      if (request.method === "OPTIONS") return void response.writeHead(204).end();
      let body = "";
      request.on("data", (part: Buffer) => (body += part.toString()));
      request.on("end", () => {
        if (request.url === "/v1/models") {
          return void response.end(JSON.stringify({ data: [{ id: "small-lantern" }] }));
        }
        if (request.url === "/v1/systemone") return void service.decide(body, response);
        if (request.url === "/v1/images/generations") {
          service.painted.push((JSON.parse(body) as { prompt: string }).prompt);
          return void response.end(JSON.stringify({ data: [{ b64_json: service.picture }] }));
        }
        const asked = JSON.parse(body) as Asked;
        if (asked.max_tokens === 1000) {
          service.read.push(asked);
          const changes = service.changes.shift() ?? [];
          return void say(JSON.stringify({ changes }))(response, asked);
        }
        if (asked.max_tokens === 2000) {
          service.remembering.push(asked);
          const found = { scenes: [{ text: "They talked by the fire." }], memories: service.finds.shift() ?? [] };
          return void say(JSON.stringify(found))(response, asked);
        }
        if (asked.max_tokens === 1200) {
          return void say("A low room by lamp light, with snow on the floor.")(response, asked);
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

  /** Picks the same name wherever it can be picked, and says no to the rest. */
  private decide(body: string, response: ServerResponse): void {
    const asked = JSON.parse(body) as PretendService["directing"][number];
    this.directing.push(asked);
    const name = this.directions.shift();
    const answers = Object.entries(asked.questions).map(([question, { criteria }]) => {
      if (!criteria) return [question, { noul: 0.02 }];
      const options = Object.keys(criteria);
      const likely = (option: string) => (option === name ? 0.9 : 0.1 / options.length);
      const probabilities = options.map((option) => [option, likely(option)]);
      return [question, { probabilities: Object.fromEntries(probabilities) as object }];
    });
    response.end(JSON.stringify({ answers: Object.fromEntries(answers) as object }));
  }

  get address(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): void {
    this.server.closeAllConnections();
    this.server.close();
  }
}
