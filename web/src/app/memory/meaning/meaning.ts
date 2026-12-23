import type { Comparable } from "../../../engine/types/Comparable";
import type { Likeness } from "../../../engine/types/Likeness";
import type { Meant } from "./meaning.worker";

/** What a worker has to be able to do. */
export type Reader = Pick<Worker, "postMessage" | "terminate"> & {
  onmessage: ((event: MessageEvent<Meant>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
};

/** A device that needs longer than this for a few sentences is a slow one. On
 * it, nothing is read while a reply is being written, or its text would stutter. */
const SLOW_MS = 60;
const LOOK_AGAIN_MS = 500;
/** The longest a reply waits until it is known what its question means. */
export const PATIENCE_MS = 250;
/** Questions that are remembered, so that another version of a reply need not
 * wait again. */
const MOST_ASKED = 40;

interface Options {
  start: () => Reader;
  /** Whether a reply is being written now. */
  busy: () => boolean;
}

interface Job {
  text: string;
  done: (vector: Float32Array | undefined) => void;
}

/**
 * Finds what is alike in meaning, with a small model that runs beside the page.
 * What it finds out about a text is as private as the text. So it stays in this
 * object: it is never stored or sent, and it is gone with `close`.
 */
export class Meaning {
  private reader: Reader | undefined;
  private isClosed = false;
  /** The pieces of every text, by its key. The key changes with the text. */
  private readonly known = new Map<string, Float32Array[]>();
  private readonly asked = new Map<string, Float32Array>();
  /** What nobody has read yet. The last is read first. */
  private unread: Comparable[] = [];
  /** The one of them that is being read, piece by piece. */
  private half: { key: string; read: Float32Array[] } | undefined;
  /** Questions go before everything else. */
  private readonly urgent: Job[] = [];
  private job: (Job & { began: number }) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** How long one text took lately, in milliseconds. Unknown until the model is
   * loaded, which the first one waits for. */
  private pace: number | undefined;

  constructor(private readonly options: Options) {}

  /**
   * Reads these texts bit by bit, and forgets all others at once. The newest
   * messages stand last and are read first.
   */
  learn(texts: readonly Comparable[]): void {
    if (this.isClosed) return;
    const keys = new Set(texts.map(({ key }) => key));
    for (const key of this.known.keys()) if (!keys.has(key)) this.known.delete(key);
    this.unread = texts.filter(({ key }) => !this.known.has(key));
    this.go();
  }

  /** Finds out what these mean, if there is time. Waits no longer than that. */
  async ask(asks: readonly string[], patience = PATIENCE_MS): Promise<void> {
    if (this.isClosed || this.known.size === 0) return;
    const waits = asks
      .filter((text) => !this.asked.has(text))
      .map(
        (text) =>
          new Promise<void>((resolve) => {
            const done = (vector?: Float32Array) => {
              if (vector) this.asked.set(text, vector);
              resolve();
            };
            this.urgent.push({ text, done });
          }),
      );
    if (waits.length === 0) return;
    this.go();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, patience)));
    await Promise.race([Promise.all(waits), late]);
    clearTimeout(timer);
    for (const text of [...this.asked.keys()].slice(0, -MOST_ASKED)) this.asked.delete(text);
  }

  /** How close every text that was read is to these. Empty if that is not known
   * in time, and then words do the whole search. */
  alike(asks: readonly string[]): Likeness[] {
    const wanted = asks.flatMap((text) => this.asked.get(text) ?? []);
    if (wanted.length === 0) return [];
    return [...this.known].map(([key, pieces]) => ({
      key,
      close: wanted.map((ask) => pieces.map((piece) => closeness(ask, piece))),
    }));
  }

  close(): void {
    this.isClosed = true;
    clearTimeout(this.timer);
    this.reader?.terminate();
    this.reader = undefined;
    this.known.clear();
    this.asked.clear();
    this.unread = [];
    this.half = undefined;
    const waiting = [...this.urgent.splice(0), ...(this.job ? [this.job] : [])];
    this.job = undefined;
    for (const { done } of waiting) done(undefined);
  }

  /** Has the next text read, one at a time, so that a question never waits long. */
  private go(): void {
    if (this.isClosed || this.job) return;
    clearTimeout(this.timer);
    const job = this.urgent.shift() ?? this.next();
    if (!job) return;
    try {
      this.reader ??= this.open();
      this.job = { ...job, began: performance.now() };
      this.reader.postMessage(job.text);
    } catch {
      job.done(undefined);
      this.close();
    }
  }

  private next(): Job | undefined {
    if (this.unread.length === 0) return undefined;
    if (this.pace && this.pace > SLOW_MS && this.options.busy()) {
      this.timer = setTimeout(() => this.go(), LOOK_AGAIN_MS);
      return undefined;
    }
    const { key, pieces } = this.unread.at(-1)!;
    const read = this.half?.key === key ? this.half.read : [];
    this.half = { key, read };
    const done = (vector?: Float32Array) => {
      if (!vector) return;
      read.push(vector);
      if (read.length < pieces.length) return;
      // It may have been changed or hidden in the meantime.
      const isWanted = this.unread.some((one) => one.key === key);
      this.unread = this.unread.filter((one) => one.key !== key);
      if (isWanted) this.known.set(key, read);
    };
    return { text: pieces[read.length]!, done };
  }

  private open(): Reader {
    const reader = this.options.start();
    reader.onmessage = ({ data }) => {
      const { job } = this;
      if (!job) return;
      this.job = undefined;
      if ("failed" in data) {
        // Without the model, words do the whole search. Nothing is said about it.
        job.done(undefined);
        return this.close();
      }
      const took = performance.now() - job.began;
      this.pace = this.pace === undefined ? 0 : 0.8 * this.pace + 0.2 * took;
      job.done(data.vector);
      this.go();
    };
    reader.onerror = () => this.close();
    return reader;
  }
}

/** Of two directions of length one. Not close at all, if the model gave no number. */
function closeness(one: Float32Array, other: Float32Array): number {
  let sum = 0;
  for (let at = 0; at < one.length; at += 1) sum += one[at]! * other[at]!;
  return Number.isFinite(sum) ? sum : 0;
}
