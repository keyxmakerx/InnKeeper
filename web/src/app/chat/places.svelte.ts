import { SvelteSet } from "svelte/reactivity";
import { goesSomewhere, joinGroups, splitGroup, unheard } from "../../engine";
import { isRoom, isSamePlace, storyMap } from "../../engine/map";
import type { Gone } from "../../engine/types/Gone";
import type { MapQuestion } from "../../engine/types/MapQuestion";
import type { ReplyEnd } from "../../engine/types/ReplyEnd";
import type { MapPlace } from "../../protocol/MapPlace";
import type { MessageStamp } from "../../protocol/MessageStamp";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Stamp } from "../../protocol/Stamp";
import type { Data } from "../data";
import { type MapOthers, MapPage } from "../map/page.svelte";
import { isOn } from "../map/people";
import type { StoryMemory } from "../memory/memory.svelte";
import { backWhere, goneFrom, groupOf, groupThatHeard, isHeardIn, isPersona, isPlayers, moved, type Moves, peopleIn, unmoved, withArrival, without, withIn } from "./groups";
import { calledFor, spokenToAway } from "./happens";
import type { StoryLedger } from "./ledger.svelte";
import { stampFor } from "./stamps";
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
  /** `behind` is the message with which the story moved on without them. */
  /** `stays` says that it was the user who went away from them with that message. */
  | { what: "left"; who: string; to?: string; behind?: string; stays?: true }
  /** The user's words may say that they go there. */
  | { what: "way"; message: string; place: string }
  /** Another person's persona went off, or somebody with them. */
  | { what: "went"; who: string }
  /** Another person's persona did not come along. */
  | { what: "stayed"; who: string }
  | { what: "came"; who: string; message: string }
  /** Another group is at the same place, and all are together from now on. */
  | { what: "met"; people: readonly string[]; message: string }
  /** The story is in two places at once, which it was not when it was opened. Said once. */
  | { what: "split" }
  /** In a story with others somebody is where a group is, and the host lets them in. */
  | { what: "waits"; who: string; message: string };

/** Somebody who sets out, by a line of the Ledger. */
export interface Heading {
  message: string;
  who: string;
  to: string;
  secret: boolean;
}

/** Where everybody really is at one message, whoever knows it, as far as one
 * persona knows the places. */
type Scene = ReadonlyMap<string, MapPlace>;

interface Options {
  data: Data;
  id: string;
  story: Story;
  memory: StoryMemory;
  ledger: () => StoryLedger;
  /** While several people play the story. */
  others?: () => MapOthers | undefined;
  /** Two groups are about to be one. What it gives is called once they are. */
  meeting?: (group: string | null, other: string | null) => () => void;
  /** Whether others are playing in it too. */
  isShared: () => boolean;
}

const plain = (name: string) =>
  name.trim().toLowerCase().replace(/^(the|an?)\s+/, "").replace(/\s+/g, " ");
/** Whether two names say the same place, as far as the words go. */
export const isSameName = (one: string, two: string) => plain(one) === plain(two);

/** What is told in a message and not said aloud in it. */
const toldIn = (text: string): string => text.replace(/"[^"\n]*"?|[“„][^“”\n]*[“”]?|«[^»\n]*»?/g, " | ");

/** Where in the text somebody goes to this, or -1. A name of several words counts
 * without its first ones too, as "the clock shop" does for "Ruth's clock shop". */
export function goesTo(told: string, name: string, isSomebody = false): number {
  const words = plain(name).split(" ");
  const names = words.flatMap((_, at) => (at === 0 || words.length - at > 1 ? [words.slice(at).join(" ")] : []));
  const text = told.toLowerCase().replace(/’/g, "'");
  for (const one of names) {
    const exact = one.replace(/’/g, "'").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const way = `\\b(?:to|into|onto|inside|towards?|enter|reach|find|visit${isSomebody ? "" : "|for"})\\s+(?:(?:the|an?|my|our|his|her|their)\\s+)?${exact}(?![\\p{L}\\p{N}]|'s)`;
    const found = [...text.matchAll(new RegExp(way, "gu"))].at(-1);
    if (found) return found.index;
  }
  return -1;
}

/** What makes a place another one than the one it is named by: "the road to the mill". */
const BESIDE =
  /\b(?:to|towards?|from|behind|outside|near|by|beside|before|above|over|below|under|beyond|past|opposite|around|between|in front of)\b/;

/** Whether one name only says the other more closely: "the common room of the inn"
 * and "the inn", or "the old harbour" and "harbour". */
