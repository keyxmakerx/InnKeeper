import { mapIds, mapsHere, sharedMaps, storyMap, whereabouts } from "../../engine/map";
import { openMap, SavedError } from "../../engine/saved";
import type { MapQuestion } from "../../engine/types/MapQuestion";
import type { MapSent } from "../../engine/types/MapSent";
import type { Same } from "../../engine/types/Same";
import type { SharedMaps } from "../../engine/types/SharedMaps";
import type { StoryBook } from "../../engine/types/StoryBook";
import type { Whereabouts } from "../../engine/types/Whereabouts";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { StoryMap } from "../../protocol/StoryMap";
import type { Marked } from "../characters/drafted";
import { shelfOf } from "../chat/sources";
import type { Change, Data } from "../data";

const PIECE = "piece:";

/** What people are called in a shared story, and all else of the host's. */
type NameFor = (own: string) => Promise<string>;

/** The number from which all browsers of a shared story draw how long somebody stays. */
export const seedOf = async (nameFor: NameFor): Promise<number> =>
  parseInt((await nameFor("map/seed")).slice(0, 8), 16);

/** What the others may have of the story, by the host's ids. */
export interface Going {
  /** For whom: the oldest key that they have. */
  since: number;
  /** The id of the shared story. */
  shared: string;
  /** This and the people as they are in the story. */
  story: SavedRoleplay;
  /** The lore, if the story has something of its own. Otherwise it is read here. */
  books?: readonly StoryBook[];
  same: readonly Same[];
  /** The branch on screen. */
  messages: readonly SavedMessage[];
  /** The same as the others get them: with the ids of whoever somebody turned out to be. */
  told: readonly SavedMessage[];
  /** Those of them that the others have. */
  sent: readonly SavedMessage[];
  /** What a message is called there. For the words of somebody else it is the host's own
   * id, which every browser can work out. The host's own page does not know the other. */
  names: ReadonlyMap<string, string>;
  /** Everybody in the story, the players' personas too. */
  people: readonly Piece[];
  /** The personas that play in it now. */
  personas: string[];
  /** Those whom other people play, or did before they left. */
  players: string[];
  unseen: string[];
  /** The shared ids of people. */
  ids: Readonly<Record<string, string>>;
}

export interface Out {
  maps: SharedMaps;
  /** Only while the host shows everyone. */
  where: Whereabouts[] | undefined;
  /** The host's own pieces behind the places. */
  pieces: readonly Kept[];
}

interface Kept {
  book: string;
  piece: Piece;
}

interface Asked {
  /** All that it was made from. */
  from: readonly unknown[];
  pieces: readonly Kept[];
  ask: () => Promise<{ question: MapQuestion; what: MapSent }>;
}

/** What the others get of the host's maps. */
export class MapsOut {
  /** The newest that was worked out, by the oldest key of those who get it. */
  private readonly now = new Map<number, { from: readonly unknown[]; out: Out }>();
  private maps: readonly StoryMap[] | undefined;
  private readonly lore = new Map<string, readonly Kept[]>();

  constructor(
    private readonly data: Data,
    private readonly nameFor: NameFor,
  ) {}

  close(): void {
    this.maps = undefined;
    this.now.clear();
    this.lore.clear();
  }

  /** The host's own pieces behind all the places that somebody gets. */
  pieces(story: string): Marked[] {
    const all = [...this.now.values()].flatMap(({ out }) => out.pieces);
    return all.map(({ book, piece }) => ({ collection: "lore", parent: book, content: piece, story }));
  }

  /** Whether something of the maps has changed in the host's records. */
  heard(changes: readonly Change[], chat: string): boolean {
    let ours = false;
    for (const { collection, parent } of changes) {
      if (collection === "map" && parent === chat) this.maps = undefined;
      else if (collection !== "lore" || parent === null || !this.lore.delete(parent)) continue;
      ours = true;
    }
    return ours;
  }

