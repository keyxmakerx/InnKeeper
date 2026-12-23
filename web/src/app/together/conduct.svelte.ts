import { untrack } from "svelte";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { groupOf, groupThatHeard, isHeardIn, isPlayers, peopleIn } from "../chat/groups";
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
 * the host, so that every limit and every pause of theirs holds. While the story is in
 * several places, each of them has its own turns. Null is the one on the host's screen.
 */
export class Conductor {
  /** Messages whose answer has been begun, or that nobody is to answer. */
  private done = $state.raw<ReadonlySet<string>>(new Set());
  /** Those after which the host did not want to wait for everybody. */
  private wentOn = $state.raw<ReadonlySet<string>>(new Set());
  /** In what order messages came to be here, a reply from when it was begun. Somebody
   * writes after what they have read, so theirs can stand before one that is older. */
  private readonly order = new Map<string, number>();
  /** Questions out of character that the host has seen and lets be. */
  private let_be = $state.raw<ReadonlySet<string>>(new Set());
  /** Goes up when the book changes, which nothing watches by itself. */
  private count = $state(0);
  /** A message from somebody else is being followed on the map, and what it sets off is
   * being saved with it. */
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
    $effect(() => {
      const all = this.groups.map((one) => playing.groupAt(one));
      table.goesOn(all.some(({ stretch, paused }) => stretch !== undefined && !paused));
    });
    $effect(() => {
      const ids = playing.story.branch.map(({ id }) => id);
      if (playing.writing) ids.push(playing.writing.id);
      for (const id of ids) if (!this.order.has(id)) this.order.set(id, this.order.size);
    });
    $effect(() => {
      // Somebody cuts in on characters who talk among themselves.
      for (const group of this.groups) {
        const talk = playing.groupAt(group).stretch?.talk ?? 1;
        if (talk > 1 && !this.isQuiet(group)) void playing.stop(group);
      }
    });
    $effect(() => {
      void this.count;
      if (!this.following && playing.story.branch.length > 0) void this.follow();
    });
    $effect(() => {
      for (const group of this.groups) if (this.isDue(group)) this.answer(group);
    });
    $effect(() => {
      void this.count;
      const gone = room.book.now.people.flatMap((one) => (one.gone && one.persona ? [one.persona.id] : []));
      untrack(() => gone.forEach((one) => playing.places.forget(one)));
    });
  }

  close(): void {
    for (const stop of this.stop) stop();
    this.room.table.goesOn(false);
  }

  /** The places in which the story goes on now. */
  private get groups(): (string | null)[] {
    return [null, ...(this.playing.story.saved?.elsewhere.map(({ id }) => id) ?? [])];
  }

  private isQuiet(group: string | null): boolean {
    const { saved } = this.playing.story;
    return !saved || this.room.table.quietAmong(peopleIn(saved, group));
  }

  /** Nothing is asked of an AI there for so long. */
  waits(group: string | null): boolean {
    return !this.room.table.plays || !this.isQuiet(group) || this.firstIn(group).length > 0;
  }

  /** What came in from the others, in the order of the story: which events begin or end
   * with it, who meets whom by it, and what the host reads about it. Nobody answers
   * before that, or the reply would not know of it. */
  private async follow(): Promise<void> {
    const { store } = this.room;
    const { story, places } = this.playing;
    const [next] = store.arrived;
    if (next === undefined) return;
    const { saved } = story;
    // It can be here a moment before the story ends with it.
    const message = story.branch.find(({ id }) => id === next.id);
    if (!message || !saved) {
      if (await store.forget(next.id)) this.count++;
      return;
    }
    this.following = true;
    try {
      const before = story.moment(message.after, undefined, groupThatHeard(saved, message));
      // An event that was changed in this story could begin by its old words.
      const changes = before && !story.unsure ? eventsOf(before, message) : [];
      if (next.left.length > 0) places.went(next.left);
      await places.follow(message);
      await addEvents(this.playing, message, changes);
    } finally {
      store.followed();
      this.following = false;
    }
  }

  private newestIn(group: string | null) {
    const { story } = this.playing;
    if (!story.saved) return undefined;
    const isHeard = isHeardIn(story.saved, group);
    return story.branch.findLast((one) => !one.hidden && !one.out_of_character && isHeard(one));
  }

  /** Whether a person had the last word on stage, so that the characters have something
   * to answer. */
  get owed(): boolean {
    const newest = this.newestIn(null);
    return !!newest && isPerson(newest.from);
  }

  /** What another player asked out of character and nobody has answered. The host's AI is
   * asked only by the host. It waits until the host has written on or lets it be. */
  get question(): { who: string; last?: "here" | "elsewhere"; ask?: () => void; drop: () => void } | undefined {
    void this.count;
    const { playing } = this;
    const { saved, branch } = playing.story;
    const line = branch.findLast(
      ({ from, out_of_character, hidden }) => !hidden && (out_of_character !== null || (isPerson(from) && from.persona === saved?.playing)),
    );
    if (!saved || !line?.out_of_character || !isPerson(line.from) || this.let_be.has(line.id)) return undefined;
    const { persona } = line.from;
    const by = this.room.table.people.find((one) => one.persona === persona);
    const group = groupThatHeard(saved, line);
    const { stretch, asking, modelless, failure } = playing.groupAt(group);
    if (!by || stretch || asking || modelless || failure) return undefined;
    return {
      who: by.called,
      ...(playing.lastIn(group)?.id === line.id
        ? { last: group === null ? "here" : "elsewhere", ask: () => playing.answer(group) }
        : {}),
      drop: () => (this.let_be = new Set([...this.let_be, line.id])),
    };
  }

  /** Whom the characters on the host's screen wait for, if everybody writes once first. */
  get first(): string[] {
    return this.firstIn(null);
  }

  private firstIn(group: string | null): string[] {
    void this.count;
    const { table, book } = this.room;
    const { story } = this.playing;
    const { saved } = story;
    const newest = this.newestIn(group);
    if (!saved || !book.now.everyone_first || !newest || !isPerson(newest.from) || this.wentOn.has(newest.id)) return [];
    const isHeard = isHeardIn(saved, group);
    const there = peopleIn(saved, group);
    const said = story.branch.filter((one) => !one.hidden && !one.out_of_character && isHeard(one));
    const since = said.slice(said.findLastIndex(({ from }) => !isPerson(from)) + 1);
    const wrote = new Set(since.map(({ from }) => speakerId(from)));
    const missing = table.people
      .filter(({ here, persona }) => here && persona && there.includes(persona) && !wrote.has(persona))
      .map(({ called }) => called);
    return !there.includes(saved.playing) || wrote.has(saved.playing) ? missing : [...missing, "you"];
  }

  goOn = (): void => {
    const newest = this.newestIn(null);
    if (newest) this.wentOn = new Set([...this.wentOn, newest.id]);
  };

  /** The last message there. Replies that were begun before somebody's words came in do
   * not answer them, wherever they stand. */
  private toAnswer(group: string | null): SavedMessage | undefined {
    const { story } = this.playing;
    const last = this.playing.lastIn(group);
    if (!story.saved || !last || isPerson(last.from)) return last;
    const isHeard = isHeardIn(story.saved, group);
    const heard = story.branch.filter((one) => !one.hidden && isHeard(one));
    const at = heard.findLastIndex(({ from }) => isPerson(from));
    const came = ({ id }: SavedMessage) => this.order.get(id) ?? Infinity;
    const said = heard[at];
    return said && heard.slice(at + 1).every((one) => came(one) < came(said)) ? said : last;
  }

  /** Whether somebody else has written there and it is time to answer. */
  private isDue(group: string | null): boolean {
    void this.count;
    const { playing, room } = this;
    const { saved } = playing.story;
    const last = this.toAnswer(group);
    // What a player asks out of character waits for the host's tap.
    if (!saved || !last || this.done.has(last.id) || last.out_of_character || !isPerson(last.from)) return false;
    if (!isPlayers(saved, last.from.persona) || this.following || room.store.arrived.length > 0) return false;
    // The host's own message has everybody answered. What begins before it is saved
    // would not know of it.
    if (playing.isSending) return false;
    const { stretch, asking, modelless, failure, paused } = playing.groupAt(group);
    return !this.waits(group) && !stretch && !asking && !modelless && !failure && !paused;
  }

  private answer(group: string | null): void {
    const { playing, room } = this;
    const last = this.toAnswer(group)!;
    this.done = new Set([...this.done, last.id]);
    const by = room.table.people.find(({ persona }) => isPerson(last.from) && persona === last.from.persona);
    if (by && !room.table.mayStart(by.player)) return;
    playing.answer(group);
  }

  /** They name a character as the shared story does. */
  private async inOwnIds(wish: Wish): Promise<Wish | undefined> {
    if (typeof wish !== "object" || !("reply" in wish) || wish.reply === null || typeof wish.reply !== "object") return wish;
    const character = await this.room.store.castOf(wish.reply.character);
    return character === undefined ? undefined : { reply: { character } };
  }

  private hear(wish: Wish, persona: string): void {
    const { playing } = this;
    const { saved } = playing.story;
    if (!saved) return;
    if (typeof wish === "object" && "stay" in wish) return void this.stays(wish.stay, persona);
    const group = groupOf(saved, persona);
    if (wish === "stop") return void playing.stop(group);
    const there = playing.groupAt(group);
    if (there.paused || (group === null && playing.covered)) return;
    const last = this.toAnswer(group);
    if (last) this.done = new Set([...this.done, last.id]);
    if (wish === "talk") return playing.talk(MOST_TALK, group);
    if ("nudge" in wish) {
      const known = nudges.find(({ nudge }) => nudge === wish.nudge);
      if (!known) return;
      there.push = { nudge: known.nudge };
      if (!there.stretch) playing.answer(group);
      return;
    }
    const { reply } = wish;
    if (reply === null) return playing.answer(group);
    const { cast, narrator } = saved;
    const isThere =
      reply === "narrator"
        ? narrator.style !== "none"
        : reply !== "outside" &&
          peopleIn(saved, group).includes(reply.character) &&
          cast.some(({ piece, muted }) => piece === reply.character && !muted);
    // Tapped a second time it would be taken back.
    const isChosen = there.chosen !== undefined && speakerId(there.chosen) === speakerId(reply);
    if (isThere && !isChosen) playing.call(reply, group);
  }

  /** Somebody did not go along with a message, which they know by its shared id. */
  private async stays(shared: string, persona: string): Promise<void> {
    const { playing, room } = this;
    const id = await room.store.ownIdOf(shared);
    if (id) await playing.places.stays(id, persona);
  }
}