export function isSaidCloser(one: string, two: string): boolean {
  const [short = "", long = ""] = [plain(one), plain(two)].sort((a, b) => a.length - b.length);
  if (!short || short === long) return short === long;
  const rest = long.startsWith(short) ? long.slice(short.length) : "";
  if (long.endsWith(` ${short}`)) return !BESIDE.test(long.slice(0, -short.length));
  return /^(?: (?:of|in|inside) |[,:]| \()/.test(rest);
}

/** The rooms in a name: "the common room" in "The Lantern Inn, the common room". */
const roomsIn = (place: string): string[] => place.split(/,|\b(?:of|in|inside|at)\b/i).filter(isRoom).map(plain);

/** Whether these names say the same place for somebody who waits there. In a house it is
 * the room that counts. */
function isBackAt(place: string, at: string): boolean {
  const rooms = roomsIn(place);
  const others = roomsIn(at);
  if (rooms.length === 0 && others.length === 0) return isSaidCloser(place, at);
  return others.some((room) => rooms.includes(room));
}

/** Whether somebody was left at this place when the story went on elsewhere without them.
 * Whoever went away by themselves was not. */
function wasLeftIn(who: string, place: string, earlier: readonly SavedMessage[]): boolean {
  const isThere = (at: string) => isBackAt(place, at);
  let at = "";
  let last: string | undefined;
  let since: string | undefined;
  for (const { stamp, present } of earlier) {
    at = stamp?.stamp.place || at;
    if (present === "unknown" || present.known.includes(who)) [last, since] = [at, undefined];
    else since ??= at;
  }
  return !!last && !!since && isThere(last) && !isThere(since);
}

/** The name of a place inside a sentence: "the harbour" and not "The harbour". */
export const placeInWords = (name: string): string =>
  name.replace(/^(The|An?) /, (article) => article.toLowerCase());

/** The message box with the way to a place at its end. */
export function withWay(place: string, draft: string): { words: string; text: string } {
  const words = `I go to ${placeInWords(place)}.`;
  return { words, text: draft.trim() ? `${draft.trimEnd()}\n\n${words}` : words };
}

/** Whom a reply moves here, and who waits for the host to let them in. */
export interface Coming extends Moves {
  waits: string | null;
  /** Those of `leaves` without whom the story has moved on. They did not hear it. */
  behind: readonly string[];
  missing: readonly string[] | null;
}

/** What a reply says about who comes and goes. */
export type SaidMoves = Pick<ReplyEnd, "enters" | "leaves" | "behind" | "missing">;

/** The message box without it. What was written beside it stays. */
export const withoutWay = (draft: string, words: string): string =>
  draft.endsWith(words) ? draft.slice(0, -words.length).trimEnd() : draft;

/** "Mara, Tom and Wren" */
export const inOneLine = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/**
 * Where the open story is on its map, and who comes and goes with it. Asks no AI
 * for anything: it follows what replies and the Ledger say. Without a map only
 * replies say who comes and goes.
 */
export class StoryPlaces {
  /** Everything that the persona knows of the map. */
  readonly map: MapPage;
  going = $state.raw<Going>();
  /** What to tell the user, until they write on. */
  news = $state.raw<readonly Passing[]>([]);

  private readonly story: Story;
  /** Who came and went with a reply, and in which group, while the page is open. */
  private readonly moves = new Map<string, { group: string | null; moves: Moves }>();
  /** Who came by the map, because a message brought the group to them, and what they
   * were before. */
  private readonly metOnTheWay = new Map<string, { group: string | null; came: SavedRoleplay["cast"] }>();
  /** Whom the user has just kept out. They don't come straight back. */
  private readonly keptOut = new SvelteSet<string>();
  /** Who was not in the last list of those who are here, and which reply it was. */
  private readonly missing = new Map<string | null, { message: string; who: readonly string[] }>();
  private hasSplit = false;
  /** The newest one, for the next message. A long story takes a while to go through. */
  private known: { message: string | undefined; persona: string; scene: Scene } | undefined;

  constructor(private readonly options: Options) {
    const { data, id, story, memory } = options;
    this.story = story;
    story.withoutLeavers = (now, message) => this.withoutLeavers(now, message);
    this.map = new MapPage(data, id, { story, memory }, options.others);
  }

  async open(): Promise<void> {
    await this.map.open();
    // Whoever opens a story that is split already has been told.
    this.hasSplit = !!this.story.saved?.elsewhere.length;
  }

  close(): void {
    this.map.close();
    this.going = undefined;
    this.news = [];
    this.known = undefined;
    this.moves.clear();
    this.missing.clear();
    this.metOnTheWay.clear();
    this.keptOut.clear();
  }

  get on(): boolean {
    return this.story.saved?.map.on ?? false;
  }

  // Going somewhere

  /** Who is here with the user, and can be taken along or left behind. Those whom
   * a person plays only if the group may split up. */
  get company(): string[] {
    const { saved, stage } = this.story;
    return saved?.may_split ? stage : stage.filter((one) => !saved || !isPersona(saved, one));
  }

  /** Gives the message box as it is with the way there in it. */
  goTo(name: string, draft: string): string {
    // An imported one can go over two lines, which a stamp cannot.
    const place = name.replace(/\s*[\r\n]\s*/g, " ").trim();
    const { words, text } = withWay(place, this.withoutWords(draft));
    this.going = { place, words, stays: this.company.filter((one) => this.isOthers(one)) };
    return text;
  }

  /** Whoever another person plays comes along only if somebody ticks them. */
  private isOthers(who: string): boolean {
    const { saved } = this.story;
    return !!saved && isPlayers(saved, who);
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
    return going ? withoutWay(draft, going.words) : draft;
  }

  /** What a message that goes there carries, and who is still in the scene. */
  arrive({ place, stays }: Going): {
    message: Pick<SavedMessage, "stamp" | "present">;
    change: (now: SavedRoleplay) => SavedRoleplay;
  } {
    const { stamp, present } = this.story;
    const id = crypto.randomUUID();
    return {
      message: {
        stamp: { stamp: { time: stamp?.time ?? "", place }, by_hand: true },
        present: without(present, stays),
      },
      change: (now) => parted(now, null, stays, id),
    };
  }

  /** The user has written on. `went` says that they went somewhere with it. */
  sent(went: boolean): void {
    this.news = [];
    this.keptOut.clear();
    if (went) this.going = undefined;
    this.tellSplit();
  }

  /** Another person has taken these somewhere else, without whom the user plays. */
  went(who: readonly string[]): void {
    const others = this.news.filter((one) => !("who" in one) || !who.includes(one.who));
    this.news = [...others, ...who.map((one) => ({ what: "went" as const, who: one }))];
    this.tellSplit();
  }

  /** They have left the story, so nothing is told of them any more. */
  forget(who: string): void {
    const news = this.news.flatMap((one): Passing[] => {
      if ("who" in one) return one.who === who ? [] : [one];
      if (one.what !== "met" || !one.people.includes(who)) return [one];
      const people = one.people.filter((id) => id !== who);
      return people.length > 0 ? [{ ...one, people }] : [];
    });
    if (JSON.stringify(news) !== JSON.stringify(this.news)) this.news = news;
  }

  /** Says once that there are two places now, because it costs more. */
  private tellSplit(): void {
    if (this.hasSplit || !this.story.saved?.elsewhere.length) return;
    this.hasSplit = true;
    this.news = [...this.news, { what: "split" }];
  }

  /**
   * The whole time and place for the next message of a group, while there are
   * others. Without it the group would go by what holds somewhere else.
   */
  stampFor(group: string | null): MessageStamp | null {
    const { saved, branch } = this.story;
    return saved ? stampFor(saved, branch, group) : null;
  }

  // What a reply says about who comes and goes

  /** Who comes and goes with a reply, before it is saved. In a story with others the
   * host lets people in, because that cannot be taken back there. */
  movesOf(
    { enters, leaves, behind, missing }: SaidMoves,
    group: string | null,
    /** The reply that this one takes the place of. */
    instead?: string,
  ): Coming {
    const { saved } = this.story;
    const isThere = (who: string | null): who is string =>
      !!saved && who !== null && !isPersona(saved, who) && saved.cast.some(({ piece }) => piece === who);
    const here = saved ? peopleIn(saved, group) : [];
    const comes = isThere(enters) && !here.includes(enters) && !this.keptOut.has(enters) ? enters : null;
    // Whoever is with another group is there.
    const free = comes && groupOf(saved!, comes) === null ? comes : null;
    const waits = this.options.isShared() ? free : null;
    // Forgotten once is a slip. Whoever is missing twice has left, also without a word.
    const before = this.missing.get(group);
    const again = before && before.message !== instead ? before.who.filter((who) => missing?.includes(who)) : [];
    return {
      enters: waits ? null : free,
      waits,
      leaves: [leaves, ...behind, ...again].filter((who) => isThere(who)).filter((who) => here.includes(who)),
      behind,
      missing,
    };
  }

  /** Tells of it once the reply is saved. */
  tell(message: string, group: string | null, { enters, waits, leaves, behind, missing }: Coming): void {
    if (missing) this.missing.set(group, { message, who: missing });
    if (enters || leaves.length) this.moves.set(message, { group, moves: { enters, leaves } });
    const isHere = group === null;
    const about = [waits, ...(isHere ? [enters, ...leaves] : [])];
    const others = this.news.filter((one) => !("who" in one) || !about.includes(one.who));
    this.news = [
      ...others,
      ...(isHere ? leaves.map((who) => ({ what: "left" as const, who, ...(behind.includes(who) ? { behind: message } : {}) })) : []),
      ...(isHere && enters ? [{ what: "came" as const, who: enters, message }] : []),
      ...(waits ? [{ what: "waits" as const, who: waits, message }] : []),
    ];
  }

  /** The roleplay as it was before a reply that is written again. Undefined if nobody
   * came or went with it, as far as this page knows. */
  before(message: string): ((now: SavedRoleplay) => SavedRoleplay) | undefined {
    const known = this.moves.get(message);
    const met = this.metOnTheWay.get(message);
    if (!known && !met) return undefined;
    return (now) => {
      const without = met ? backWhere(now, met.group, met.came) : now;
      return known ? unmoved(without, known.group, known.moves) : without;
    };
  }

  /** The roleplay without whoever left with a message, as far as this page knows. */
  private withoutLeavers(now: SavedRoleplay, message: string): SavedRoleplay {
    const known = this.moves.get(message);
    return known ? moved(now, known.group, { enters: null, leaves: known.moves.leaves }) : now;
  }

  /** What changes in the roleplay when another version of a message is shown. */
  between(from: string, to: string): ((now: SavedRoleplay) => SavedRoleplay) | undefined {
    const back = this.before(from);
    const known = this.moves.get(to);
    const met = this.metOnTheWay.get(to);
    if (!back && !known && !met) return undefined;
    return (now) => {
      const before = back?.(now) ?? now;
      const after = known ? moved(before, known.group, known.moves) : before;
      return met ? withIn(after, met.group, met.came.map(({ piece }) => piece)) : after;
    };
  }

  // Following the story

  private scene(messages: readonly SavedMessage[], persona: string): Scene | undefined {
    const message = messages.at(-1)?.id;
    const { known } = this;
    if (known && known.message === message && known.persona === persona) return known.scene;
    const question = this.map.question();
    if (!question) return undefined;
    // Two people meet whether the persona expected it or not.
    const settings = { ...question.settings, everyone: true };
    const whose = persona === question.persona ? {} : { persona, memories: this.options.memory.knownTo(persona) };
    const { people } = storyMap({ ...question, ...whose, settings, messages: [...messages] });
    const scene = new Map(people.flatMap((one) => (one.at ? [[one.id, one.at] as const] : [])));
    this.known = { message, persona, scene };
    return scene;
  }

  /** Both names can be one place: by their words, or because one lies in the other. */
  private isReworded(place: string, before: string, from: MapPlace | undefined, to: MapPlace): boolean {
    return isSaidCloser(place, before) || (!!from && (this.lies(from, to) || this.lies(to, from)));
  }

  /** Whether a place lies somewhere inside another, as far as the persona knows. */
  private lies(place: MapPlace, outer: MapPlace): boolean {
    // A house that only the drawing knows does not decide who has gone somewhere.
    const maps = this.map.maps.atlas.maps.filter((map) => !map.laid_out);
    const around = (one: MapPlace) => {
      const map = maps.find((other) => isOn(other, one));
      return map?.within.find((inner) => inner.place === one)?.inside ?? map?.inside;
    };
    const seen = new Set([place]);
    for (let at = around(place); at && !seen.has(at); at = around(at)) {
      if (at === outer) return true;
      seen.add(at);
    }
    return false;
  }

  /** Sees whether this newest message has moved its group, and lets those in who
   * are there. Call it once it is saved, and before anybody answers it. */
  async follow(message: SavedMessage, byHand = false): Promise<void> {
    const { story } = this;
    const { saved, branch } = story;
    if (!saved || !this.on || message.out_of_character) return;
    const at = branch.findIndex(({ id }) => id === message.id);
    if (at < 0) return;
    const group = groupThatHeard(saved, message);
    const isHere = group === null;
    const earlier = branch.slice(0, at);
    const before =
      saved.elsewhere.length > 0
        ? story.stampIn(group, message.after)
        : earlier.findLast(({ stamp }) => stamp)?.stamp?.stamp;
    const place = message.stamp?.stamp.place;
    const isElsewhere = !!place && !isSameName(place, before?.place ?? "");
    const others = new Set(saved.elsewhere.flatMap(({ people }) => people));
    // Whoever has just left with this message does not come straight back.
    const left = this.moves.get(message.id)?.moves.leaves ?? [];
    const absent = saved.cast.filter(
      (one) =>
        one.place !== "stage" &&
        !others.has(one.piece) &&
        !left.includes(one.piece) &&
        !isPersona(saved, one.piece),
    );
    if (!isElsewhere && absent.length === 0 && others.size === 0) return;
    const who = isHere ? saved.playing : peopleIn(saved, group).find((one) => isPersona(saved, one))!;
    const then = this.scene(earlier, who);
    const now = this.scene(branch.slice(0, at + 1), who);
    const [from, to] = [then?.get(who), now?.get(who)];
    if (!then || !now || !to) return;
    const hasMoved = from !== to;
    // From one room to another somebody can stay behind too, though the house is one place.
    const isNews = isElsewhere && (hasMoved || isRoom(place));
    if (isNews && before?.place && !byHand && isHere && !this.isReworded(place, before.place, from, to)) {
      const moved = { what: "moved" as const, message: message.id, place, before };
      this.news = [...this.news.filter(({ what }) => what !== "moved" && what !== "way"), moved];
    }
    // Back where somebody was left, they are there, though a house is one place on the map.
    const isBack = (one: string) =>
      isElsewhere && others.size === 0 && !this.keptOut.has(one) && wasLeftIn(one, place, earlier);
    // Whoever else was beside the persona all along and is not in the scene stays out.
    const came = absent
      .map(({ piece }) => piece)
      .filter((one) => now.get(one) === to && (hasMoved || then.get(one) !== from || isBack(one)));
    if (came.length > 0) await this.comeIn(message, group, came, came.filter(isBack));
    if (hasMoved || isElsewhere) await this.meet(message, group, who);
  }

  /** Lets those in to whom the user speaks in this message, if they are close by. Call it
   * before anybody answers it. */
  async callIn(message: SavedMessage): Promise<void> {
    const { story } = this;
    const { saved } = story;
    if (!saved || message.out_of_character || story.branch.at(-1)?.id !== message.id) return;
    const isClose = (who: string) => saved.cast.some(({ piece, place }) => piece === who && place === "nearby");
    const called = calledFor(story)
      .filter(({ id, isSpokenTo }) => isSpokenTo && isClose(id) && !this.keptOut.has(id))
      .map(({ id }) => id);
    // "I go back to the kitchen. Marta, look at this." She is in the kitchen, so they are too.
    // But not with "Marta, how do I get to the kitchen?": here no AI judges whether they go.
    const way = goesSomewhere(message.text) ? this.mayGo(message) : undefined;
    const met = way ? called.filter((who) => !this.isKnownNear(who) && this.isKnownAt(who, way, message.id)) : [];
    if (way && met.length > 0) {
      await this.arriveAt(message.id, way);
      // Whoever came into the scene with that was spoken to, so they have heard it.
      const present = met.filter((who) => story.stage.includes(who));
      const heard = () => {
        const now = story.find(message.id);
        return now ? [{ ...now, present: present.reduce(withArrival, now.present) }] : [];
      };
      if (present.length > 0 && !(await story.trySave(heard, (now) => now))) return;
    }
    const near = called.filter((who) => !story.stage.includes(who) && this.isKnownNear(who));
    if (near.length > 0) await this.comeIn(message, null, near, near);
  }

  /** The user has gone away with this message, by the scene director's word. Alone, the
   * others stay where they were and have not heard it, as when somebody is not taken along
   * by hand. Call it before anybody answers. */
  async goWith(message: SavedMessage, how: Gone): Promise<void> {
    const now = this.story.find(message.id);
    if (!now || this.options.isShared() || this.story.branch.at(-1)?.id !== message.id) return;
    const place = this.placeIn(now);
    const met = new Set(this.metOnTheWay.get(message.id)?.came.map(({ piece }) => piece));
    const stays = how === "alone" ? this.company.filter((one) => !this.isOthers(one) && !met.has(one)) : [];
    if (stays.length > 0 && !(await this.behind(message.id, stays, null))) return;
    if (place) await this.arriveAt(message.id, place);
    // By the map they can be there as well.
    const left = stays.filter((who) => !this.story.stage.includes(who));
    this.news = [...this.news, ...left.map((who) => ({ what: "left" as const, who, behind: message.id, stays: true as const }))];
  }

  /** The place to which this message may say that the user goes. */
  mayGo(message: SavedMessage): string | undefined {
    const now = this.story.find(message.id);
    const place = now && !now.out_of_character && !this.options.isShared() ? this.placeIn(now) : undefined;
    // Not where they are already.
    return place && isSameName(place, this.story.stampIn(null)?.place ?? "") ? undefined : place;
  }

  /** Offers to go there. */
  offerWay(message: SavedMessage): void {
    const place = this.mayGo(message);
    if (place) this.news = [...this.news, { what: "way", message: message.id, place }];
  }

  /** The user says that they did go there. */
  async goThere(one: Extract<Passing, { what: "way" }>): Promise<void> {
    this.drop(one);
    await this.arriveAt(one.message, one.place);
  }

  /** The other place that this message says the user goes to, if the persona knows one by
   * that name, or knows where somebody is to whom they go. The last one counts. */
  private placeIn({ id, text, after }: SavedMessage): string | undefined {
    if (!this.on) return undefined;
    const { story, map } = this;
    const before = story.stampIn(null, after)?.place;
    const told = toldIn(text);
    const isOther = (name: string) => !!before && !isSameName(name, before);
    const known = map.knownByName(id);
    const places = known.map(({ name }) => ({ name, at: goesTo(told, name) }));
    const question = map.question();
    const messages = question?.messages.filter((one) => one.id !== id) ?? [];
    const { people } = question ? storyMap({ ...question, messages, settings: { ...question.settings, everyone: false } }) : { people: [] };
    const persons = people.flatMap((one) => {
      const name = known.find(({ place }) => place === one.at)?.name;
      if (!name || story.stage.includes(one.id)) return [];
      const [first = ""] = story.nameOf({ character: one.id }).split(" ");
      return [{ name, at: first ? goesTo(told, first, true) : -1 }];
    });
    const found = [...places, ...persons].filter(({ name, at }) => at >= 0 && isOther(name));
    // Of two at the same words the longer name says more.
    const name = found.sort((a, b) => b.at - a.at || b.name.length - a.name.length)[0]?.name;
    // As the story itself writes it, with its article.
    const stamps = story.branch.map(({ stamp }) => stamp?.stamp.place ?? "");
    return name && (stamps.findLast((one) => isSameName(one, name)) ?? name);
  }

  /** The story is at another place since this message, by the user's own words. */
  private async arriveAt(id: string, place: string): Promise<void> {
    const { story } = this;
    const message = story.find(id);
    const before = message && story.stampIn(null, message.after);
    if (!before || isSameName(place, before.place)) return;
    const stays = this.since(id).filter(({ stamp }) => !!stamp && isSameName(stamp.stamp.place, before.place));
    const ids = [id, ...stays.map((one) => one.id).filter((one) => one !== id)];
    const arrived = () =>
      ids.flatMap((one) => {
        const now = story.find(one);
        const time = now?.stamp?.stamp.time || before.time;
        return now ? [{ ...now, stamp: { stamp: { time, place }, by_hand: true } }] : [];
      });
    this.known = undefined;
    if (!(await story.trySave(arrived, (now) => now))) return;
    const moved = { what: "moved" as const, message: id, place, before };
    this.news = [...this.news.filter(({ what }) => what !== "moved" && what !== "way"), moved];
    await this.follow(story.find(id)!, true);
  }

  /** Whether they can hear the persona, as far as the persona knows. Without a map it is
   * enough that they are close by. */
  private isKnownNear(who: string): boolean {
    const question = this.on ? this.map.question() : undefined;
    if (!question) return true;
    const { people } = storyMap({ ...question, settings: { ...question.settings, everyone: false } });
    const at = (one: string) => people.find(({ id }) => id === one)?.at;
    const [here, there] = [at(question.persona), at(who)];
    // Where the map knows no place for the persona it says nothing about who is near.
    if (!here) return true;
    return !!there && (here === there || this.lies(here, there) || this.lies(there, here));
  }

  /** Whether the persona knows that they are at the place that this message names. */
  private isKnownAt(who: string, place: string, message: string): boolean {
    const question = this.map.question();
    if (!question) return false;
    const { people } = storyMap({ ...question, settings: { ...question.settings, everyone: false } });
    const last = people.find(({ id }) => id === who);
    const known = this.map.knownByName(message).filter(({ name }) => isSameName(name, place));
    return known.some((one) => one.place === last?.at || one.place === last?.room);
  }

  /** `back` are those of them who were there all along, and have heard this message. */
  private async comeIn(message: SavedMessage, group: string | null, came: string[], back: string[]): Promise<void> {
    if (this.options.isShared()) {
      // In the scene the others would get to know them, and that cannot be taken back.
      const others = this.news.filter((one) => !("who" in one) || !came.includes(one.who));
      const waiting = came.map((who) => ({ what: "waits" as const, who, message: message.id }));
      this.news = [...others, ...waiting];
      return;
    }
    const before = this.story.saved?.cast.filter(({ piece }) => came.includes(piece)) ?? [];
    const heard = () => {
      const now = this.story.find(message.id);
      return now && back.length > 0 ? [{ ...now, present: back.reduce(withArrival, now.present) }] : [];
    };
    if (!(await this.story.trySave(heard, (now) => withIn(now, group, came)))) return;
    this.metOnTheWay.set(message.id, { group, came: before });
    if (group !== null) return;
    const others = this.news.filter((one) => !("who" in one) || !came.includes(one.who));
    const arrivals = came.map((who) => ({ what: "came" as const, who, message: message.id }));
    this.news = [...others, ...arrivals];
  }

  /** Whoever comes to where another group is joins them. Their time holds there.
   * `persona` is one of those who came. */
  private async meet(message: SavedMessage, group: string | null, persona: string): Promise<void> {
    const { story } = this;
    const { saved } = story;
    const question = this.map.question();
    if (!saved || !question) return;
    const at = question.messages.findIndex(({ id }) => id === message.id);
    const asked = { ...question, persona, messages: question.messages.slice(0, at + 1) };
    const place = message.stamp?.stamp.place ?? "";
    const other = this.whoIsAt(asked, group);
    if (other === undefined) return;
    const people = peopleIn(saved, group === null ? other : group);
    const time = story.stampIn(other)?.time;
    const joined = this.options.meeting?.(group, other);
    const arriving = () => {
      const now = story.find(message.id);
      return now && time && place ? [{ ...now, stamp: { stamp: { time, place }, by_hand: true } }] : [];
    };
    // The one on stage stays it, whoever comes to whom.
    if (!(await story.trySave(arriving, (now) => joinGroups(now, other, group)))) return;
    joined?.();
    if (group === null || other === null) {
      const others = this.news.filter((one) => one.what !== "went" || !people.includes(one.who));
      this.news = [...others, { what: "met", people, message: message.id }];
    }
  }

  /** Lets those leave their group who set out, by what the Ledger has just noted. */
  async setOut(headings: readonly Heading[]): Promise<void> {
    const { story } = this;
    const { saved, branch } = story;
    if (!this.on || !saved) return;
    const way = branch.flatMap(({ ledger }) => ledger.changes).findLast(({ whose, line }) => whose === saved.playing && line === "heading")?.now;
    const own = groupOf(saved, saved.playing);
    const leaving = headings.flatMap(({ message, who, to, secret }) => {
      const at = branch.findIndex(({ id }) => id === message);
      // Somebody who has said something since is still here.
      const isGone = at >= 0 && !branch.slice(at + 1).some(({ from }) => speakerId(from) === who);
      const group = groupOf(saved, who);
      if (!isGone || isPersona(saved, who) || !peopleIn(saved, group).includes(who)) return [];
      if (isSameName(to, story.stampIn(group)?.place ?? "")) return [];
      // They walk along with whom the user plays.
      if (group === own && typeof way === "string" && isSameName(to, way)) return [];
      // By the last list of those who are here they have not left yet.
      const list = this.missing.get(group);
      if (list && !list.who.includes(who) && branch.findIndex(({ id }) => id === list.message) >= at) return [];
      // Where to is told only if whom the user plays was there to hear it.
      const { present } = branch[at]!;
      const heard = present === "unknown" || present.known.includes(saved.playing);
      return [{ who, group, ...(secret || !heard ? {} : { to }) }];
    });
    if (leaving.length === 0) return;
    const ids = leaving.map(({ who }) => who);
    if (!(await story.trySave([], (now) => goneFrom(now, ids)))) return;
    const others = this.news.filter((one) => !("who" in one) || !ids.includes(one.who));
    // What happens in another place is not told here.
    const left = leaving
      .filter(({ group }) => group === null)
      .map(({ group: _, ...one }) => ({ what: "left" as const, ...one }));
    this.news = [...others, ...left];
  }

  // What the user corrects

  private drop(...gone: readonly Passing[]): void {
    this.news = this.news.filter((one) => !gone.includes(one));
  }

  /** Where another person's persona is, that person says. */
  canUndo(one: Passing): one is Extract<Passing, { what: "left" | "came" | "met" }> {
    const { saved } = this.story;
    if (!saved) return false;
    if (one.what === "met") return !one.people.some((id) => isPlayers(saved, id));
    return one.what === "left" || one.what === "came";
  }

  /** They have not left, or not come. */
  async notYet(one: Extract<Passing, { what: "left" | "came" | "met" }>): Promise<void> {
    if (one.what === "left") await this.options.ledger().stays(one.who);
    if (one.what === "came") this.keptOut.add(one.who);
    if ("message" in one || one.what === "left") this.forgetMoves(one.what === "met" ? [] : [one.who]);
    // With a reply that let them in they have heard what it says.
    if (one.what === "came" && !this.since(one.message).some(({ from }) => speakerId(from) === one.who)) {
      if (await this.behind(one.message, [one.who], null)) this.drop(one);
      return;
    }
    const id = crypto.randomUUID();
    // They came along after all, and have heard what was said there, and not in another place.
    const heard = () => {
      const { saved } = this.story;
      if (one.what !== "left" || !one.behind || !saved) return [];
      const since = this.since(one.behind).flatMap(({ id }) => this.story.find(id) ?? []);
      return since.filter(isHeardIn(saved, null)).map((now) => ({ ...now, present: withArrival(now.present, one.who) }));
    };
    const change = (now: SavedRoleplay) => {
      if (one.what === "met") return splitGroup(now, one.people, id);
      return one.what === "left" ? withIn(now, null, [one.who]) : goneFrom(now, [one.who]);
    };
    if (await this.story.trySave(heard, change)) this.drop(one);
  }

  /**
   * The user sends somebody out of the scene. They have heard all that was said until
   * now. Gives the way back, or nothing if it was not saved. Whom a person plays only
   * that person can take away.
   */
  async sendOut(who: string): Promise<(() => Promise<void>) | undefined> {
    const { story } = this;
    if (!story.saved || !story.stage.includes(who) || isPersona(story.saved, who)) return undefined;
    if (!(await story.trySave([], (now) => goneFrom(now, [who])))) return undefined;
    this.keptOut.add(who);
    this.forgetMoves([who]);
    this.drop(...this.news.filter((one) => "who" in one && one.who === who));
    return async () => {
      this.keptOut.delete(who);
      await story.bring(who);
    };
  }

  /** To whom the user has just spoken although they are away, to be told. Not whom the
   * user keeps out, and not of whom something is told already, such as that they left. */
  get called(): string[] {
    const isTold = (who: string) => this.news.some((one) => "who" in one && one.who === who);
    return spokenToAway(this.story).filter((who) => !this.keptOut.has(who) && !isTold(who));
  }

  /** What the user has put right is no more taken back with a reply. */
  private forgetMoves(who: readonly string[]): void {
    this.missing.clear();
    for (const [message, { group, came }] of this.metOnTheWay) {
      this.metOnTheWay.set(message, { group, came: came.filter(({ piece }) => !who.includes(piece)) });
    }
    for (const [message, { group, moves }] of this.moves) {
      const keep = (one: string | null) => (one && who.includes(one) ? null : one);
      this.moves.set(message, { group, moves: { enters: keep(moves.enters), leaves: moves.leaves.filter((one) => !who.includes(one)) } });
    }
  }

  /** The host lets them into the scene. */
  async letIn(one: Extract<Passing, { what: "waits" }>): Promise<void> {
    const message = this.story.find(one.message);
    if (!message) return this.drop(one);
    // The user can play somebody at the other place by now.
    const joined = (now: SavedRoleplay) => withIn(now, groupThatHeard(now, message), [one.who]);
    if (await this.story.trySave([], joined)) this.drop(one);
  }

  /** Where that is, if it is not the place on screen. */
  elsewhere({ message }: Extract<Passing, { what: "waits" }>): string | undefined {
    const [{ saved }, heard] = [this.story, this.story.find(message)];
    const group = saved && heard ? groupThatHeard(saved, heard) : null;
    return group === null ? undefined : this.story.stampIn(group)?.place;
  }

  /** The story is still where it was. */
  async notMoved(one: Extract<Passing, { what: "moved" }>): Promise<void> {
    const undone = ["came", "met", "waits"];
    const back = this.news.filter(
      (other) => undone.includes(other.what) && "message" in other && other.message === one.message,
    );
    const came = back.flatMap((other) => (other.what === "came" ? [other.who] : []));
    const met = back.flatMap((other) => (other.what === "met" ? [other.people] : []));
    const ids = met.map(() => crypto.randomUUID());
    // With a place that the user's own words set, answers may have gone there as well.
    const isMoved = ({ id, stamp }: SavedMessage) =>
      id === one.message || (!!stamp?.by_hand && isSameName(stamp.stamp.place, one.place));
    const messages = () =>
      this.since(one.message).filter(isMoved).flatMap(({ id }) => {
        const now = this.story.find(id);
        const stamp = { ...one.before, time: now?.stamp?.stamp.time || one.before.time };
        return now ? [{ ...now, stamp: { stamp, by_hand: true } }] : [];
      });
    const change = (now: SavedRoleplay) =>
      met.reduce((so, people, at) => splitGroup(so, people, ids[at]!), goneFrom(now, came));
    this.known = undefined;
    if (!(await this.story.trySave(messages, change))) return;
    this.drop(one, ...back);
    // Whoever came was not there, and has heard nothing of it, unless they have spoken since.
    const heard = came.filter((who) => !this.since(one.message).some(({ from }) => speakerId(from) === who));
    if (heard.length > 0) await this.behind(one.message, heard, null);
    // Nobody was left behind either.
    for (const other of this.news) {
      if (other.what === "left" && other.stays && other.behind === one.message) await this.notYet(other);
    }
  }

  /** Who can have stayed behind when the scene moved: not whoever has spoken since.
   * Whom the user plays is one of them. */
  couldStay({ message }: Extract<Passing, { what: "moved" }>): string[] {
    const { saved } = this.story;
    if (!saved) return [];
    const since = this.since(message);
    const all = saved.may_split ? [saved.playing, ...this.company] : this.company;
    return all.filter((who) => !since.some(({ from }) => speakerId(from) === who));
  }

  /** They did not come along, so they have heard nothing of what was said there,
   * and remember nothing of it. */
  async leaveBehind(one: Extract<Passing, { what: "moved" }>, who: readonly string[]): Promise<void> {
    const isOut = who.includes(this.story.saved?.playing ?? "");
    if (!(await this.behind(one.message, who, null))) return;
    // The story has not moved for whoever stays.
    if (isOut) this.news = this.news.filter((other) => !("message" in other) || other.message !== one.message);
    this.tellSplit();
  }

  /** Another person's persona did not go along with this message after all. Nothing
   * happens if they have written since, or were not taken along with it. */
  async stays(message: string, who: string): Promise<void> {
    const { story } = this;
    const { saved } = story;
    const moved = story.find(message);
    if (!saved?.may_split || !moved || moved.present === "unknown" || !moved.present.known.includes(who)) return;
    const since = this.since(message);
    if (since.length === 0 || since.some(({ from }) => speakerId(from) === who)) return;
    const group = groupOf(saved, who);
    const place = moved.stamp?.stamp.place;
    const before = story.stampIn(group, moved.after)?.place;
    if (!place || (before && isSameName(place, before))) return;
    if (!(await this.behind(message, [who], group))) return;
    if (group === null) this.news = [...this.news, { what: "stayed", who }];
    this.tellSplit();
    await this.beside(who);
  }

  /** Takes these out of all that was said in their group since a message. */
  private async behind(message: string, who: readonly string[], group: string | null): Promise<boolean> {
    const since = this.since(message).filter(({ present }) => {
      return present !== "unknown" && who.some((id) => present.known.includes(id));
    });
    const messages = () =>
      since.flatMap(({ id }) => {
        const now = this.story.find(id);
        return now ? [who.reduce(unheard, now)] : [];
      });
    const id = crypto.randomUUID();
    const isOut = who.includes(this.story.saved?.playing ?? "");
    this.known = undefined;
    const isSaved = await this.story.trySave(messages, (now) =>
      parted(now, group, isOut ? peopleIn(now, group).filter((id) => !who.includes(id)) : who, id),
    );
    if (!isSaved) return false;
    const ids = since.map(({ id }) => id);
    if (ids.length === 0) return true;
    const { memory } = this.options;
    await Promise.all(who.map((one) => memory.act({ type: "unheard", who: one, messages: ids })));
    return true;
  }

  /** Whoever stays where others are who stayed before is with them. */
  private async beside(persona: string): Promise<void> {
    const { story } = this;
    const { saved } = story;
    const question = this.map.question();
    if (!saved || !question) return;
    const group = groupOf(saved, persona);
    const other = this.whoIsAt({ ...question, persona }, group);
    if (other === undefined) return;
    const joined = this.options.meeting?.(group, other);
    if (await story.trySave([], (now) => joinGroups(now, other, group))) joined?.();
  }

  /** Another group at the place of the persona that the question is about. */
  private whoIsAt(question: MapQuestion, group: string | null): string | null | undefined {
    const { saved } = this.story;
    if (!saved) return undefined;
    return [null, ...saved.elsewhere.map(({ id }) => id)].find((one) => {
      if (one === group) return false;
      // Nobody is told the answer before they meet.
      const other = peopleIn(saved, one).find((id) => isPersona(saved, id));
      return other !== undefined && isSamePlace(question, other);
    });
  }

  private since(message: string): readonly SavedMessage[] {
    const at = this.story.branch.findIndex(({ id }) => id === message);
    return at < 0 ? [] : this.story.branch.slice(at);
  }
}

/** The roleplay with a group in two places. Characters who are left with nobody
 * whom a person plays are away. `id` is for a new group. */
const parted = (
  now: SavedRoleplay,
  group: string | null,
  away: readonly string[],
  id: string,
): SavedRoleplay =>
  away.some((one) => isPersona(now, one))
    ? splitGroup(now, peopleIn(now, group).filter((one) => !away.includes(one)), id)
    : goneFrom(now, away);