  /** Goes through the whole story, but only if something in it is different. */
  async of(going: Going): Promise<Out | undefined> {
    if (!going.story.map.on) return void this.now.clear();
    const { since, shared } = going;
    const { from, pieces, ask } = await this.asked(going);
    const before = this.now.get(since);
    if (before?.from.length === from.length && from.every((one, at) => one === before.from[at])) return before.out;
    const { question, what } = await ask();
    const theirs = sharedMaps(question, what, shared);
    const gone = new Set(theirs.places.map(({ of }) => of));
    const out: Out = {
      maps: theirs,
      where: question.settings.everyone ? whereabouts(question, what) : undefined,
      pieces: pieces.filter(({ piece }) => gone.has(piece.id)),
    };
    this.now.set(since, { from, out });
    return out;
  }

  /** The names of the places that this one of the personas has heard of, by the ids on
   * the players' maps. */
  async knownTo(persona: string, going: Going): Promise<Record<string, string>> {
    const { question, what } = await (await this.asked(going)).ask();
    const sent = new Set(what.messages);
    const { places } = storyMap({ ...question, persona, messages: question.messages.filter(({ id }) => sent.has(id)) });
    const known: Record<string, string> = {};
    for (const { id, name, known: how } of places) {
      const shared = id.startsWith(PIECE) ? question.shared_ids?.[id.slice(PIECE.length)] : undefined;
      if (shared && (how === "named" || how === "visited")) known[shared] = name;
    }
    return known;
  }

  private async asked(going: Going): Promise<Asked> {
    const { story, books, same, messages, told, sent, people, ids, unseen, personas, players, names } = going;
    const maps = (this.maps ??= await this.stored(story.id));
    const shelf = shelfOf(story, people);
    for (const book of this.lore.keys()) if (!shelf.has(book)) this.lore.delete(book);
    for (const book of books ? [] : shelf) {
      if (!this.lore.has(book)) this.lore.set(book, await this.loreOf(book));
    }
    const pieces = books
      ? books.flatMap(({ book, pieces }) => pieces.map((piece) => ({ book: book.id, piece })))
      : [...shelf].flatMap((book) => this.lore.get(book)!);
    const called = people.map(({ id, name, voice }) => ({ id, name: voice?.called || name }));
    const { map: settings, ledger, playing, stamps } = story;
    const small = JSON.stringify([settings, ledger, playing, stamps, called, people.find(({ id }) => id === playing)?.name, unseen, personas, players, ids, same, books && pieces]);
    const from = [small, maps, ...(books ? [] : pieces), null, ...messages, null, ...sent];
    const ask = async () => {
      const shared_ids: Record<string, string> = { ...ids };
      for (const { id } of sent) shared_ids[id] = names.get(id)!;
      const [all, homes] = mapsHere([...maps], settings.homes, same);
      for (const id of mapIds(story.id, all)) shared_ids[id] = await this.nameFor(`map/${id}`);
      for (const { piece } of pieces) {
        shared_ids[piece.id] = await this.nameFor(`place/${piece.id}`);
        if (piece.picture) shared_ids[piece.picture] = await this.nameFor(`picture/${piece.picture}`);
      }
      const question: MapQuestion = {
        story: story.id,
        persona: playing,
        settings: { ...settings, homes },
        maps: all,
        people: called,
        pieces: pieces.map(({ piece }) => piece),
        // No `former_names`: that two names are one place is for the host to tell.
        messages: [...told],
        ledger,
        shared_ids,
        shared_seed: await seedOf(this.nameFor),
      };
      const user = people.find(({ id }) => id === playing)?.name ?? "someone";
      return { question, what: { personas, players, messages: sent.map(({ id }) => id), unseen, stamps: stamps === "shown", user } };
    };
    return { from, pieces, ask };
  }

  /** One that does not open stays with the host. */
  private async stored(chat: string): Promise<StoryMap[]> {
    const items = await this.data.list<StoryMap>("map", chat);
    return items.flatMap((item) => {
      if (item.state !== "open") return [];
      try {
        return [openMap(JSON.stringify(item.content))];
      } catch (error) {
        if (!(error instanceof SavedError)) throw error;
        return [];
      }
    });
  }

  private async loreOf(book: string): Promise<Kept[]> {
    const items = await this.data.list<Piece>("lore", book);
    return items.flatMap((item) => (item.state === "open" ? [{ book, piece: item.content }] : []));
  }
}
