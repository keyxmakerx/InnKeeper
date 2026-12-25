import type { SpeakingVoice } from "../../protocol/SpeakingVoice";
import type { Sound } from "./voices.svelte";

const languages = new Intl.DisplayNames(["en"], { type: "language", fallback: "code" });

/** The language that a voice speaks, or nothing if nobody says. */
export function languageOf({ language }: Pick<SpeakingVoice, "language">): string {
  try {
    return language ? (languages.of(language.replace("_", "-")) ?? "") : "";
  } catch {
    return "";
  }
}

export const paceInWords = (pace: number) => (pace === 1 ? "As it is" : `${Math.round(pace * 100)}%`);

/** How somebody sounds, such as “Heart, American English, mixed with Emma, pace 90%”. */
export function inWords({ voice, pace }: Sound, voices: readonly SpeakingVoice[]): string {
  const [first = "", second] = voice.split("+");
  const find = (id: string) => voices.find((one) => one.id === id);
  const one = find(first);
  return [
    one?.name ?? first,
    one ? languageOf(one) : "",
    second ? `mixed with ${find(second)?.name ?? second}` : "",
    pace === 1 ? "" : `pace ${paceInWords(pace)}`,
  ]
    .filter(Boolean)
    .join(", ");
}
