import { tasteOffers } from "../../engine";
import type { TasteKind } from "../../engine/types/TasteKind";
import type { TasteLine } from "../../engine/types/TasteLine";
import type { TasteOffer } from "../../engine/types/TasteOffer";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { Choice, Records } from "../ai/mine.svelte";
import { staysHere } from "../ai/service";
import { sameService } from "../ai/stream";

/** One thing that the user enjoys or is tired of. */
export interface Line {
  id: string;
  kind: TasteKind;
  /** One that the app has words for. Its text is then empty. */
  code: string | null;
  text: string;
  /** The persona that it counts for. Null: whoever they play. */
  only: string | null;
  /** It only goes to services on the user's own computer. */
  home: boolean;
}

/** What the app noticed, until the user says something to it. It names no story. */
export interface Noticed {
  code: string;
  /** Only services on the user's own computer have read the story it was noticed in. */
  home: boolean;
  /** Milliseconds since 1970. */
  at: number;
}

/**
 * What the `settings` record about the user's taste holds. It belongs to the user, so it
 * is neither in a story nor on a persona's page, and cannot be shared or published.
 */
interface Saved {
  about: "taste";
  lines: Line[];
  /** The services that may get the lines. Ask for each. */
  services: ServiceRef[];
  /** Whether the app looks for more of it at all. */
  notices: boolean;
  /** At most one waits, so that nothing piles up. */
  waiting: Noticed | null;
  /** The codes that the user said "Not me" to. They never come back by themselves. */
  refused: string[];
}

const NOTHING: Saved = {
  about: "taste",
  lines: [],
  services: [],
  notices: true,
  waiting: null,
  refused: [],
};

/** More would hardly ever come up, one at a time. */
export const MOST_LINES = 40;
export const LONGEST_TEXT = 90;

/** Whether what this model is sent stays on the user's own computer. */
export const isHome = ({ target }: Pick<Choice, "target">): boolean =>
  "own" in target && staysHere(target.own);

/** What the user enjoys in stories. Stays in step with other devices until `close`. */
export class Taste {
  ready = $state(false);
  unsaved = $state(false);
  private saved: Saved = $state.raw(NOTHING);
  private clearing = false;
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

  get lines(): readonly Line[] {
    return this.saved.lines;
  }
  get waiting(): Noticed | null {
    return this.saved.waiting;
  }
  get notices(): boolean {
    return this.saved.notices;
  }
  /** Whether there is room for something new. While one waits, nothing is looked for. */
  get looksForMore(): boolean {
    const { notices, waiting, lines } = this.saved;
    return this.ready && notices && !waiting && lines.length < MOST_LINES;
  }
  get isEmpty(): boolean {
    const { lines, services, waiting, refused } = this.saved;
    return !waiting && lines.length + services.length + refused.length === 0;
  }

  mayGet(service: ServiceRef): boolean {
    return this.saved.services.some((one) => sameService(one, service));
  }

  /** The lines that count for this persona and that this model may be told. */
  for(persona: string, model: Choice): TasteLine[] {
    if (!this.ready || !this.mayGet(model.ref.service)) return [];
    const isNear = isHome(model);
    return this.saved.lines
      .filter(({ only, home }) => (only === null || only === persona) && (!home || isNear))
      .flatMap(({ kind, code, text }): TasteLine[] => {
        if (code !== null) return [{ from: "offer", code }];
        return text.trim() ? [{ from: "own", kind, text }] : [];
      });
  }

  add(line: Pick<Line, "kind"> & Partial<Line>): void {
    if (this.saved.lines.length >= MOST_LINES) return;
    const { code = null } = line;
    if (code !== null && this.has(code)) return;
    const added = { code, text: "", only: null, home: false, ...line, id: crypto.randomUUID() };
    const refused = this.saved.refused.filter((one) => one !== code);
    this.change({ lines: [...this.saved.lines, added], refused });
  }
  edit(id: string, part: Partial<Omit<Line, "id">>): void {
    this.change({ lines: this.saved.lines.map((one) => (one.id === id ? { ...one, ...part } : one)) });
  }
  remove(id: string): void {
    this.change({ lines: this.saved.lines.filter((one) => one.id !== id) });
  }

