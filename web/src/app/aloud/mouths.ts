import type { SpeakingVoice } from "../../protocol/SpeakingVoice";
import { AiError } from "../ai";
import { type Mouth, type Ready, wait } from "./player";
import type { Sound } from "./voices.svelte";

/** What is said, and how. */
export type Said = Sound & { text: string };

/** The browser allows sound only after a tap. */
export class NeedsTap extends Error {}

/** How long a service gets to have room again. */
const PATIENCE = [1000, 2000, 4000, 8000];

/** Plays what a service sends. The sound is only in memory, and gone once it was heard. */
export class ServiceMouth implements Mouth<Said> {
  private context: AudioContext | undefined;

  constructor(private readonly ask: (said: Said, signal: AbortSignal) => Promise<ArrayBuffer>) {}

  open(): void {
    this.context ??= new AudioContext();
    void this.context.resume();
  }

  close(): void {
    void this.context?.close();
    this.context = undefined;
  }

  async prepare(said: Said, signal: AbortSignal): Promise<Ready> {
    const file = await this.patiently(said, signal);
    const context = this.context;
    if (!context) throw new NeedsTap();
    const sound = await context.decodeAudioData(file).catch(() => {
      throw new AiError("service_failed");
    });
    return (signal, begun) => play(context, sound, signal, begun);
  }

  private async patiently(said: Said, signal: AbortSignal): Promise<ArrayBuffer> {
    for (const pause of PATIENCE) {
      try {
        return await this.ask(said, signal);
      } catch (thrown) {
        const busy =
          thrown instanceof AiError &&
          (thrown.problem === "slow_down" || thrown.problem === "rate_limited");
        if (!busy) throw thrown;
      }
      await wait(pause, signal);
    }
    return this.ask(said, signal);
  }
}

async function play(
  context: AudioContext,
  sound: AudioBuffer,
  signal: AbortSignal,
  begun: () => void,
): Promise<void> {
  const silent = () => context.state !== "running";
  if (silent()) {
    // It never settles while the browser still waits for a tap.
    await Promise.race([context.resume(), wait(1000, signal)]);
    if (silent()) throw new NeedsTap();
  }
  await new Promise<void>((resolve, reject) => {
    const source = context.createBufferSource();
    source.buffer = sound;
    source.connect(context.destination);
    const stop = () => {
      source.stop();
      reject(signal.reason as Error);
    };
    source.onended = () => {
      signal.removeEventListener("abort", stop);
      resolve();
    };
    signal.addEventListener("abort", stop, { once: true });
    source.start();
    begun();
  });
}

/**
 * The voices that work on the device itself. Browsers also list some that send
 * the text to Google or Microsoft. Those are left out.
 */
export function deviceVoices(): SpeakingVoice[] {
  const all = globalThis.speechSynthesis?.getVoices() ?? [];
  return all
    .filter(({ localService }) => localService === true)
    .map(({ voiceURI, name, lang }) => ({ id: voiceURI, name, language: lang || null }));
}

/** Tells when the device's voices are known, which can take a moment. */
export function onDeviceVoices(listener: () => void): () => void {
  const { speechSynthesis } = globalThis;
  speechSynthesis?.addEventListener?.("voiceschanged", listener);
  return () => speechSynthesis?.removeEventListener?.("voiceschanged", listener);
}

export class DeviceMouth implements Mouth<Said> {
  open(): void {}
  close(): void {
    globalThis.speechSynthesis?.cancel();
  }

  async prepare({ text, voice, pace }: Said): Promise<Ready> {
    return (signal, begun) =>
      new Promise((resolve, reject) => {
        // Looked up again right before: without a voice, the browser would take
        // its usual one, and that may send the text away.
        const found = speechSynthesis
          .getVoices()
          .find((one) => one.voiceURI === voice && one.localService === true);
        if (!found) return reject(new AiError("model_gone"));
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.voice = found;
        utterance.lang = found.lang;
        utterance.rate = pace;
        const stop = () => {
          speechSynthesis.cancel();
          reject(signal.reason as Error);
        };
        const done = () => signal.removeEventListener("abort", stop);
        utterance.onstart = begun;
        utterance.onend = () => (done(), resolve());
        utterance.onerror = ({ error }) => {
          done();
          reject(error === "not-allowed" ? new NeedsTap() : new AiError("service_failed"));
        };
        signal.addEventListener("abort", stop, { once: true });
        speechSynthesis.speak(utterance);
      });
  }
}
