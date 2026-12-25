import { untrack } from "svelte";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SpeakingVoice } from "../../protocol/SpeakingVoice";
import { AiError, explain, type Readers, speak, voicesOf } from "../ai";
import type { Choice, Models, Records } from "../ai/mine.svelte";
import { sameService } from "../ai/stream";
import { isPerson, speakerId } from "../chat/story.svelte";
import { type Mouth, playAll } from "./player";
import {
  DeviceMouth,
  deviceVoices,
  NeedsTap,
  onDeviceVoices,
  type Said,
  ServiceMouth,
} from "./mouths";
import { NARRATOR, type Part, type Person, script } from "./script";
import { TRY } from "./try";
import { handOut, type Sound, type Source, sourceKey, Voices } from "./voices.svelte";

/** What of a story this needs. */
export type Tale = {
  id: string;
  /** Which services may read this story. */
  readers: Readers;
  /** Something in it does not open. Then no service gets any of it, see `Story.unsure`. */
  unsure?: boolean;
  /** Everybody who may speak in it, those on stage first. */
  people: readonly Person[];
  /** A message of what is on screen, as it is now. */
  find: (id: string) => SavedMessage | undefined;
};

/** A message to read. `author` is the person's id, or `narrator`. */
export type Line = { id: string; author: string; text: string };

/** The voice outside the story sounds like its narrator. */
export const lineOf = ({ id, from, text }: SavedMessage): Line => ({
  id,
  text,
  author: typeof from === "string" ? NARRATOR : speakerId(from),
});

type Options = {
  records: Records;
  models: () => Pick<Models, "speakers">;
  tale: () => Tale;
  /** Of the person who listens. */
  language?: string;
  /** What sends words of the story. In a shared one, everybody has to agree. */
  ask?: typeof speak;
  /** What sends the made-up sentence. */
  askTry?: typeof speak;
  list?: typeof voicesOf;
};

/** Reads messages aloud, one at a time. Nothing begins without the user. */
export class Aloud {
  readonly voices: Voices;
  /** The message being read, or `TRY` with whose voice is being tried. */
  now = $state<string>();
  /** What is heard at the moment. Nothing while the first sound is made. */
  part = $state.raw<Part>();
  problem = $state<string>();
  /** The page with the voices. */
  open = $state(false);
  /** The message that waits until somebody has picked who reads. */
  waiting = $state.raw<Line>();

  private known = $state.raw<Record<string, { voices: SpeakingVoice[]; mixes: boolean }>>({});
  private device: SpeakingVoice[] = $state.raw([]);
  private readonly asked = new Set<string>();
  private line = $state.raw<Line>();
  private next: Line[] = [];
  private stopping = new AbortController();
  private mouth: { key: string; mouth: Mouth<Said> } | undefined;
  private readonly gone = new AbortController();

  constructor(private readonly options: Options) {
    this.voices = new Voices(options.records);
    const look = () => (this.device = deviceVoices());
    look();
    const quiet = onDeviceVoices(look);
    const forget = options.records.subscribe(() => {
      if (options.records.problem === "closed") this.close();
    });
    // At once, and not only before the next part.
    const watch = $effect.root(() => {
      $effect(() => {
        const { line } = this;
        if (line && !this.stands(line)) untrack(() => this.skip(line));
      });
    });
    this.gone.signal.addEventListener("abort", () => (quiet(), forget(), watch()));
  }

  /** When the page is left or locked. */
  close(): void {
    if (this.gone.signal.aborted) return;
    this.stop();
    this.gone.abort();
    this.voices.close();
    this.mouth?.mouth.close();
    this.mouth = undefined;
    this.waiting = undefined;
    this.open = false;
  }

  get tale(): Tale {
    return this.options.tale();
  }

  /** Everyone who could read, in the order in which we would pick. */
  readonly speakers = $derived.by(() => this.options.models().speakers);

