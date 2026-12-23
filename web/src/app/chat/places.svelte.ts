import { storyMap } from "../../engine/map";
import type { MapPlace } from "../../protocol/MapPlace";
import type { Present } from "../../protocol/Present";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Stamp } from "../../protocol/Stamp";
import type { Data } from "../data";
import { type MapOthers, MapPage } from "../map/page.svelte";
import type { StoryMemory } from "../memory/memory.svelte";
import type { StoryLedger } from "./ledger.svelte";
import { speakerId, type Story } from "./story.svelte";

/** Where the user is about to go. Sending the next message moves the scene. */
export interface Going {
  place: string;
  /** What was put in the message box for it. */
  words: string;
  /** Who does not come along. */
  stays: readonly string[];
}

/** What has just changed in the scene without the user's doing. */
export type Passing =
  /** The story is somewhere else since this message. */
  | { what: "moved"; message: string; place: string; before: Stamp }
  /** Somebody set out. Without `to` nobody here knows where. */
  | { what: "left"; who: string; to?: string }
  | { what: "came"; who: string; message: string }
  /** The same in a story with others, where the host lets them in. */
  | { what: "waits"; who: string; message: string };

/** Somebody who sets out, by a line of the Ledger. */
export interface Heading {
  message: string;
  who: string;
  to: string;
  secret: boolean;
}

/** The scene at one message: where everybody really is, whoever knows it. */
interface Scene {
  self: MapPlace | undefined;
  at: ReadonlyMap<string, MapPlace>;
}

interface Options {
  data: Data;
  id: string;
  story: Story;
  memory: StoryMemory;
  ledger: () => StoryLedger;
  /** While several people play the story. */
  others?: () => MapOthers | undefined;
  /** Whether others are playing in it too. */
  isShared: () => boolean;
}

const plain = (name: string) =>
  name.trim().toLowerCase().replace(/^(the|an?)\s+/, "").replace(/\s+/g, " ");
const same = (one: string, two: string) => plain(one) === plain(two);

/** The name of a place inside a sentence: "the harbour" and not "The harbour". */
export const placeInWords = (name: string): string =>
  name.replace(/^(The|An?) /, (article) => article.toLowerCase());

/** "Mara, Tom and Wren" */
export const inOneLine = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/**
 * Where the open story is on its map, and who comes and goes with it. Asks no AI
 * for anything: it follows what replies and the Ledger say. Does nothing in a
 * story without a map.
 */
export class StoryPlaces {
  /** Everything that the persona knows of the map. */
  readonly map: MapPage;
  going = $state.raw<Going>();
  /** What to tell the user, until they write on. */
  news = $state.raw<readonly Passing[]>([]);

  private readonly story: Story;
  /** The newest one, for the next message. A long story takes a while to go through. */
  private known: { message: string | undefined; scene: Scene } | undefined;

  constructor(private readonly options: Options) {
    const { data, id, story, memory } = options;
    this.story = story;
    this.map = new MapPage(data, id, { story, memory }, options.others);
  }

  async open(): Promise<void> {
    await this.map.open();
  }

  close(): void {
    this.map.close();
    this.going = undefined;
    this.news = [];
    this.known = undefined;
  }

  get on(): boolean {
    return this.story.saved?.map.on ?? false;
  }

  // Going somewhere

  /** The characters who are here, and can be taken along or left behind. */
  get company(): string[] {
    const personas = new Set(this.story.saved?.personas.map(({ id }) => id));
    return this.story.stage.filter((one) => !personas.has(one));
  }

  /** Gives the message box as it is with the way there in it. */
  goTo(place: string, draft: string): string {
    const typed = this.withoutWords(draft);
    const words = `I go to ${placeInWords(place)}.`;
    this.going = { place, words, stays: [] };
    return typed.trim() ? `${typed.trimEnd()}\n\n${words}` : words;
  }

