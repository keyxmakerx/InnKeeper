import type { SpeakingVoice } from "../../protocol/SpeakingVoice";
import { hasPublicVoices } from "../ai/service";
import type { Aloud } from "../aloud/aloud.svelte";
import { type Sound, sameSource, type Source } from "../aloud/voices.svelte";
import { helperName } from "../aloud/helper";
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

/** The usual codes, such as `en` or `en-GB`. Anything else could hold a name. */
const PLAIN = /^[a-z]{2,3}([-_][a-z]{2})?$/i;

/** One voice, as an AI hears of it. */
interface Called {
  id: string;
  call: string;
  /** Undefined if the AI is not told. */
  name: string | undefined;
  language: string;
}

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

  /**
   * The voices as an AI may hear of them, by what it calls them. With a service of one's own a
   * voice can be somebody's clone and carry their name, so of those that not everybody has it
   * hears a number and a language, and neither name nor id.
   */
  private readonly calls = $derived.by((): Called[] => {
    const target = this.aloud.choice?.target;
    const isPublic = !!target && "own" in target && hasPublicVoices(target.own.base_url);
    return this.offered.voices.map((voice, at) => {
      const { id, language = null } = voice;
      const name = helperName(id) ?? (isPublic ? voice.name.slice(0, LONGEST_NAME) : undefined);
      const speaks = isPublic || PLAIN.test(language ?? "") ? languageOf(voice) : "";
      // Without a name, the code comes back as it was.
      const known = speaks.toLowerCase() === language?.toLowerCase() ? "" : speaks;
      return { id, call: name === undefined ? `Voice ${at + 1}` : id.slice(0, 100), name, language: known };
    });
  });

  /** One line for each, those in the person's language first. */
  told(language = navigator.language): string[] {
    const own = languageOf({ language: language.split("-")[0]! });
    const rank = (one: Called) => (own && one.language.includes(own) ? 0 : one.language.includes("English") ? 1 : 2);
    const all = this.calls.toSorted((a, b) => rank(a) - rank(b)).slice(0, MOST_TOLD);
    return all.map(({ id, call, name, language }) => {
      // How our helper names its voices, by what most people hear.
      const heard = helperName(id) && id[1];
      const more = [
        name === call ? "" : name,
        language,
        heard === "f" ? "a woman’s voice" : heard === "m" ? "a man’s voice" : "",
      ].filter(Boolean);
      return `- ${call}${more.length ? `: ${more.join(", ")}` : ""}`;
    });
  }

  /** What an AI calls a voice, or its name if it was told that. A name that it was not told finds
   * nothing, as if nobody had such a voice. */
  find(called: unknown): string | undefined {
    if (typeof called !== "string") return undefined;
    const fold = (text = "") => text.trim().toLocaleLowerCase();
    const those = this.calls.filter(({ name }) => name !== undefined && fold(name) === fold(called));
    return (this.calls.find(({ call }) => fold(call) === fold(called)) ?? (those.length === 1 ? those[0] : undefined))?.id;
  }

  paceIn(pace: unknown): number | undefined {
    return typeof pace === "number" && pace >= SLOWEST && pace <= FASTEST ? Math.round(pace * 20) / 20 : undefined;
  }

  soundOf(who: string): Sound | undefined {
    return this.source && this.aloud.voices.soundOf(this.source, who);
  }
  /** For the person only: with the real names. */
  inWords(sound: Sound | undefined): string {
    return sound ? inWords(sound, this.offered.voices) : "";
  }
  /** The same for an AI. */
  forAi(sound: Sound | undefined): string {
    if (!sound) return "none yet";
    const voices = this.calls.map(({ id, call, name }) => ({ id, name: name ?? call, language: null }));
    // One that was typed in may be on no list.
    const voice = sound.voice.split("+").map((id) => (voices.some((one) => one.id === id) ? id : "another voice")).join("+");
    return inWords({ ...sound, voice }, voices);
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
