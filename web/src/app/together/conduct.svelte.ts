import { addEvents, eventsOf } from "../chat/happens";
import { nudges } from "../chat/nudges";
import type { Playing } from "../chat/playing.svelte";
import { isPerson, speakerId } from "../chat/story.svelte";
import type { HostRoom } from "./room.svelte";
import type { Wish } from "./table.svelte";

/** The host pays for what another player asks for. */
const MOST_TALK = 10;

/**
 * Plays the host's story for everybody in it: when the characters answer somebody
 * else, and what the others may ask for. It only ever presses the same buttons as
 * the host, so that every limit and every pause of theirs holds.
 */
export class Conductor {
  /** The last message whose answer has been begun, or that nobody is to answer. */
  private done = $state.raw<string>();
  /** The message after which the host did not want to wait for everybody. */
  private wentOn = $state.raw<string>();
  /** Goes up when the book changes, which nothing watches by itself. */
  private count = $state(0);
  /** What somebody else's message sets off is being saved with it. */
  private following = $state(false);
  private readonly stop: (() => void)[];

  constructor(
    private readonly room: HostRoom,
    private readonly playing: Playing,
  ) {
    const { store, table } = room;
    this.stop = [
      store.onchange(() => void this.count++),
      table.onwish(async (given, persona) => {
        const wish = await this.inOwnIds(given);
        if (wish) this.hear(wish, persona);
      }),
    ];

    $effect(() => {
      if (playing.draft.trim()) table.typing();
      else table.stopTyping();
    });
    $effect(() => table.goesOn(playing.stretch !== undefined && !playing.paused));
    $effect(() => {
      // Somebody cuts in on characters who talk among themselves.
      if (!table.quiet && playing.stretch && (playing.stretch.talk ?? 1) > 1) void playing.stop();
    });
    $effect(() => {
      void this.count;
      if (!this.following && playing.story.branch.length > 0) void this.follow();
    });
    $effect(() => {
      if (this.isDue) this.answer();
    });
  }

  close(): void {
    for (const stop of this.stop) stop();
    this.room.table.goesOn(false);
  }

  /** Nothing is asked of an AI for so long. */
  get waits(): boolean {
    const { table } = this.room;
    return !table.quiet || this.first.length > 0 || !table.plays;
  }

  /** What came in from the others, in the order of the story: which events begin or end
   * with it. Nobody answers before that, or the reply would not know of them. */
  private async follow(): Promise<void> {
    const { store } = this.room;
    const { story } = this.playing;
    const [next] = store.arrived;
    if (next === undefined) return;
    const message = story.find(next);
    if (!message) {
      if (await store.forget(next)) this.count++;
      return;
    }
    this.following = true;
    try {
      const before = story.moment(message.after);
      // An event that was changed in this story could begin by its old words.
      if (before && !story.unsure) await addEvents(this.playing, message, eventsOf(before, message));
    } finally {
      store.followed();
      this.following = false;
    }
  }

  private get newest() {
    return this.playing.story.branch.findLast(({ hidden, out_of_character }) => !hidden && !out_of_character);
  }

  /** Whether a person had the last word, so that the characters have something to answer. */
  get owed(): boolean {
    const { newest } = this;
    return !!newest && isPerson(newest.from);
  }

  /** Whom the characters wait for, if everybody writes once first. */
  get first(): string[] {
    void this.count;
    const { table, book } = this.room;
    const { story } = this.playing;
    const { newest } = this;
    if (!book.now.everyone_first || !newest || !isPerson(newest.from) || this.wentOn === newest.id) return [];
    const said = story.branch.filter(({ hidden, out_of_character }) => !hidden && !out_of_character);
    const since = said.slice(said.findLastIndex(({ from }) => !isPerson(from)) + 1);
    const wrote = new Set(since.map(({ from }) => speakerId(from)));
    const missing = table.people.filter(({ here, persona }) => here && persona && !wrote.has(persona)).map(({ called }) => called);
    return wrote.has(story.saved?.playing ?? "") ? missing : [...missing, "you"];
  }

  goOn = (): void => {
    this.wentOn = this.newest?.id;
  };

  /** Whether somebody else has written and it is time to answer. */
  private get isDue(): boolean {
    void this.count;
    const { playing, room } = this;
    const last = playing.story.branch.findLast(({ hidden }) => !hidden);
    // What a player asks out of character waits for the host's tap.
    if (!last || last.id === this.done || last.out_of_character || !isPerson(last.from)) return false;
    if (last.from.persona === playing.story.saved?.playing) return false;
    if (this.following || room.store.arrived.length > 0) return false;
    return !this.waits && !playing.stretch && !playing.asking && !playing.modelless && !playing.failure && !playing.paused;
  }

  private answer(): void {
    const { playing, room } = this;
    const last = playing.story.branch.findLast(({ hidden }) => !hidden)!;
    this.done = last.id;
    const by = room.table.people.find(({ persona }) => isPerson(last.from) && persona === last.from.persona);
    if (by && !room.table.mayStart(by.player)) return;
    playing.answer();
  }

  /** They name a character as the shared story does. */
  private async inOwnIds(wish: Wish): Promise<Wish | undefined> {
    if (typeof wish !== "object" || !("reply" in wish) || wish.reply === null || typeof wish.reply !== "object") return wish;
    const character = await this.room.store.castOf(wish.reply.character);
    return character === undefined ? undefined : { reply: { character } };
  }

  private hear(wish: Wish, _persona: string): void {
    const { playing } = this;
    if (wish === "stop") return void playing.stop();
    if (playing.paused || playing.covered) return;
    this.done = playing.story.branch.at(-1)?.id;
    if (wish === "talk") return playing.talk(MOST_TALK);
    if ("nudge" in wish) {
      const known = nudges.find(({ nudge }) => nudge === wish.nudge);
      if (!known) return;
      playing.push = { nudge: known.nudge };
      if (!playing.stretch) playing.answer();
      return;
    }
    const { reply } = wish;
    if (reply === null) return playing.answer();
    const { cast, narrator } = playing.story.saved ?? {};
    const isThere =
      reply === "narrator"
        ? narrator?.style !== "none"
        : reply !== "outside" && cast?.some(({ piece, place, muted }) => piece === reply.character && place === "stage" && !muted);
    // Tapped a second time it would be taken back.
    const isChosen = playing.chosen !== undefined && speakerId(playing.chosen) === speakerId(reply);
    if (isThere && !isChosen) playing.call(reply);
  }
}