  take(who: string, comes: boolean): void {
    const { going } = this;
    if (!going) return;
    const others = going.stays.filter((one) => one !== who);
    this.going = { ...going, stays: comes ? others : [...others, who] };
  }

  /** Stays after all. What the user has written themselves is theirs. */
  stay(draft: string): string {
    const typed = this.withoutWords(draft);
    this.going = undefined;
    return typed;
  }

  private withoutWords(draft: string): string {
    const { going } = this;
    return going && draft.endsWith(going.words)
      ? draft.slice(0, -going.words.length).trimEnd()
      : draft;
  }

  /** What a message that goes there carries, and who is still in the scene. */
  arrive({ place, stays }: Going): {
    message: Pick<SavedMessage, "stamp" | "present">;
    change: (now: SavedRoleplay) => SavedRoleplay;
  } {
    const { stamp, present } = this.story;
    return {
      message: {
        stamp: { stamp: { time: stamp?.time ?? "", place }, by_hand: true },
        present: without(present, stays),
      },
      change: (now) => placed(now, stays, "away"),
    };
  }

  // Following the story

  private scene(messages: readonly SavedMessage[]): Scene | undefined {
    const message = messages.at(-1)?.id;
    if (this.known && this.known.message === message) return this.known.scene;
    const question = this.map.question();
    if (!question) return undefined;
    // Two people meet whether the persona expected it or not.
    const settings = { ...question.settings, everyone: true };
    const { people } = storyMap({ ...question, settings, messages: [...messages] });
    const at = people.flatMap((one) => (one.at ? [[one.id, one.at] as const] : []));
    const self = people.find(({ id }) => id === question.persona)?.at ?? undefined;
    const scene = { self, at: new Map(at) };
    this.known = { message, scene };
    return scene;
  }

  /** Sees whether this newest message has moved the scene, and lets those in who
   * are there. Call it once it is saved, and before anybody answers it. */
  async follow(message: SavedMessage, byHand = false): Promise<void> {
    const { story } = this;
    const { saved, branch } = story;
    if (!saved || !this.on || message.out_of_character) return;
    const at = branch.findIndex(({ id }) => id === message.id);
    if (at < 0) return;
    const earlier = branch.slice(0, at);
    const before = earlier.findLast(({ stamp }) => stamp)?.stamp?.stamp;
    const place = message.stamp?.stamp.place;
    const isElsewhere = !!place && !same(place, before?.place ?? "");
    const personas = new Set(saved.personas.map(({ id }) => id));
    const absent = saved.cast.filter(({ piece, place }) => place !== "stage" && !personas.has(piece));
    if (!isElsewhere && absent.length === 0) return;
    const then = this.scene(earlier);
    const now = this.scene(branch.slice(0, at + 1));
    if (!then || !now?.self) return;
    const hasMoved = then.self !== now.self;
    if (hasMoved && isElsewhere && before?.place && !byHand) {
      const moved = { what: "moved" as const, message: message.id, place, before };
      this.news = [...this.news.filter(({ what }) => what !== "moved"), moved];
    }
    // Whoever was beside the persona all along and is not in the scene stays out.
    const came = absent
      .map(({ piece }) => piece)
      .filter((one) => now.at.get(one) === now.self && (hasMoved || then.at.get(one) !== then.self));
    if (came.length === 0) return;
    if (this.options.isShared()) {
      // On stage the others would get to know them, and that cannot be taken back.
      const others = this.news.filter((one) => one.what === "moved" || !came.includes(one.who));
      const waiting = came.map((who) => ({ what: "waits" as const, who, message: message.id }));
      this.news = [...others, ...waiting];
      return;
    }
    if (!(await story.trySave([], (now) => placed(now, came, "stage")))) return;
    const others = this.news.filter((one) => one.what === "moved" || !came.includes(one.who));
    const arrivals = came.map((who) => ({ what: "came" as const, who, message: message.id }));
    this.news = [...others, ...arrivals];
  }

