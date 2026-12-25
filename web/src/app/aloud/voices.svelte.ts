import type { ModelRef } from "../../protocol/ModelRef";
import type { SpeakingVoice } from "../../protocol/SpeakingVoice";
import type { Records } from "../ai/mine.svelte";

/** Who speaks: a model of a service, or the device itself. */
export type Source = ModelRef | "device";

/** How one person sounds. */
export type Sound = {
  voice: string;
  /** From 0.5 to 2. 1 is how the voice speaks by itself. */
  pace: number;
};

/**
 * What the `settings` record about voices holds. It belongs to the user, so it is
 * neither in a story nor on a character's page, and cannot be shared or published.
 */
interface Saved {
  about: "voices";
  source: Source | null;
  /** The character reads what is told as well. */
  whole: boolean;
  /** The stories in which new replies are read by themselves. */
  stories: string[];
  /** For each source, who has which voice. The ids are those of people, or `narrator`. */
  casts: { source: Source; sounds: Record<string, Sound> }[];
}

const NOTHING: Saved = { about: "voices", source: null, whole: false, stories: [], casts: [] };

export const sameSource = (a: Source, b: Source) => sourceKey(a) === sourceKey(b);

export const sourceKey = (source: Source) =>
  source === "device"
    ? source
    : JSON.stringify([
        "own" in source.service ? "own" : "global",
        Object.values(source.service)[0],
        source.model,
      ]);

/** The user's own choices about voices. Stays in step with other devices until `close`. */
export class Voices {
  ready = $state(false);
  unsaved = $state(false);
  private saved: Saved = $state.raw(NOTHING);
  private id: string | undefined;
  private changes = 0;
  /** One after the other, or an earlier state could replace a later one. */
  private queue: Promise<void> = Promise.resolve();
  readonly close: () => void;
  /** The first look is over, also if it failed. */
  readonly loaded: Promise<void>;

  constructor(private readonly records: Records) {
    const stop = records.subscribe((changes) => {
      if (records.problem === "closed") return this.close();
      if (changes.some(({ collection }) => collection === "settings")) void this.look();
    });
    this.close = () => {
      stop();
      this.saved = NOTHING;
      this.ready = false;
    };
    this.loaded = this.look();
  }

  get source(): Source | null {
    return this.saved.source;
  }
  get whole(): boolean {
    return this.saved.whole;
  }
  readsNew(story: string): boolean {
    return this.saved.stories.includes(story);
  }

  use(source: Source): void {
    this.change({ source });
  }
  setWhole(whole: boolean): void {
    this.change({ whole });
  }
  readNew(story: string, on: boolean): void {
    const others = this.saved.stories.filter((one) => one !== story);
    this.change({ stories: on ? [...others, story] : others });
  }

  soundOf(source: Source, who: string): Sound | undefined {
    const sounds = this.sounds(source);
    return Object.hasOwn(sounds, who) ? sounds[who] : undefined;
  }

  give(source: Source, sounds: Record<string, Sound>): void {
    const others = this.saved.casts.filter((one) => !sameSource(one.source, source));
    this.change({ casts: [...others, { source, sounds: { ...this.sounds(source), ...sounds } }] });
  }

  /** They have none any more, until one is given out again. */
  take(source: Source, who: string): void {
    const { [who]: _, ...sounds } = this.sounds(source);
    const others = this.saved.casts.filter((one) => !sameSource(one.source, source));
    this.change({ casts: [...others, { source, sounds }] });
  }

  /** Once everything is stored. If something was not, what is stored counts again. */
  async settled(): Promise<boolean> {
    await this.queue;
    if (!this.unsaved) return this.ready;
    await this.look();
    return false;
  }

  private sounds(source: Source): Record<string, Sound> {
    return this.saved.casts.find((one) => sameSource(one.source, source))?.sounds ?? {};
  }

  private change(part: Partial<Saved>): void {
    if (!this.ready) return;
    this.changes += 1;
    this.unsaved = false;
    this.saved = { ...this.saved, ...part };
    const content = this.saved;
    this.queue = this.queue
      .then(async () => {
        this.id = await this.records.save({
          ...(this.id && { id: this.id }),
          collection: "settings",
          content,
        });
      })
      .catch(() => {
        this.unsaved = true;
      });
  }