  has(code: string): boolean {
    return this.saved.lines.some((one) => one.code === code);
  }

  allow(service: ServiceRef, may: boolean): void {
    const others = this.saved.services.filter((one) => !sameService(one, service));
    this.change({ services: may ? [...others, service] : others });
  }
  setNotices(notices: boolean): void {
    this.change({ notices, ...(!notices && { waiting: null }) });
  }

  /** Something that a model said it noticed. Nothing on the screen moves for it. */
  notice(noticed: Omit<Noticed, "at">): void {
    const isKnown = this.has(noticed.code) || this.saved.refused.includes(noticed.code);
    if (this.looksForMore && !isKnown && offerOf(noticed.code)) {
      this.change({ waiting: { ...noticed, at: Date.now() } });
    }
  }
  /** The user's answer to what waits. */
  answer(isThem: boolean): void {
    const { waiting, refused, lines } = this.saved;
    const offer = waiting && offerOf(waiting.code);
    if (!offer) return this.change({ waiting: null });
    const { code, home } = waiting;
    if (!isThem) return this.change({ waiting: null, refused: [...refused, code] });
    const line = { id: crypto.randomUUID(), kind: offer.kind, code, text: "", only: null, home };
    this.change({ waiting: null, lines: [...lines, line] });
  }

  /** Everything, with what the user said no to. It stays in sight until it is deleted. */
  async clear(): Promise<void> {
    if (!this.ready || this.clearing) return;
    this.clearing = true;
    this.changes += 1;
    this.queue = this.queue
      .then(async () => {
        const { id } = this;
        this.id = undefined;
        try {
          if (id) await this.records.remove(id);
        } catch (error) {
          this.id = id;
          throw error;
        }
        this.saved = NOTHING;
        this.unsaved = false;
      })
      .catch(() => {
        this.unsaved = true;
      });
    await this.queue;
    this.clearing = false;
  }

  private change(part: Partial<Saved>): void {
    if (!this.ready || this.clearing) return;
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
      .filter((item) => item.content?.about === "taste")
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    this.id = found?.id;
    this.saved = found ? tidy(found.content) : NOTHING;
    this.ready = true;
  }
}

let offers: readonly TasteOffer[] | undefined;
/** Every line that the app has words for. */
export const allOffers = (): readonly TasteOffer[] => (offers ??= tasteOffers());
export const offerOf = (code: string): TasteOffer | undefined =>
  allOffers().find((one) => one.code === code);

/** What a line says. Undefined if a newer InnKeeper made it. */
export const wordsOf = ({ code, text }: Pick<Line, "code" | "text">): string | undefined =>
  code === null ? text : offerOf(code)?.words;

/** A record can come from a file that somebody else made. */
function tidy(content: Partial<Saved> | null): Saved {
  const { lines, services, notices, waiting, refused } = content ?? {};
  const seen = new Set<string>();
  return {
    about: "taste",
    lines: list(lines)
      .flatMap((one): Line[] => {
        const { id, kind, code, text, only, home } = Object(one) as Partial<Line>;
        if (typeof id !== "string" || seen.has(id)) return [];
        if (kind !== "enjoyed" && kind !== "tired_of") return [];
        seen.add(id);
        return [
          {
            id,
            kind,
            code: typeof code === "string" ? code : null,
            text: typeof text === "string" ? text.slice(0, LONGEST_TEXT) : "",
            only: typeof only === "string" ? only : null,
            // Without a word about it, the careful one.
            home: home !== false,
          },
        ];
      })
      .slice(0, MOST_LINES),
    services: list(services).filter(isService),
    notices: notices !== false,
    waiting:
      typeof waiting?.code === "string"
        ? { code: waiting.code, home: waiting.home !== false, at: Number(waiting.at) || 0 }
        : null,
    refused: list(refused).filter((one) => typeof one === "string"),
  };
}

const list = <T>(value: readonly T[] | undefined): readonly T[] =>
  Array.isArray(value) ? value : [];
const isService = (value: unknown): value is ServiceRef =>
  typeof Object.values(Object(value) as object)[0] === "string";
