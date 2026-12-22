import { ApiError } from "../data";
import type { Bookmark, PlayerBook } from "./book";
import { type Standing, standing } from "./join";
import type { Server } from "./parts";

const SOON_MS = 4000;
const LATER_MS = 30_000;

/** Asks the server how somebody stands in a story, and again while they wait. */
export class Waiting {
  now = $state.raw<Standing>();
  /** There is no connection. */
  alone = $state(false);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pause = SOON_MS;
  private closed = false;

  constructor(
    private readonly server: Server,
    private readonly book: Bookmark<PlayerBook>,
  ) {}

  async look(): Promise<void> {
    clearTimeout(this.timer);
    try {
      const now = await standing(this.server, this.book);
      if (this.closed) return;
      this.now = now;
      this.alone = false;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.code === "closed" || this.closed) return;
      this.alone = true;
    }
    if (this.now && this.now.at !== "waiting") return;
    this.timer = setTimeout(() => void this.look(), this.pause);
    this.pause = Math.min(this.pause * 1.3, LATER_MS);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
  }
}
