import { personaToSend, takeMessage, viewMessage, viewStory, withNotes } from "../../engine";
import { mapsForPlayer, viewMap, viewMapSettings, viewPlace, viewWhereabouts } from "../../engine/map";
import { openRoleplay } from "../../engine/saved";
import type { Arrived } from "../../engine/types/Arrived";
import type { PlayersMaps } from "../../engine/types/PlayersMaps";
import type { Whereabouts } from "../../engine/types/Whereabouts";
import type { Going } from "../../protocol/Going";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { StoryMap } from "../../protocol/StoryMap";
import { emptyBook } from "../characters/records";
import { isDeleted, isPerson, speakerId } from "../chat/story.svelte";
import { ApiError, type Change, type Data, type Draft, type Item } from "../data";
import { Album, type Draw, drawAnew, shownIn, withPictureId } from "./album";
import type { Bookmark, PlayerBook } from "./book";
import { fieldsOf, serviceFrom } from "./desk";
import type { TogetherNotes } from "../../protocol/TogetherNotes";
import type {
  Agreed,
  CastRecord,
  HostMessage,
  MapRecord,
  MapsRecord,
  NotesRecord,
  OthersMessage,
  PlaceRecord,
  SecretRecord,
  ServiceShown,
  StoryRecord,
  StoryStore,
  WhereRecord,
} from "./parts";
import { heldBy } from "./parts";
import { type Entry, isAboutContent, type Shared, type Write } from "./shared";
import { isOldEnough } from "./words";

/** Something in the story that this browser cannot show. */
export interface Trouble {
  /** The message it comes after. None if it is the first. */
  after: string | null;
  /** `gap`: others have something here that never arrived. `gone`: the server no
   * longer has it, and nobody has said yet that it was taken away. `odd`: the message
   * itself is there and does not fit. `alone`: of what the host writes for this
   * player only. */
  what: "gap" | "unreadable" | "gone" | "odd" | "alone";
  /** Whose it is, if that is known. */
  name: string | undefined;
}

/**
 * Answers like the store of one's own records, from what a player may read of a
 * shared story. Nothing is stored on the device. It takes the player's own words
 * and refuses every other change, because all else is the host's.
 */
export class PlayerStore implements StoryStore {
  /** What could not be shown, in the order of the story. */
  troubles: readonly Trouble[] = [];
  story: StoryRecord | undefined;

  private items = new Map<string, Item>();
  /** What a message was made from, so that only what changed is made anew. */
  private made = new Map<string, { from: string; entry: Entry; message: SavedMessage }>();
  /** The last answer of `heard`, and what it was made from. */
  private ownMaps: { from: string; messages: readonly SavedMessage[]; its: PlayersMaps } | undefined;
  /** By the message that goes there. */
  private readonly ways = new Map<string, Going>();
  private readonly listeners = new Set<(changes: Change[]) => void>();
  private readonly stop: (() => void)[];
  private people: readonly CastRecord[] = [];
  /** Where everybody is. Only while the host shows it to all. */
  told: readonly Whereabouts[] | undefined;
  /** Everybody whom the players play or played. */
  players: readonly string[] = [];
  private readonly album: Album;

  constructor(
    private readonly data: Pick<Data, "problem" | "subscribe" | "loadPicture">,
    private readonly book: Bookmark<PlayerBook>,
    private readonly shared: Shared,
    private readonly draw: Draw = drawAnew,
  ) {
    this.album = new Album(shared, (own) => data.loadPicture(own), draw);
    this.stop = [
      shared.subscribe(() => this.look()),
      data.subscribe(() => {
        if (data.problem === "closed") this.close();
      }),
    ];
    this.look();
  }

  close(): void {
    for (const stop of this.stop) stop();
    this.items.clear();
    this.made.clear();
    this.ownMaps = undefined;
    this.tell([]);
    this.listeners.clear();
  }

  /** The id of the story on the playing screen. */
  get id(): string {
    return this.shared.seat.story;
  }

  /** Everybody in the story, characters and players. */
  get cast(): readonly CastRecord[] {
    return this.people;
  }