  /** Lets those leave the scene who set out, by what the Ledger has just noted. */
  async setOut(headings: readonly Heading[]): Promise<void> {
    const { story } = this;
    if (!this.on) return;
    const { branch, stamp } = story;
    const leaving = headings.filter(({ message, who, to }) => {
      const at = branch.findIndex(({ id }) => id === message);
      // Somebody who has said something since is still here.
      const isGone = at >= 0 && !branch.slice(at + 1).some(({ from }) => speakerId(from) === who);
      return isGone && this.company.includes(who) && !same(to, stamp?.place ?? "");
    });
    if (leaving.length === 0) return;
    const ids = leaving.map(({ who }) => who);
    if (!(await story.trySave([], (now) => placed(now, ids, "away")))) return;
    const others = this.news.filter((one) => one.what === "moved" || !ids.includes(one.who));
    const left = leaving.map(({ who, to, secret }) => ({
      what: "left" as const,
      who,
      ...(secret ? {} : { to }),
    }));
    this.news = [...others, ...left];
  }

  // What the user corrects

  private drop(...gone: readonly Passing[]): void {
    this.news = this.news.filter((one) => !gone.includes(one));
  }

  /** They have not left, or not come. */
  async notYet(one: Extract<Passing, { what: "left" | "came" }>): Promise<void> {
    const back = one.what === "left" ? "stage" : "away";
    if (one.what === "left") await this.options.ledger().stays(one.who);
    if (await this.story.trySave([], (now) => placed(now, [one.who], back))) this.drop(one);
  }

  /** The host lets them into the scene. */
  async letIn(one: Extract<Passing, { what: "waits" }>): Promise<void> {
    if (await this.story.trySave([], (now) => placed(now, [one.who], "stage"))) this.drop(one);
  }

  /** The story is still where it was. */
  async notMoved(one: Extract<Passing, { what: "moved" }>): Promise<void> {
    const came = this.news.filter(
      (other) => (other.what === "came" || other.what === "waits") && other.message === one.message,
    );
    const ids = came.flatMap((other) => (other.what === "came" ? [other.who] : []));
    const messages = () => {
      const now = this.story.find(one.message);
      if (!now) return [];
      const stamp = { ...one.before, time: now.stamp?.stamp.time || one.before.time };
      return [{ ...now, stamp: { stamp, by_hand: true } }];
    };
    this.known = undefined;
    if (await this.story.trySave(messages, (now) => placed(now, ids, "away"))) this.drop(one, ...came);
  }

  /** Who can have stayed behind when the scene moved: not whoever has spoken since. */
  couldStay({ message }: Extract<Passing, { what: "moved" }>): string[] {
    const since = this.since(message);
    return this.company.filter((who) => !since.some(({ from }) => speakerId(from) === who));
  }

  /** They did not come along, so they have heard nothing of what was said there. */
  async leaveBehind(one: Extract<Passing, { what: "moved" }>, who: readonly string[]): Promise<void> {
    const messages = () =>
      this.since(one.message).flatMap(({ id }) => {
        const now = this.story.find(id);
        return now ? [{ ...now, present: without(now.present, who) }] : [];
      });
    this.known = undefined;
    await this.story.trySave(messages, (now) => placed(now, who, "away"));
  }

  private since(message: string): readonly SavedMessage[] {
    const at = this.story.branch.findIndex(({ id }) => id === message);
    return at < 0 ? [] : this.story.branch.slice(at);
  }
}

const without = (present: Present, who: readonly string[]): Present =>
  present === "unknown" ? present : { known: present.known.filter((one) => !who.includes(one)) };

const placed = (
  now: SavedRoleplay,
  who: readonly string[],
  place: "stage" | "away",
): SavedRoleplay => ({
  ...now,
  cast: now.cast.map((one) =>
    who.includes(one.piece) && one.piece !== now.playing ? { ...one, place } : one,
  ),
});
