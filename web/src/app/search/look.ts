/**
 * Searches stories in the browser, over what it has unlocked. Nothing of it is
 * stored, and nothing leaves: not the words, not what they find.
 */
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Speaker } from "../../protocol/Speaker";
import { isCovered } from "../chat/groups";
import { sourcesOf, storyHere } from "../chat/sources";
import { isPerson, speakerId } from "../chat/story.svelte";
import { Tree } from "../chat/tree";
import type { Data, Item } from "../data";
import { excerpt, fold, hasAll, hasAny, type Part } from "./words";

export interface Hit {
  message: string;
  who: string;
  /** The story's own time, or the date it was written. Empty if neither is known. */
  when: string;
  /** `version`: beside a message of the branch on screen. `branch`: on any other. */
  where: "here" | "version" | "branch";
  /** Kept from every AI. */
  hidden: boolean;
  parts: Part[];
}

export interface Hits {
  /** The newest first, and not more than were asked for. */
  hits: Hit[];
  /** How many there are in all. */
  count: number;
  /** Something that is covered for this person has them too. Nothing else is said of it. */
  covered: boolean;
}

/** The messages of one story, unlocked. Let go of it when the search is over. */
export interface OpenStory {
  saved: SavedRoleplay;
  tree: Tree;
  /** The newest first. */
  messages: readonly SavedMessage[];
  /** The ids of the branch on screen. */
  here: ReadonlySet<string>;
  /** Something is missing: it does not open, or has not arrived. */
  partly: boolean;
  /** What was made comparable once, for the next word. */
  folded: Map<string, string>;
}

const contentOf = <T>(item: Item<T>): T | undefined =>
  item.state === "open" ? item.content : item.last;

interface Messages {
  /** The newest first. */
  readable: readonly SavedMessage[];
  /** How many do not open. */
  lost: number;
}

/** The most signs of text that are kept from one search to the next, about 30 MB. */
const MOST_KEPT = 15_000_000;

/**
 * Stories that were unlocked for one search, in memory only, so that typing one
 * more word is quick. Forget it when nobody searches any more, and a story
 * when something in it changes.
 */
export class Unlocked {
  private readonly kept = new Map<string, Messages>();
  private size = 0;
  /** Since their messages were last asked for. */
  private readonly changed = new Set<string>();

  /** How often everything was forgotten. */
  private times = 0;

  constructor(private readonly most = MOST_KEPT) {}

  async read(data: Data, story: string): Promise<Messages> {
    const known = this.kept.get(story);
    if (known) return known;
    this.changed.delete(story);
    const { times } = this;
    const found = await messagesOf(data, story);
    const size = sizeOf(found);
    // While it was being read it may have changed, or the search may have ended.
    const isWanted = times === this.times && !this.changed.has(story);
    if (isWanted && !this.kept.has(story) && this.size + size <= this.most) {
      this.kept.set(story, found);
      this.size += size;
    }
    return found;
  }

  forget(story: string): void {
    this.changed.add(story);
    const known = this.kept.get(story);
    if (!known) return;
    this.kept.delete(story);
    this.size -= sizeOf(known);
  }

  clear(): void {
    this.times++;
    this.kept.clear();
    this.size = 0;
  }
}

const sizeOf = ({ readable }: Messages) => readable.reduce((sum, { text }) => sum + text.length, 0);

async function messagesOf(data: Data, story: string): Promise<Messages> {
  const items = await data.list<SavedMessage>("message", story);
  const readable = items.flatMap((item): SavedMessage[] => {
    const content = contentOf(item);
    if (typeof content?.text !== "string") return [];
    // As in the chat: what does not open any more goes to no AI.
    return [item.state === "open" ? content : { ...content, hidden: true }];
  });
  readable.sort((a, b) => b.written - a.written);
  return { readable, lost: items.length - readable.length };
}

export async function openStory(
  data: Data,
  saved: SavedRoleplay,
  unlocked?: Unlocked,
): Promise<OpenStory> {
  const read = await (unlocked?.read(data, saved.id) ?? messagesOf(data, saved.id));
  const { readable: messages, lost } = read;
  const tree = new Tree(messages);
  const newest = saved.newest !== null && tree.get(saved.newest) ? saved.newest : tree.latest();
  const branch = tree.branch(newest);
  return {
    saved,
    tree,
    messages,
    here: new Set(branch.messages.map(({ id }) => id)),
    partly: lost > 0 || !branch.whole || newest !== saved.newest,
    folded: new Map(),
  };
}

export interface How {
  most: number;
  nameOf: (speaker: Speaker) => string;
  /** What happened without whom this person plays. */
  covered?: (message: SavedMessage) => boolean;
  /** Only the branch on screen, for whoever cannot go to another. */
  onlyHere?: boolean;
}

export function searchIn(story: OpenStory, words: readonly string[], how: How): Hits {
  const { saved, tree, here, folded } = story;
  const { most, nameOf, covered = () => false, onlyHere = false } = how;
  const hits: Hit[] = [];
  let count = 0;
  let hasCovered = false;
  for (const message of story.messages) {
    if (onlyHere && !here.has(message.id)) continue;
    let text = folded.get(message.id);
    if (text === undefined) folded.set(message.id, (text = fold(message.text)));
    if (!hasAll(text, words)) continue;
    if (covered(message)) {
      hasCovered = true;
      continue;
    }
    count++;
    if (hits.length >= most) continue;
    const { id, from, name, hidden } = message;
    const isYou = isPerson(from) && from.persona === saved.playing;
    const beside = () => tree.versions(message).some((one) => here.has(one.id));
    hits.push({
      message: id,
      who: isYou ? "You" : (typeof from === "object" && name) || nameOf(from),
      when: timeOf(story, message, covered) || dateOf(message.written),
      where: here.has(id) ? "here" : beside() ? "version" : "branch",
      hidden,
      parts: excerpt(message.text, words),
    });
  }
  return { hits, count, covered: hasCovered };
}