  /** Who reads: the one that was picked while it is there, or the first there is. */
  readonly source: Source | undefined = $derived.by(() => {
    const picked = this.voices.source;
    if (picked === "device") return picked;
    if (picked) return this.choiceOf(picked)?.ref;
    return this.speakers[0]?.ref ?? (this.device.length > 0 ? "device" : undefined);
  });
  readonly choice: Choice | undefined = $derived(
    this.source && this.source !== "device" ? this.choiceOf(this.source) : undefined,
  );
  /** Nobody else learns what the device itself reads. */
  readonly allowed = $derived(
    this.source === "device" ||
      (this.choice !== undefined &&
        this.tale.readers.some((one) => sameService(one, this.choice!.ref.service))),
  );
  /** What there is to pick from. Empty if a service does not say. */
  readonly offered: { voices: SpeakingVoice[]; mixes: boolean } | undefined = $derived.by(() => {
    if (this.source === "device") return { voices: this.device, mixes: false };
    return this.source && this.known[sourceKey(this.source)];
  });

  get hasDevice(): boolean {
    return this.device.length > 0;
  }

  private choiceOf(source: Source): Choice | undefined {
    const key = sourceKey(source);
    return this.speakers.find(({ ref }) => sourceKey(ref) === key);
  }

  soundOf(who: string): Sound | undefined {
    return this.source && this.voices.soundOf(this.source, who);
  }

  give(who: string, sound: Sound): void {
    if (this.source) this.voices.give(this.source, { [who]: sound });
  }

  /** Asks once what there is to pick from. */
  async list(): Promise<void> {
    const { source, choice } = this;
    if (!source) return;
    const key = sourceKey(source);
    if (choice && !this.known[key]) {
      const { list = voicesOf } = this.options;
      const found = await list(choice.target, this.gone.signal).catch((thrown: unknown) => {
        this.gone.signal.throwIfAborted();
        // Voices that somebody typed in may still work.
        if (!this.asked.has(key)) throw thrown;
        return { voices: [], mixes: false };
      });
      this.known = { ...this.known, [key]: found };
    }
    this.asked.add(key);
  }

  /** Everybody gets a voice, which stays theirs until the user picks another. */
  async handOut(): Promise<void> {
    const { source } = this;
    if (!source) return;
    await this.list();
    const everybody = [NARRATOR, ...this.tale.people.map(({ id }) => id)];
    const voices = this.offered?.voices ?? [];
    const language = this.options.language ?? navigator.language;
    const given = handOut(voices, everybody, (who) => this.voices.soundOf(source, who), language);
    if (Object.keys(given).length > 0) this.voices.give(source, given);
  }

  /** On a tap: reads it, or stops if it is being read. */
  toggle(line: Line): void {
    if (this.now === line.id) return this.stop();
    this.stop();
    this.unlock();
    this.read(line);
  }

  /** When the newest message was written that has been seen here. */
  private latest: number | undefined;
  /** Tells what is newest in the story. Whoever switched that on hears new replies by
   * themselves. What was there before is only read on a tap, and so is what their own
   * character was not there for. */
  came(message: SavedMessage | undefined, isCovered: (message: SavedMessage) => boolean): void {
    const { written = 0 } = message ?? {};
    const isNew = this.latest !== undefined && written > this.latest;
    this.latest = Math.max(this.latest ?? 0, written);
    if (!isNew || !message || isPerson(message.from)) return;
    if (message.hidden || message.out_of_character || isCovered(message)) return;
    if (!this.voices.readsNew(this.tale.id)) return;
    this.follow(lineOf(message));
  }

  /** A new reply, once what is being read is over. */
  follow(line: Line): void {
    if (this.now === undefined) this.read(line);
    else this.next.push(line);
  }

  /** Says one fixed sentence in somebody's voice, so that it can be heard first. */
  try(who: string, sound: Sound): void {
    this.stop();
    this.unlock();
    void this.run(`${TRY} ${who}`, async (signal) => {
      // It holds nothing of the story, so no yes is needed.
      const readers = this.choice ? [this.choice.ref.service] : [];
      const mouth = this.mouthFor(() => readers, this.options.askTry);
      await playAll([{ of: { ...sound, text: TRY }, pause: 0 }], mouth, signal, () => {});
    });
  }

  /** On a tap: reads the message that waited for the page with the voices. */
  goOn(): void {
    const line = this.waiting;
    this.open = false;
    this.waiting = undefined;
    if (line && this.allowed) this.toggle(line);
  }

  /** The page with the voices was closed. */
  closed(): void {
    this.waiting = undefined;
    if (this.now?.startsWith(TRY)) this.stop();
  }

  stop(): void {
    this.next = [];
    this.stopping.abort();
    this.now = undefined;
    this.line = undefined;
    this.part = undefined;
    this.problem = undefined;
  }

