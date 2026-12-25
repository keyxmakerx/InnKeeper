import type { SpeakingVoice } from "../../protocol/SpeakingVoice";
import type { Aloud } from "../aloud/aloud.svelte";
import { type Sound, sameSource, type Source } from "../aloud/voices.svelte";
import { inWords, languageOf } from "../aloud/words";
import { NotApplied } from "./apply";

/** Whom a voice in a draft is for. It belongs to the person and not to a character or a
 * story, so it counts wherever they are read aloud. */
export interface Voicing {
  who: string;
  source: Source;
  sound: Sound;
  /** What they had when it was drafted. */
  before: Sound | undefined;
}

const MOST_TOLD = 80;
const LONGEST_NAME = 60;
const [SLOWEST, FASTEST] = [0.5, 2];

const isSame = (one: Sound | undefined, two: Sound | undefined) =>
  one?.voice === two?.voice && one?.pace === two?.pace;

/** The voices that Keeper can choose from. It hears none of them. */
export class Voicings {
  constructor(private readonly aloud: Aloud) {}

  /** What reads aloud, if an AI may be told what it speaks with. The device's own voices
   * tell which system somebody uses, and one can have a person's name. */
  get source(): Source | undefined {
    const { source } = this.aloud;
    return source === "device" ? undefined : source;
  }

  /** Whether what reads aloud now is still what a voice was chosen for. */
  reads({ source }: Pick<Voicing, "source">): boolean {
    return !!this.source && sameSource(this.source, source);
  }

  /** Asks the service once what it has. Throws if that fails. */
  async load(): Promise<void> {
    await this.aloud.voices.loaded;
    await this.aloud.list();
  }

  private get offered(): { voices: readonly SpeakingVoice[]; mixes: boolean } {
    return (this.source && this.aloud.offered) ?? { voices: [], mixes: false };
  }
  get count(): number {
    return this.offered.voices.length;
  }
  get mixes(): boolean {
    return this.offered.mixes;
  }

  /** One line for each, those in the person's language first. The names come from the service. */
  told(language = navigator.language): string[] {
    const [own = "en"] = language.toLowerCase().split("-");
    const rank = (one: SpeakingVoice) => {
      const speaks = one.language?.toLowerCase() ?? "";
      return speaks.startsWith(own) ? 0 : speaks.startsWith("en") ? 1 : 2;
    };
    const all = this.offered.voices.toSorted((a, b) => rank(a) - rank(b)).slice(0, MOST_TOLD);
    return all.map((one) => {
      // How our helper names its voices, by what most people hear.
      const heard = /^[a-z]([fm])_/.exec(one.id)?.[1];
      const more = [
        one.name === one.id ? "" : one.name.slice(0, LONGEST_NAME),
        languageOf(one),
        heard === "f" ? "a woman’s voice" : heard === "m" ? "a man’s voice" : "",
      ].filter(Boolean);
      return `- ${one.id.slice(0, 100)}${more.length ? `: ${more.join(", ")}` : ""}`;
    });
  }

  /** What an AI calls a voice, by its id or by its name. */
  find(called: unknown): string | undefined {
    if (typeof called !== "string") return undefined;
    const fold = (text: string) => text.trim().toLocaleLowerCase();
    const { voices } = this.offered;
    const those = voices.filter(({ name }) => fold(name) === fold(called));
    return (voices.find(({ id }) => fold(id) === fold(called)) ?? (those.length === 1 ? those[0] : undefined))?.id;
  }

  paceIn(pace: unknown): number | undefined {
    return typeof pace === "number" && pace >= SLOWEST && pace <= FASTEST ? Math.round(pace * 20) / 20 : undefined;
  }

  soundOf(who: string): Sound | undefined {
    return this.source && this.aloud.voices.soundOf(this.source, who);
  }
  inWords(sound: Sound | undefined): string {
    return sound ? inWords(sound, this.offered.voices) : "";
  }

  /** On a press: gives somebody this voice, or with `back` the one they had. */
  async apply({ who, source, sound, before }: Voicing, back: boolean): Promise<void> {
    const { voices } = this.aloud;
    await voices.loaded;
    if (!this.reads({ source })) throw new NotApplied("other_voices");
    const now = voices.soundOf(source, who);
    if (!isSame(now, back ? sound : before)) {
      throw new NotApplied("changed", { before: this.inWords(now), voicing: { who, source, sound, before: now } });
    }
    const next = back ? before : sound;
    if (next) voices.give(source, { [who]: next });
    else voices.take(source, who);
    if (!(await voices.settled())) throw new Error("not saved");
  }
}
