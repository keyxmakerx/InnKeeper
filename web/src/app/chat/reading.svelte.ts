/** Letters that the usual person reads in a second. That is about 230 words a minute. */
const USUAL = 22;
/** Words appear faster than they are read, so that nobody waits for the next one. */
const AHEAD = 1.5;
const TICK_MS = 50;
/** These are read about as fast as three letters. Between them there are no spaces. */
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** How fast replies appear, from slow to all at once. */
export const paces = [
  { name: "Slowly", speed: USUAL * 0.7 },
  { name: "At reading speed", speed: USUAL },
  { name: "Quickly", speed: USUAL * 1.5 },
  { name: "All at once", speed: Infinity },
] as const;
const DEFAULT = 1;
const NAME = "innkeeper-pace";

function stored(): number {
  try {
    const found = Number(localStorage.getItem(NAME) ?? DEFAULT);
    return found in paces ? found : DEFAULT;
  } catch {
    return DEFAULT; // Storage is blocked.
  }
}

let picked = $state(stored());

/** How fast this person reads, by its place in `paces`. It belongs to them and this
 * device, and says nothing about any story. */
export const pace = {
  get at(): number {
    return picked;
  },
  set at(to: number) {
    picked = to;
    try {
      localStorage.setItem(NAME, String(to));
    } catch {
      // Then it lasts until the page is closed.
    }
  },
  get speed(): number {
    return paces[picked]!.speed;
  },
};

const costOf = (sign: string) => (WIDE.test(sign) ? 3 : 1);
const lengthOf = (text: string) => [...text].reduce((sum, sign) => sum + costOf(sign), 0);

/**
 * Lets the newest reply appear at the speed at which it is read, and knows how much
 * longer that takes. An AI that writes slower than that is shown as it writes. This is
 * about the screen alone: the reply is saved as soon as it is there.
 */
export class Reading {
  private id = $state.raw<string>();
  /** What there is of the reply so far. */
  private text = $state.raw("");
  /** So much of it is on the screen. */
  private shown = $state(0);
  /** What was there before it began, in a reply that is being finished. */
  private from = 0;
  private began = 0;
  private last = 0;
  /** Letters that are due, and not on the screen yet. */
  private due = 0;
  private isRead = true;
  /** The user wants to see all of this one, also what is still to come. */
  private isAtOnce = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** `speed` is in letters a second. */
  constructor(private readonly speed: () => number) {}

  /** This reply is the newest on the screen from now on. */
  show(id: string, begun = ""): void {
    this.close();
    this.id = id;
    this.text = begun;
    this.shown = this.from = begun.length;
    this.began = Date.now();
    this.isRead = this.isAtOnce = false;
  }

  /** So much of it there is now. */
  come(id: string, text: string): void {
    if (id !== this.id) return;
    // Another try stands in place of the first.
    if (!text.startsWith(this.text.slice(0, this.shown))) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.shown = this.from = 0;
      this.began = Date.now();
    }
    this.text = text;
    if (this.isAtOnce || this.speed() === Infinity) return this.whole();
    if (this.timer !== undefined || !this.isAppearing(id)) return;
    this.last = Date.now();
    this.due = 1;
    this.step();
  }

  /** What is on the screen of a message that says `text`. */
  textOf(id: string, text: string): string {
    return this.isAppearing(id) ? text.slice(0, this.shown) : text;
  }

  /** Whether there is more of it than the screen shows. */
  isAppearing(id: string): boolean {
    return id === this.id && this.shown < this.text.length;
  }

  /** How long until it has been read, in milliseconds. */
  get rest(): number {
    const speed = this.speed();
    if (this.isRead || speed === Infinity) return 0;
    const read = this.began + (lengthOf(this.text.slice(this.from)) / speed) * 1000 - Date.now();
    const appear = (lengthOf(this.text.slice(this.shown)) / (speed * AHEAD)) * 1000;
    return Math.max(read, appear, 0);
  }

  /** Puts all of it on the screen. There is still time to read it. */
  all(): void {
    this.isAtOnce = true;
    this.whole();
  }

  private whole(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.shown = this.text.length;
  }

  /** The user has read it. */
  end(): void {
    this.isRead = true;
    this.all();
  }

  close(): void {
    clearTimeout(this.timer);
    this.timer = this.id = undefined;
    this.text = "";
    this.shown = this.from = 0;
    this.isRead = true;
  }

  private step(): void {
    const { text } = this;
    const speed = this.speed();
    // It was changed while the reply appeared.
    if (speed === Infinity) return this.whole();
    const now = Date.now();
    this.due += ((now - this.last) / 1000) * speed * AHEAD;
    this.last = now;
    let to = this.shown;
    while (to < text.length && this.due > 0) {
      const end = endOfWord(text, to);
      this.due -= lengthOf(text.slice(to, end));
      to = end;
    }
    this.shown = to;
    this.timer = to < text.length ? setTimeout(() => this.step(), TICK_MS) : undefined;
  }
}

/** Where the word that begins at `from` ends, with the space after it. */
function endOfWord(text: string, from: number): number {
  let at = from;
  for (const sign of text.slice(from)) {
    if (at > from && WIDE.test(sign)) return at;
    at += sign.length;
    if (WIDE.test(sign)) return at;
    if (/\s/.test(sign) && !/^\s/.test(text.slice(at))) return at;
  }
  return at;
}