  private async look(): Promise<void> {
    const before = this.changes;
    await this.queue;
    const settings = await this.records.list<Partial<Saved> | null>("settings").catch(() => null);
    // Something changed here since. Saving that leads to the next look.
    if (!settings || before !== this.changes || this.records.problem === "closed") return;
    // Two devices can each have made one. Both then use the same of the two.
    const [found] = settings
      .filter((item) => item.state === "open")
      .filter((item) => item.content?.about === "voices")
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    this.id = found?.id ?? this.id;
    this.saved = found ? tidy(found.content) : NOTHING;
    this.ready = true;
  }
}

/** A record can come from a file that somebody else made. */
function tidy(content: Partial<Saved> | null): Saved {
  const { source, whole, stories, casts } = content ?? {};
  return {
    about: "voices",
    source: isSource(source) ? source : null,
    whole: whole === true,
    stories: list(stories).filter((one) => typeof one === "string"),
    casts: list(casts).flatMap((cast) => {
      const { source, sounds } = Object(cast) as Partial<Saved["casts"][number]>;
      if (!isSource(source)) return [];
      const good = Object.entries(Object(sounds) as Record<string, Partial<Sound> | null>).flatMap(
        ([who, sound]) =>
          typeof sound?.voice === "string" && sound.voice.length <= 200
            ? [[who, { voice: sound.voice, pace: paceIn(sound.pace) }] as const]
            : [],
      );
      return [{ source, sounds: Object.fromEntries(good) }];
    }),
  };
}

const list = <T>(value: readonly T[] | undefined): readonly T[] =>
  Array.isArray(value) ? value : [];
const paceIn = (pace: unknown) => (typeof pace === "number" && pace >= 0.5 && pace <= 2 ? pace : 1);

function isSource(value: unknown): value is Source {
  if (value === "device") return true;
  const { service, model } = Object(value) as Partial<ModelRef>;
  const id = Object.values(Object(service) as object)[0] as unknown;
  return typeof model === "string" && typeof id === "string";
}

/**
 * Our helper's voices that sound best, in the order in which they are given out.
 * They take turns between those that most hear as a woman's and as a man's.
 */
const BEST = [
  ...["af_heart", "am_michael", "bf_emma", "bm_george", "af_bella", "am_fenrir", "bf_isabella"],
  ...["am_puck", "af_nicole", "bm_fable", "af_aoede", "am_onyx", "af_kore", "bm_lewis", "af_sarah"],
];

/**
 * Gives a voice to everybody who has none, and to nobody one that somebody else
 * has while there are others. We do not guess from a text who somebody is.
 */
export function handOut(
  voices: readonly SpeakingVoice[],
  people: readonly string[],
  has: (who: string) => Sound | undefined,
  language: string,
): Record<string, Sound> {
  const known = new Set(voices.map(({ id }) => id));
  const free = people.filter((who) => {
    const sound = has(who);
    // A voice that this device or service no longer has. One that was mixed has two names.
    return !sound || (known.size > 0 && !sound.voice.split("+").every((id) => known.has(id)));
  });
  const taken = people.flatMap((who) => (free.includes(who) ? [] : [has(who)!.voice]));
  const speaks = (tag: string) =>
    voices.filter((voice) => voice.language?.toLowerCase().startsWith(tag));
  // British and American voices take turns, so only the first half counts.
  const [own = "en"] = language.toLowerCase().split("-");
  const fitting = [speaks(own), speaks("en"), voices].find((some) => some.length > 0) ?? [];
  const rank = ({ id }: SpeakingVoice) => (BEST.includes(id) ? BEST.indexOf(id) : BEST.length);
  const order = fitting.toSorted((a, b) => rank(a) - rank(b)).map(({ id }) => id);
  const given: Record<string, Sound> = {};
  for (const who of free) {
    const count = (id: string) => taken.filter((one) => one === id).length;
    const least = Math.min(...order.map(count));
    const voice = order.find((id) => count(id) === least);
    if (!voice) break;
    taken.push(voice);
    given[who] = { voice, pace: has(who)?.pace ?? 1 };
  }
  return given;
}
