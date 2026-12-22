import type { Picture } from "../../protocol/Picture";
import type { PictureJob } from "../../wasm/inn_wasm";
import { core } from "./core";
import { call, openSocket, readable, send, sendLast } from "./direct";
import { AiError } from "./problem";

/** Previews and progress come as well. The same limit as on our server. */
const MAX_BYTES = 64 * 1024 * 1024;
/** It stops between two steps, which can take long on a small computer. */
const STOPPING = 60_000;
/** For a job that has not begun, and may just do so. */
const BEGINNING = 2_000;
/** Between two attempts, when the job may or may not be over. */
const AGAIN = 15_000;
const TIDYING = 10_000;

/**
 * One picture from the user's own ComfyUI. It has no sign-in and lists its jobs
 * with their descriptions, so a job is deleted there however it ends.
 */
export async function comfyPicture(
  service: string,
  picture: Picture,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const { PictureJob } = await core();
  const [seed] = crypto.getRandomValues(new Uint32Array(1));
  const [id, client] = [crypto.randomUUID(), crypto.randomUUID()];
  const wish = JSON.stringify(picture);
  const job = readable(() => new PictureJob(service, wish, id, client, seed!));
  let run: Run | undefined;
  try {
    // Before the job, or the picture could come while nobody listens.
    run = new Run(job, await openSocket(job.socket(), signal));
    await call(job.start(), signal);
    await Promise.race([run.ended, aborted(signal)]);
    if (!run.file) throw new AiError(run.over ? "bad_picture" : "service_failed");
    return run.file;
  } finally {
    // The picture need not wait for this.
    if (run) void run.tidy();
    else job.free();
  }
}

class Run {
  file: Uint8Array | undefined;
  /** The job is over, and stands in the history. */
  over = false;
  /** Then, or when the socket closes. */
  readonly ended: Promise<void>;
  /** As far as anybody can tell. */
  private began = false;
  private lost = false;
  private left = MAX_BYTES;

  constructor(
    private readonly job: PictureJob,
    private readonly socket: WebSocket,
  ) {
    this.ended = new Promise((resolve) => {
      socket.onclose = () => {
        this.began = this.lost = true;
        resolve();
      };
      socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
        this.left -= typeof data === "string" ? data.length : data.byteLength;
        if (this.left < 0) return socket.close();
        // The first, if the workflow makes several.
        if (typeof data !== "string") this.file ??= job.see(new Uint8Array(data));
        else {
          const heard = job.hear(data);
          this.began ||= heard > 0;
          this.over ||= heard === 2;
        }
        if (this.over) resolve();
      };
    });
    globalThis.addEventListener?.("pagehide", this.leave);
  }

  /** The last chance before the page is gone. */
  private readonly leave = () => {
    for (const request of [...this.job.stop(), ...this.job.forget()]) sendLast(request);
  };

  private async forget(): Promise<void> {
    for (const request of this.job.forget()) await quietly(request);
  }

  async tidy(): Promise<void> {
    try {
      if (!this.over) {
        for (const request of this.job.stop()) await quietly(request);
        // It enters the history only when it is over. That it has begun can
        // become known in here, and then it gets longer.
        const start = Date.now();
        while (!this.over && Date.now() - start < (this.began ? STOPPING : BEGINNING)) {
          await Promise.race([this.ended, wait(BEGINNING)]);
          if (!this.lost || this.over) continue;
          // Nobody says when it is over.
          await wait(BEGINNING);
          await this.forget();
          await wait(AGAIN);
        }
      }
      await this.forget();
    } finally {
      globalThis.removeEventListener?.("pagehide", this.leave);
      this.socket.onmessage = null;
      this.socket.close();
      this.job.free();
    }
  }
}

const wait = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/** Nobody waits for this one, and nothing can be done if it fails. */
const quietly = (request: string) =>
  send(request, AbortSignal.timeout(TIDYING)).then(
    () => {},
    () => {},
  );

const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
  });
