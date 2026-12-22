import type { Picture } from "../../protocol/Picture";
import type { PictureJob } from "../../wasm/inn_wasm";
import { core } from "./core";
import { call, openSocket, readable, readAll, send, sendLast } from "./direct";
import { AiError } from "./problem";

/** Previews and progress come as well. The same limit as on our server. */
const MAX_BYTES = 64 * 1024 * 1024;
/** It stops between two steps, which can take long on a small computer. */
const STOPPING = 60_000;
/** For a job that has not begun, and may just do so. */
const BEGINNING = 2_000;
/** Between further attempts, when nobody saw the job end. The last is after an hour. */
const LATER = [15_000, 45_000, 240_000, 600_000, 2_700_000];
const TIDYING = 10_000;
const MAX_ANSWER_BYTES = 64 * 1024;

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
    await run.start(signal);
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
  private began = false;
  private lost = false;
  /** Each is one request. */
  private stop: string[] = [];
  private forget: string[] = [];
  private again: string[] = [];
  /** For a page that closes. */
  private last: string[] = [];
  private left = MAX_BYTES;

  constructor(
    private readonly job: PictureJob,
    private readonly socket: WebSocket,
  ) {
    this.prepare();
    this.ended = new Promise((resolve) => {
      socket.onclose = () => {
        this.lost = true;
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
    for (const request of this.last) sendLast(request);
  };

  private prepare(): void {
    this.stop = this.job.stop();
    this.forget = this.job.forget();
    this.again = this.job.again();
    this.last = [...this.stop, ...this.forget];
  }

  async start(signal: AbortSignal): Promise<void> {
    const response = await call(this.job.start(), signal);
    const answer = await readAll(response, MAX_ANSWER_BYTES, signal);
    if (this.job.started(answer ?? new Uint8Array())) return;
    // It has another id there, so these now name that one.
    this.prepare();
    throw new AiError("too_old");
  }

  async tidy(): Promise<void> {
    try {
      if (!this.over) {
        await quietly(this.stop);
        // It enters the history only when it is over. That it has begun can
        // become known in here, and then it gets longer.
        const start = Date.now();
        const waits = () => Date.now() - start < (this.began ? STOPPING : BEGINNING);
        while (!this.over && !this.lost && waits()) {
          await Promise.race([this.ended, wait(BEGINNING)]);
        }
      }
      const seen = this.over;
      this.socket.onmessage = null;
      this.socket.close();
      this.job.free();
      const worked = await quietly(this.forget);
      this.last = this.again;
      if (worked && seen) return;
      // It may still run, such as while it loads a model, or could not be reached.
      for (const pause of LATER) {
        await wait(pause);
        await quietly(this.again);
      }
    } finally {
      globalThis.removeEventListener?.("pagehide", this.leave);
    }
  }
}

const wait = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/** Nobody waits for these. Gives whether all of them worked. */
async function quietly(requests: string[]): Promise<boolean> {
  let worked = true;
  for (const request of requests) {
    const sent = send(request, AbortSignal.timeout(TIDYING));
    worked = (await sent.then(({ ok }) => ok, () => false)) && worked;
  }
  return worked;
}

const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
  });