  /** Whether a message still says this, and nobody has hidden or deleted it. */
  private stands({ id, text }: Line): boolean {
    const now = this.tale.find(id);
    return now !== undefined && !now.hidden && now.text === text;
  }

  /** Ends a message that no longer stands, and goes on with the next. */
  private skip(line: Line): void {
    if (this.line !== line) return;
    this.stopping.abort();
    this.over();
  }

  private over(): void {
    this.now = undefined;
    this.line = undefined;
    this.part = undefined;
    const next = this.next.shift();
    if (next) this.read(next);
  }

  private read(line: Line): void {
    if (this.gone.signal.aborted) return;
    if (!this.stands(line)) return this.over();
    void this.run(
      line.id,
      async (signal) => {
        const check = () => {
          if (!this.stands(line)) this.skip(line);
          signal.throwIfAborted();
        };
        // Until then, who reads and how is not known.
        await this.voices.loaded;
        signal.throwIfAborted();
        if (!this.source || !this.allowed) {
          this.waiting = line;
          this.open = true;
          return;
        }
        await this.handOut();
        signal.throwIfAborted();
        const { people } = this.tale;
        const parts = script(line.text, { author: line.author, people, whole: this.voices.whole });
        const pieces = parts.map((part) => {
          const sound = this.soundOf(part.who) ?? this.soundOf(NARRATOR);
          if (!sound) throw new NoVoice();
          return { of: { ...sound, text: part.text, part }, pause: part.pause };
        });
        const mouth = this.mouthFor(() => {
          check();
          if (this.tale.unsure) throw new Unsure();
          return this.tale.readers;
        }, this.options.ask);
        const careful: Mouth<Said> = {
          open: () => mouth.open(),
          close: () => mouth.close(),
          prepare: async (said, signal) => {
            const ready = await mouth.prepare(said, signal);
            return (signal, begun) => (check(), ready(signal, begun));
          },
        };
        await playAll<Said & { part: Part }>(
          pieces,
          careful,
          signal,
          ({ part }) => (this.part = part),
        );
      },
      line,
    );
  }

  private async run(
    name: string,
    work: (signal: AbortSignal) => Promise<void>,
    line?: Line,
  ): Promise<void> {
    const stopping = new AbortController();
    this.stopping = stopping;
    this.now = name;
    this.line = line;
    this.part = undefined;
    this.problem = undefined;
    try {
      await work(stopping.signal);
    } catch (thrown) {
      if (stopping.signal.aborted) return;
      this.next = [];
      this.problem = said(thrown);
    }
    if (!stopping.signal.aborted) this.over();
  }

  /** Before anything else on a tap. After a wait, a browser no longer counts it as one. */
  private unlock(): void {
    if (this.source) this.mouthFor(() => []).open();
  }

  private send!: (
    target: Choice["target"],
    said: Said,
    signal: AbortSignal,
  ) => Promise<ArrayBuffer>;
  /** `readers` is asked again before each part, because a yes can be taken back meanwhile. */
  private mouthFor(readers: () => Readers, ask = speak): Mouth<Said> {
    this.send = async (target, { text, voice, pace }, signal) =>
      ask(target, { text, voice, speed: pace }, readers(), signal);
    const key = sourceKey(this.source!);
    if (this.mouth?.key !== key) {
      this.mouth?.mouth.close();
      this.mouth = { key, mouth: this.choice ? this.service(this.choice) : new DeviceMouth() };
      this.mouth.mouth.open();
    }
    return this.mouth.mouth;
  }

  private service({ target }: Choice): Mouth<Said> {
    return new ServiceMouth((said, signal) => this.send(target, said, signal));
  }
}

class NoVoice extends Error {}
class Unsure extends Error {}

function said(thrown: unknown): string {
  if (thrown instanceof NoVoice) return "Pick a voice first.";
  if (thrown instanceof Unsure) {
    return "Something that you changed in this story does not open. Look at the note about it first.";
  }
  if (thrown instanceof NeedsTap) return "The browser allows no sound yet. Tap to hear it.";
  if (thrown instanceof AiError && thrown.problem === "model_gone") {
    return "This voice is no longer there. Pick another one.";
  }
  return explain(thrown instanceof AiError ? thrown : "service_failed");
}
