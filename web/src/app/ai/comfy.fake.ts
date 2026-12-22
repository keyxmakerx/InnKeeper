import { createHash } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";

/** A pretend ComfyUI for tests, with the lists the real one keeps. */
export class FakeComfy {
  /** Every request, with its body. */
  readonly seen: [string, Record<string, unknown>][] = [];
  readonly history = new Set<string>();
  running: string | undefined;
  /**
   * "late" begins when it is told to stop, and "lost" then closes the socket. Both
   * first end a step of three seconds. "loads" takes 70 seconds.
   */
  mood: "works" | "breaks" | "hangs" | "late" | "loads" | "lost" = "works";
  waiting: string | undefined;
  version = "0.3.57";
  /** What it calls a job. */
  rename = (id: string) => id;
  private socket: Duplex | undefined;

  constructor(
    private readonly picture: Buffer,
    /** Whether pages from this address may open a socket. */
    private readonly allows: (origin: string | undefined) => boolean = () => true,
  ) {}

  /** Answers the socket's side of `server`. Requests go to `answer`. */
  listen(server: Server): void {
    server.on("upgrade", (request: IncomingMessage, socket: Duplex) => {
      if (!this.allows(request.headers.origin)) return void socket.destroy();
      const accept = createHash("sha1")
        .update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest("base64");
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
      // A closed page or a finished job ends it, sometimes in the middle.
      socket.on("error", () => {});
      this.seen.push([request.url ?? "", {}]);
      this.socket = socket;
      this.say("status", {});
    });
  }

  /** The body of the answer, or nothing for a path it does not know. */
  answer(path: string, text: string): string | undefined {
    if (path === "/api/system_stats") {
      return JSON.stringify({ system: { comfyui_version: this.version } });
    }
    const names = ["prompt", "queue", "interrupt", "history", "free"].map((name) => `/api/${name}`);
    if (!names.includes(path)) return undefined;
    const body = JSON.parse(text) as Record<string, unknown>;
    this.seen.push([path, body]);
    if (path === "/api/prompt") {
      const id = this.rename(body.prompt_id as string);
      this.run({ ...body, prompt_id: id });
      return JSON.stringify({ prompt_id: id });
    }
    if (path === "/api/queue" && this.waiting) this.begin(this.waiting);
    if (path === "/api/interrupt" && body.prompt_id === this.running) {
      if (this.mood === "lost") this.socket?.destroy();
      if (this.mood === "hangs") this.end();
      else setTimeout(() => this.end(), this.mood === "loads" ? 70_000 : 3_000);
    }
    if (path === "/api/history") for (const id of body.delete as string[]) this.history.delete(id);
    return "{}";
  }

  private begin(id: string): void {
    this.waiting = undefined;
    this.running = id;
    this.executing("3");
  }

  private run(body: { prompt_id: string }): void {
    if (this.mood === "late") return void (this.waiting = body.prompt_id);
    this.begin(body.prompt_id);
    this.send(2, Buffer.concat([Buffer.from([0, 0, 0, 1, 0, 0, 0, 2]), this.picture, Buffer.from("preview")]));
    if (["hangs", "loads", "lost"].includes(this.mood)) return;
    if (this.mood === "breaks") this.say("execution_error", { prompt_id: this.running, body });
    else {
      this.executing("9");
      this.send(2, Buffer.concat([Buffer.from([0, 0, 0, 1, 0, 0, 0, 2]), this.picture]));
    }
    this.end();
  }

  private end(): void {
    this.executing(null);
    this.history.add(this.running!);
    this.running = undefined;
  }

  private executing(node: string | null): void {
    this.say("executing", { node, prompt_id: this.running });
  }

  private say(type: string, data: unknown): void {
    this.send(1, Buffer.from(JSON.stringify({ type, data })));
  }

  private send(kind: 1 | 2, data: Buffer): void {
    const head = Buffer.alloc(data.length < 126 ? 2 : 4);
    head[0] = 0x80 | kind;
    head[1] = Math.min(data.length, 126);
    if (data.length >= 126) head.writeUInt16BE(data.length, 2);
    this.socket?.write(Buffer.concat([head, data]));
  }
}

/** As ComfyUI exports one for its API. */
export const WORKFLOW = JSON.stringify({
  "3": {
    class_type: "KSampler",
    _meta: { title: "Sampler" },
    inputs: { seed: 5, positive: ["7", 0], negative: ["6", 0], latent_image: ["5", 0] },
  },
  "5": { class_type: "EmptyLatentImage", inputs: { width: 512, height: 512 } },
  "6": { class_type: "CLIPTextEncode", _meta: { title: "Bad" }, inputs: { text: "blur" } },
  "7": { class_type: "CLIPTextEncode", _meta: { title: "Good" }, inputs: { text: "a cat" } },
  "8": { class_type: "VAEDecode", inputs: { samples: ["3", 0] } },
  "9": { class_type: "SaveImage", inputs: { images: ["8", 0], filename_prefix: "x" } },
});