/** The story's time when this was written. What is covered does not give it away. */
function timeOf(
  { saved, tree }: OpenStory,
  message: SavedMessage,
  covered: (message: SavedMessage) => boolean,
): string {
  if (saved.stamps !== "shown") return "";
  const seen = new Set<string>();
  for (let at: SavedMessage | undefined = message; at && !seen.has(at.id); ) {
    if (at.stamp && !covered(at)) return at.stamp.stamp.time;
    seen.add(at.id);
    at = at.after === null ? undefined : tree.get(at.after);
  }
  return "";
}

/** In a story of somebody else, messages have a place in line and no date. */
const EARLIEST = Date.UTC(2000, 0);
const dateOf = (written: number) =>
  written < EARLIEST ? "" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(written);

export interface StoryFound extends Hits {
  id: string;
  name: string;
  /** Whose names have one of the words, if it was found by its names. */
  people: string[];
}

export interface Step {
  /** How many stories were looked through, of how many. */
  done: number;
  all: number;
  found?: StoryFound;
  /** The story could not be read, or not all of it. */
  partly: boolean;
}

/** How many of one story are shown before somebody asks for all. */
export const FIRST = 3;

const NARRATOR = "The narrator";
const nameIn = (names: ReadonlyMap<string, string>) => (speaker: Speaker) => {
  if (speaker === "narrator") return NARRATOR;
  return speaker === "outside" ? "The AI" : (names.get(speakerId(speaker)) ?? "Someone");
};

/**
 * Looks through every story, the one played last first. Each step is one story,
 * so that whoever asked can stop in between. A story that has the words only where
 * it is covered for the user is not found.
 */
export async function* searchAll(
  data: Data,
  words: readonly string[],
  unlocked?: Unlocked,
): AsyncGenerator<Step> {
  const chats = await data.list<SavedRoleplay>("chat");
  const known = await Promise.all(
    chats.flatMap((item) => {
      const saved = contentOf(item);
      return saved ? [playedAt(data, { ...saved, id: item.id })] : [];
    }),
  );
  known.sort((a, b) => b.played - a.played);
  const all = chats.length;
  const names = new Map<string, string>();
  let done = all - known.length;
  if (done > 0) yield { done, all, partly: true };
  const open = (at: number) => {
    const story = known[at] && openStory(data, known[at].saved, unlocked);
    // It is waited for in its turn. Until then nobody else hears of a failure.
    story?.catch(() => {});
    return story;
  };
  let next = open(0);
  for (const [at, { saved }] of known.entries()) {
    const story = (await next)!;
    // The next one is unlocked while this one is searched.
    next = open(at + 1);
    const { people, named } = await peopleOf(data, story, names);
    const found = searchIn(story, words, { most: FIRST, nameOf: nameIn(named), covered: isCovered(saved) });
    // Apart, so that no words in quotes are found across two names.
    const isNamed = hasAll([saved.name, ...people].map(fold).join(" | "), words);
    const some = isNamed || found.count > 0;
    done++;
    yield {
      done,
      all,
      partly: story.partly,
      found: some
        ? {
            ...found,
            id: saved.id,
            name: saved.name,
            people: isNamed ? people.filter((name) => hasAny(fold(name), words)) : [],
          }
        : undefined,
    };
  }
}

/** Everything that was found in one story of the list. */
export async function searchOne(
  data: Data,
  id: string,
  words: readonly string[],
  unlocked?: Unlocked,
): Promise<Hits | undefined> {
  const item = await data.get<SavedRoleplay>(id);
  const saved = item && contentOf(item);
  if (!saved) return undefined;
  const story = await openStory(data, { ...saved, id }, unlocked);
  const { named } = await peopleOf(data, story, new Map());
  return searchIn(story, words, { most: Infinity, nameOf: nameIn(named), covered: isCovered(saved) });
}

async function playedAt(data: Data, saved: SavedRoleplay) {
  const last = saved.newest ? await data.get<SavedMessage>(saved.newest) : undefined;
  return { saved, played: (last && contentOf(last)?.written) || 0 };
}

/** The names of everyone in it, as they are in this story. Whoever is in several
 * stories and is the same in all is read once, into `names`. */
async function peopleOf(data: Data, { saved, tree }: OpenStory, names: Map<string, string>) {
  const ids = [...saved.cast.map(({ piece }) => piece), ...saved.personas.map(({ id }) => id)];
  const listed = (named: ReadonlyMap<string, string>) => ({
    named,
    people: [...new Set(ids.flatMap((id) => named.get(id) ?? []))],
  });
  if ((await data.list("own", saved.id)).length > 0) {
    const { messages } = tree.branch(saved.newest);
    const { pieces } = storyHere(saved, messages, await sourcesOf(data, saved), false);
    return listed(new Map([...pieces].map(([id, { name }]) => [id, name])));
  }
  for (const id of new Set(ids)) {
    if (names.has(id)) continue;
    const item = await data.get<Piece>(id);
    const name = item && contentOf(item)?.name;
    if (name) names.set(id, name);
  }
  return listed(names);
}
