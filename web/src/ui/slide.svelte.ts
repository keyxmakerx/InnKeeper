import { prefersReducedMotion } from "svelte/motion";

/** How far somebody goes back before the box makes room, in pixels. */
const BACK = 14;
/** Nothing has moved for this long, so the finger's push has run out. */
const REST_MS = 140;
const SLIDE_MS = 240;
/** What is left of the picture. The name of the story stands on it. */
const LOW = 92;
const KEYS = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "];

/**
 * On a phone the box one writes in, and most of the picture, make room while
 * somebody reads back. Only a finger, a wheel or a key does that, never the page by
 * itself, and nothing moves before the finger is lifted. The line being read stays
 * where it is on the screen.
 */
export class Slide {
  /** They have made room. */
  isAway = $state(false);
  private readonly parts: () => { view: HTMLElement; box: HTMLElement | null };
  private readonly mayGo: () => boolean;
  /** Where the lines were before somebody moved them. Undefined while nobody does. */
  private began: number | undefined;
  private touching = false;
  private resting: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  private sliding = false;

  constructor(parts: Slide["parts"], mayGo: () => boolean) {
    this.parts = parts;
    this.mayGo = mayGo;
  }

  /** Somebody is about to move the lines. */
  moves = (event: Event): void => {
    if (event instanceof KeyboardEvent && !KEYS.includes(event.key)) return;
    if (event.type === "touchstart") this.touching = true;
    const { box } = this.parts();
    if (!box || !(event.target instanceof Node) || !box.contains(event.target)) return;
    this.began ??= box.scrollTop;
    this.soon();
  };

  /** The finger is off the screen. */
  lets = (): void => {
    this.touching = false;
    if (this.began !== undefined) this.soon();
  };

  /** The lines have moved, by whatever it was. */
  moved = (): void => {
    if (this.sliding) return;
    if (this.began !== undefined) this.soon();
    else if (this.isAway) this.soon();
  };

  private soon(): void {
    clearTimeout(this.resting);
    this.resting = setTimeout(() => this.rest(), REST_MS);
  }

  private rest(): void {
    const { box } = this.parts();
    if (this.touching || !box) return;
    const went = this.began === undefined ? 0 : box.scrollTop - this.began;
    this.began = undefined;
    const isAtEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
    if (this.isAway) {
      if (went > 0 || isAtEnd) this.comeBack();
    } else if (went < -BACK && !isAtEnd && this.mayGo()) this.go(true);
  }

  comeBack(): void {
    if (this.isAway) this.go(false);
  }

  private go(away: boolean): void {
    const { view, box } = this.parts();
    this.isAway = away;
    if (!box) return;
    cancelAnimationFrame(this.frame);
    const from = view.offsetHeight;
    view.style.flex = "";
    // The height it has by itself, or as little as leaves the lines where they are.
    const whole = view.offsetHeight;
    const to = away ? Math.max(LOW, from - Math.floor(box.scrollTop)) : whole;
    const isOver = getComputedStyle(view).position === "absolute";
    if (isOver || to === from) return;
    let now = from;
    const set = (height: number) => {
      view.style.flex = `0 0 ${height}px`;
      box.scrollTop += height - now;
      now = height;
    };
    view.style.flex = `0 0 ${from}px`;
    this.sliding = true;
    const done = () => {
      set(to);
      if (!away) view.style.flex = "";
      // The browser tells of the last move a moment later.
      this.frame = requestAnimationFrame(() => (this.frame = requestAnimationFrame(() => (this.sliding = false))));
    };
    if (prefersReducedMotion.current) return done();
    const start = performance.now();
    const step = (time: number) => {
      const part = Math.min(Math.max((time - start) / SLIDE_MS, 0), 1);
      if (part === 1) return done();
      set(Math.round(from + (to - from) * (1 - (1 - part) ** 3)));
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  close(): void {
    clearTimeout(this.resting);
    cancelAnimationFrame(this.frame);
  }
}