  /** What the host asks of this person and they have not said yes to. */
  get asked(): Agreed {
    const { agreed } = this.book.now;
    const { wanted = [], wants_explicit = false } = this.story ?? {};
    const isKnown = (one: ServiceShown) => agreed.services.some((other) => isSame(other, one));
    return { services: wanted.filter((one) => !isKnown(one)), explicit: wants_explicit && !agreed.explicit };
  }

  /** What reads the story now, as the host has named it. */
  get services(): readonly ServiceShown[] {
    return this.story?.services ?? [];
  }

  // Reading

  get problem() {
    return this.data.problem;
  }

  subscribe(listener: (changes: Change[]) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private tell(changes: Change[]): void {
    for (const listener of [...this.listeners]) listener(changes);
  }

  async get<T>(id: string): Promise<Item<T> | undefined> {
    return this.items.get(id) as Item<T> | undefined;
  }

  async list<T>(collection: Item["collection"], parent: string | null = null): Promise<Item<T>[]> {
    return [...this.items.values()].filter((one) => one.collection === collection && one.parent === parent) as Item<T>[];
  }

  fetchPage = async () => null;
  conflicts = async () => [];
  sync = () => this.shared.pull();
  savePicture = async (): Promise<string> => refuse();
  removePicture = async (): Promise<void> => refuse();
  keepPictures = async (): Promise<void> => {};

  async loadPicture(id: string): Promise<Uint8Array<ArrayBuffer>> {
    for (const { state, vault, content } of (["message", "cast", "story", "ledger"] as const).flatMap((kind) => this.shared.all(kind))) {
      if (state !== "open" || content === null) continue;
      const shown = shownIn(heldBy(content));
      if (shown?.id === id) return (await this.draw(await this.shared.getPicture(shown, vault))) as Uint8Array<ArrayBuffer>;
    }
    return this.data.loadPicture(id);
  }

  /** Makes a story out of the records that are here now. */
  private look(): void {
    try {
      this.read();
    } catch (error) {
      // The host's browser has sent something that no story can be made of.
      if (!isAboutContent(error)) throw error;
      this.troubles = [{ after: null, what: "unreadable", name: undefined }];
      this.tell([]);
    }
  }

  private read(): void {
    const { shared } = this;
    // Under a new key they are written anew.
    const isNow = ({ state, vault }: Entry) => state === "open" && vault === shared.vault;
    const parts = shared.all("story").filter((one) => isNow(one) && typeof one.content === "object" && one.content !== null);
    const found = parts.find(({ content }) => "story" in (content as object));
    if (!found) return;
    const record = storyFrom(found.content);
    const people = shared.all("cast").filter((one) => isNow(one) && one.content !== null).map(({ content }) => content as CastRecord);
    const mine = people.find(({ player }) => player === shared.player)?.cast.id;
    // The host's browser has not sat this person down yet.
    if (!mine) return;
    this.story = record;
    this.people = people;

    const notes = new Map<string, TogetherNotes>();
    const secrets = new Map<string, SecretRecord["ledger"]>();
    const isOpen = ({ state }: Entry) => state === "open";
    for (const { content } of shared.all("notes").filter(isOpen)) notes.set((content as NotesRecord).message, (content as NotesRecord).notes);
    /** What this person has read of the maps before others came. */
    const earlier: object[] = [];
    for (const { only, content } of shared.all("ledger").filter(isOpen)) {
      if (only === null || typeof content !== "object" || content === null) continue;
      if ("ledger" in content) secrets.set((content as SecretRecord).message, (content as SecretRecord).ledger);
      else earlier.push(content);
    }
    const theirs = people.filter(({ player }) => player !== null && player !== shared.host).map(({ cast }) => cast.id);
    const hosts = people.filter(({ player }) => player === shared.host).map(({ cast }) => cast.id);
    // Until the host's browser has said who was there, nothing is covered.
    const everybody = people.filter(({ player }) => player !== null).map(({ cast }) => cast.id);

    const next = new Map<string, Item>();
    const made: typeof this.made = new Map();
    const players = new Set(theirs);
    const troubles: Trouble[] = [];
    const off = new Set(record.off);
    let after: string | null = null;
    for (const [at, one] of shared.messages().entries()) {
      const { id, state, author, content } = one;
      const by = people.find(({ player }) => player === author)?.cast;
      if (shared.isGapBefore(id)) troubles.push({ after, what: "gap", name: undefined });
      if (state === "unreadable") troubles.push({ after, what: "unreadable", name: by?.name });
      if (state === "emptied") troubles.push({ after, what: "gone", name: by?.name });
      if (state !== "open" || content === null || off.has(id)) continue;
      const its = notes.get(id);
      const secret = secrets.get(id) ?? [];
      const from = JSON.stringify([after, by?.id, by?.name, its, secret, its ? null : everybody]);
      let known = this.made.get(id);
      if (known?.entry !== one || known.from !== from) {
        const arrived = { id, after, written: at };
        try {
          const message = author === shared.host ? asHosts(content, arrived, secret, hosts, theirs) : asPlayers(content, by, author, arrived, everybody, its, secret);
          known = { from, entry: one, message };
        } catch (error) {
          if (!isAboutContent(error)) throw error;
          troubles.push({ after, what: "unreadable", name: by?.name });
          continue;
        }
      }
      made.set(id, known);
      // Also of whoever has left, and is no longer among the people.
      if (author !== shared.host) players.add(speakerId(known.message.from));
      next.set(id, this.item("message", id, known.message, this.id));
      after = id;
      if (shared.isOdd(id)) troubles.push({ after, what: "odd", name: undefined });
    }
    if (shared.isCut) troubles.push({ after, what: "gap", name: undefined });
    if (shared.isAloneCut) troubles.push({ after, what: "alone", name: undefined });

    const cast = people.map((one) => withPictureId(one.cast));
    const persona = this.persona(this.book.now.persona.picture);
    const { roleplay, pieces } = viewStory({ id: this.id, story: withPictureId(record.story), cast, playing: mine, persona, newest: after });
    const drawn = mapsFrom([...earlier, ...parts.map(({ content }) => content as object)]);
    this.players = [...players];
    const where = drawn.map.everyone ? drawn.where : undefined;
    const { maps, places, told } = this.heard(roleplay, once(drawn.maps), once(drawn.places), where, [...made.values()].map(({ message }) => message));
    this.told = told;
    const books = places.length > 0 ? [...roleplay.books, PLACES.id] : roleplay.books;
    next.set(this.id, this.item("chat", this.id, { ...roleplay, map: drawn.map, books }));
    for (const piece of pieces) next.set(piece.id, this.item("persona", piece.id, piece));
    // Whatever ids the host's browser gave them, they take the place of nothing else.
    const add = (item: Item) => next.has(item.id) || next.set(item.id, item);
    for (const map of maps) add(this.item("map", map.id, map, this.id));
    if (places.length > 0) add(this.item("lorebook", PLACES.id, PLACES));
    for (const place of places) add(this.item("lore", place.id, place, PLACES.id));

    const before = this.items;
    this.items = next;
    this.made = made;
    this.troubles = troubles;
    const changes: Change[] = [];
    for (const [id, item] of new Map([...before, ...next])) {
      if (!isSame(before.get(id), next.get(id))) changes.push(changeOf(item));
    }
    this.tell(changes);
  }

  /** Of the maps and places, what this player's persona has been told of. The others may
   * have been to more places that are hidden. */
  private heard(roleplay: SavedRoleplay, maps: StoryMap[], pieces: Piece[], where: Whereabouts[] | undefined, messages: SavedMessage[]) {
    const told = where ?? null;
    const all = { maps, places: pieces, told: where };
    // A place can also lie in something hidden that is not here itself.
    if (!pieces.some(({ spoiler }) => spoiler) && maps.every(({ inside, within }) => inside === null && within.length === 0)) return all;
    const question = {
      told,
      players: [...this.players],
      story: this.id,
      persona: roleplay.playing,
      settings: roleplay.map,
      maps,
      people: this.people.map(({ cast: { id, name } }) => ({ id, name })),
      pieces,
      ledger: roleplay.ledger,
    };
    // It goes through the whole story, so only if something in it is different.
    const from = JSON.stringify(question);
    const before = this.ownMaps;
    const isSameStory = before?.messages.length === messages.length && messages.every((one, at) => one === before.messages[at]);
    const its = before?.from === from && isSameStory ? before.its : mapsForPlayer({ ...question, messages });
    this.ownMaps = { from, messages, its };
    return { maps: its.maps, places: pieces.filter(({ id }) => its.pieces.includes(id)), told: its.told ?? undefined };
  }

  private persona(picture: string | null) {
    const { persona, agreed } = this.book.now;
    return personaToSend(persona, picture, agreed.explicit);
  }

  private item<T>(collection: Item["collection"], id: string, content: T, parent: string | null = null): Item<T> {
    return { id, collection, parent, synced: true, state: "open", content };
  }

  // Writing

  async save(draft: Draft): Promise<string> {
    return (await this.saveAll([draft]))[0]!;
  }

  async saveAll(drafts: Draft[]): Promise<string[]> {
    const words = drafts.flatMap((draft) => this.wordsIn(draft));
    const ids = await this.shared.write(words);
    // The story shows the message under the id that everybody knows it by.
    const drafted = drafts.flatMap(({ id, collection, parent = null }) => (id ? [{ id, collection, parent }] : []));
    this.tell([...drafted, { id: this.id, collection: "chat", parent: null }]);
    return drafts.map(({ id }, n) => id ?? ids[n]!);
  }

  private wordsIn({ id, collection, parent, content }: Draft): Write[] {
    if (collection === "chat" && id === this.id) {
      const now = (this.items.get(id) as { content: SavedRoleplay } | undefined)?.content;
      const settled = (story: unknown) => ({ ...openRoleplay(JSON.stringify(story)), newest: null });
      return isSame(settled(now), settled(content)) ? [] : refuse();
    }
    if (collection !== "message" || parent !== this.id || !id) return refuse();
    const message = content as SavedMessage;
    const entry = this.shared.get(id);
    if (!entry) {
      if (!isPerson(message.from)) return refuse();
      return [{ kind: "message", seed: `message/${id}`, content: asWords(message, this.book.now.persona, this.ways.get(id) ?? null) }];
    }
    if (entry.author !== this.shared.player || entry.state !== "open") return refuse();
    if (isDeleted(message)) return [{ kind: "message", id, content: undefined }];
    // Under a key that is no longer used, words can only be taken away.
    if (entry.vault !== this.shared.vault) return refuse();
    return [{ kind: "message", id, content: { ...(entry.content as OthersMessage), text: message.text } }];
  }

  /** Where the message goes that is about to be saved under this id. */
  goes(id: string, way: Going | null): void {
    this.ways.clear();
    if (way) this.ways.set(id, way);
  }

  async remove(id: string): Promise<void> {
    const entry = this.shared.get(id);
    if (entry?.kind !== "message" || entry.author !== this.shared.player) return refuse();
    await this.shared.write([{ kind: "message", id, content: undefined }]);
  }

  /** Brings the persona and what the player has said yes to. Only the host gets them. */
  async bring(): Promise<void> {
    const { shared, album } = this;
    const { agreed, persona } = this.book.now;
    const only = shared.player;
    const old = shownIn(shared.get(await shared.idOf("persona"))?.content);
    const write = async () => {
      const picture = await album.show("persona", persona.picture, true);
      const writes: Write[] = [];
      for (const [kind, content] of [["persona", { ...this.persona(null), picture }], ["yes", agreed]] as const) {
        const known = shared.get(await shared.idOf(kind));
        if (!known || !isSame(known.content, content)) writes.push({ kind, seed: kind, only, content });
      }
      await shared.write(writes);
      return picture;
    };
    let picture = await write();
    if (await album.send()) picture = await write();
    if (old && old.id !== picture?.id) await shared.removePictures([old.id]);
  }

  /** Says yes to what the host has asked. `age`: of whom this person plays, if it was not
   * stated before. */
  async agree(change: (now: Agreed) => Agreed, age?: number): Promise<void> {
    await this.book.change((now) => {
      const persona = age === undefined ? now.persona : { ...now.persona, age };
      const agreed = change(now.agreed);
      if (agreed.explicit && !isOldEnough(persona)) throw new ApiError("forbidden");
      return { ...now, persona, agreed };
    });
    await this.bring();
  }
}

const asHosts = (content: unknown, arrived: Arrived, secret: SecretRecord["ledger"], hosts: readonly string[], theirs: readonly string[]): SavedMessage => {
  const { notes, ...message } = content as NonNullable<HostMessage>;
  const { from } = message;
  // The host cannot speak as somebody else's persona, nor pass it off as a character.
  if (typeof from === "object") {
    const id = speakerId(from);
    if (theirs.includes(id) || ("persona" in from && !hosts.includes(id))) throw new TypeError("Not the host's");
  }
  return withNotes(viewMessage(withPictureId(message), arrived), notes, secret);
};

function asPlayers(
  content: unknown,
  by: CastRecord["cast"] | undefined,
  author: string,
  arrived: Arrived,
  everybody: string[],
  notes: TogetherNotes | undefined,
  secret: SecretRecord["ledger"],
): SavedMessage {
  const { name: _, ...words } = content as OthersMessage;
  const message = takeMessage(withPictureId(words), by?.id ?? author, by?.name ?? "Someone", arrived, { known: everybody });
  return notes ? withNotes(message, notes, secret) : message;
}

/** Holds the places of the story. It is only here, and nobody sees it. */
const PLACES = { ...emptyBook(), name: "Places" };

/** The maps as they came. One part that is none is left out, and the rest shows. */
function mapsFrom(parts: readonly object[]) {
  const taken = <T>(take: () => T): T[] => {
    try {
      return [take()];
    } catch (error) {
      if (!isAboutContent(error)) throw error;
      return [];
    }
  };
  const all = <T>(name: string) => parts.flatMap((one) => (name in one ? [(one as Record<string, T>)[name]!] : []));
  const [map] = all<MapsRecord["maps"]>("maps").flatMap((one) => taken(() => viewMapSettings(one)));
  const [where = []] = all<WhereRecord["where"]>("where").flatMap((one) => taken(() => viewWhereabouts(one)));
  return {
    map: map ?? { on: false, seed: 0, everyone: false, homes: [] },
    where,
    maps: all<MapRecord["map"]>("map").flatMap((one) => taken(() => viewMap(one))),
    places: all<PlaceRecord["place"]>("place").flatMap((one) => taken(() => viewPlace(withPictureId(one)))),
  };
}

/** What the host's browser says about the story, in the shape that the rest counts on. */
function storyFrom(given: unknown): StoryRecord {
  const { story, services, wanted, wants_explicit, off } = fieldsOf(given, ["story", "services", "wanted", "wants_explicit", "off"]);
  const areLists = Array.isArray(services) && Array.isArray(wanted) && Array.isArray(off) && off.every((one) => typeof one === "string");
  if (!areLists || typeof wants_explicit !== "boolean") throw new TypeError("No story");
  return { story: story as StoryRecord["story"], services: services.map(serviceFrom), wanted: wanted.map(serviceFrom), wants_explicit, off };
}

/** What somebody read before others came counts before what all of them get. */
const once = <T extends { id: string }>(all: readonly T[]): T[] => all.filter(({ id }, at) => all.findIndex((one) => one.id === id) === at);
const isSame = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const changeOf = ({ id, collection, parent }: Item): Change => ({ id, collection, parent });

function refuse(): never {
  throw new ApiError("forbidden");
}

/** All that leaves the browser of whoever wrote it. */
function asWords({ text, out_of_character }: SavedMessage, { name }: Piece, going: Going | null): OthersMessage {
  const reader = out_of_character?.reader;
  // A character does not answer out of character for one person alone.
  const to = reader === undefined ? null : reader === "everyone" ? reader : reader.only === "narrator" ? "narrator" : "outside";
  return { text, out_of_character: to, picture: null, name, going };
}
