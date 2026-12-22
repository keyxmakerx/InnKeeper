import { openRoleplay } from "../../engine/saved";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { isDeleted, isPerson } from "../chat/story.svelte";
import { ApiError, type Change, type Data, type Draft, type Item } from "../data";
import type { Bookmark, PlayerBook } from "./book";
import type {
  Agreed,
  Aside,
  OpenNotes,
  PlayerMessage,
  Rules,
  SecretNotes,
  StoryStore,
  TogetherCast,
  TogetherMessage,
  TogetherNotes,
  TogetherStory,
} from "./parts";
import type { Entry, Shared, Write } from "./shared";

type Shown = Exclude<TogetherMessage, "kept_back">;

/** Something in the story that this browser cannot show. */
export interface Trouble {
  /** The message it comes after. None if it is the first. */
  after: string | null;
  /** `gap`: others have something here that never arrived. `gone`: the server no
   * longer has it, and nobody has said yet that it was taken away. */
  what: "gap" | "unreadable" | "gone";
  /** Whose it is, if that is known. */
  name: string | undefined;
}

const NOTHING: Omit<TogetherNotes, "present"> = { stamp: null, ledger: [] };

/**
 * Answers like the store of one's own records, from what a player may read of a
 * shared story. Nothing is stored on the device. It takes the player's own words
 * and refuses every other change, because all else is the host's.
 */
export class PlayerStore implements StoryStore {
  /** What could not be shown, in the order of the story. */
  troubles: readonly Trouble[] = [];
  story: TogetherStory | undefined;

  private items = new Map<string, Item>();
  /** What a message was made from, so that only what changed is made anew. */
  private made = new Map<string, { from: string; entry: Entry; message: SavedMessage }>();
  private readonly listeners = new Set<(changes: Change[]) => void>();
  private readonly stop: (() => void)[];
  private people: readonly TogetherCast[] = [];

  constructor(
    private readonly data: Pick<Data, "problem" | "subscribe">,
    private readonly book: Bookmark<PlayerBook>,
    private readonly shared: Shared,
    private readonly rules: Rules,
    private readonly persona: string,
  ) {
    this.stop = [
      shared.subscribe(() => this.look()),
      data.subscribe(() => {
        if (data.problem === "closed") this.close();
      }),
    ];
    this.look();
  }

  static async open(data: Data, book: Bookmark<PlayerBook>, shared: Shared, rules: Rules): Promise<PlayerStore> {
    return new PlayerStore(data, book, shared, rules, await shared.idOf("persona"));
  }

  close(): void {
    for (const stop of this.stop) stop();
    this.items.clear();
    this.made.clear();
    this.tell([]);
    this.listeners.clear();
  }

  /** The id of the story on the playing screen. */
  get id(): string {
    return this.shared.seat.story;
  }

  /** Everybody in the story, characters and players. */
  get cast(): readonly TogetherCast[] {
    return this.people;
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
  loadPicture = async (): Promise<Uint8Array<ArrayBuffer>> => Promise.reject(new ApiError("not_found"));
  removePicture = async (): Promise<void> => refuse();
  keepPictures = async (): Promise<void> => {};

  /** Makes a story out of the records that are here now. */
  private look(): void {
    const { shared, rules } = this;
    const entry = shared.all("story").find(isOpen);
    if (!entry) return;
    const story = entry.content as TogetherStory;
    this.story = story;
    const cast = shared.all("cast").filter(isOpen).map(({ content }) => content as TogetherCast);
    this.people = cast;

    const notes = new Map<string, TogetherNotes>();
    const secrets = new Map<string, SecretNotes>();
    for (const { only, content } of shared.all("ledger").filter(isOpen)) {
      if (only === null) notes.set((content as OpenNotes).message, content as OpenNotes);
      else secrets.set((content as SecretNotes).message, content as SecretNotes);
    }
    const mine = cast.find(({ player }) => player === shared.me.player)?.id ?? this.persona;
    const onStage = [...new Set([mine, ...cast.filter(({ place }) => place === "stage").map(({ id }) => id)])];

    const next = new Map<string, Item>();
    const made: typeof this.made = new Map();
    const troubles: Trouble[] = [];
    const off = new Set(story.off);
    let after: string | null = null;
    for (const one of shared.messages()) {
      const by = cast.find(({ player }) => player === one.author);
      if (shared.isGapBefore(one.id)) troubles.push({ after, what: "gap", name: undefined });
      if (one.state === "unreadable") troubles.push({ after, what: "unreadable", name: by?.name });
      if (one.state === "emptied") troubles.push({ after, what: "gone", name: by?.name });
      if (one.state !== "open" || one.content === "kept_back" || off.has(one.id)) continue;
      const isHosts = one.author === shared.seat.host.player;
      const its = notes.get(one.id) ?? { ...NOTHING, present: { known: onStage } };
      const secret = secrets.get(one.id)?.ledger ?? [];
      const from = JSON.stringify([after, isHosts ? null : [by?.id, by?.name, its], secret]);
      let known = this.made.get(one.id);
      if (known?.entry !== one || known.from !== from) {
        const message = isHosts ? (one.content as Shown) : this.asShown(one.content, by, one.author, its);
        if (!message) {
          troubles.push({ after, what: "unreadable", name: by?.name });
          continue;
        }
        const view = { id: one.id, after, written: one.place, message, secret };
        known = { from, entry: one, message: rules.viewMessage(view) };
      }
      made.set(one.id, known);
      next.set(one.id, this.item("message", one.id, known.message, this.id));
      after = one.id;
    }

    const { roleplay, pieces } = rules.viewStory({
      id: this.id,
      story,
      cast,
      mine: { id: mine, piece: this.book.now.persona },
      newest: after,
    });
    next.set(this.id, this.item("chat", this.id, roleplay));
    for (const piece of pieces) next.set(piece.id, this.item("persona", piece.id, piece));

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

  private asShown(content: unknown, by: TogetherCast | undefined, author: string, notes: TogetherNotes): Shown | undefined {
    try {
      const { text, aside } = this.rules.takeMessage(content);
      const name = by?.name ?? "Someone";
      return { from: { persona: by?.id ?? author }, name, text, aside, by_ai: false, notes };
    } catch {
      return undefined;
    }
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
      return [{ kind: "message", seed: `message/${id}`, content: asWords(message) }];
    }
    if (entry.author !== this.shared.me.player || entry.state !== "open") return refuse();
    if (isDeleted(message)) return [{ kind: "message", id, content: undefined }];
    // Under a key that is no longer used, words can only be taken away.
    if (entry.vault !== this.shared.info.vault) return refuse();
    return [{ kind: "message", id, content: { ...(entry.content as PlayerMessage), text: message.text } }];
  }

  async remove(id: string): Promise<void> {
    const entry = this.shared.get(id);
    if (entry?.kind !== "message" || entry.author !== this.shared.me.player) return refuse();
    await this.shared.write([{ kind: "message", id, content: undefined }]);
  }

  /** Brings the persona and what the player has agreed to. Only the host gets it. */
  async bring(): Promise<void> {
    const { shared, rules, persona } = this;
    const { persona: piece, agreed } = this.book.now;
    const content = rules.bring(piece, persona, agreed);
    if (isSame(shared.get(persona)?.content, content)) return;
    await shared.write([{ kind: "persona", seed: "persona", only: shared.me.player, content }]);
  }

  /** Says yes to what the host has asked. */
  async agree(change: (now: Agreed) => Agreed): Promise<void> {
    await this.book.change((now) => ({ ...now, agreed: change(now.agreed) }));
    await this.bring();
  }
}

const isOpen = ({ state }: Entry): boolean => state === "open";
const isSame = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const changeOf = ({ id, collection, parent }: Item): Change => ({ id, collection, parent });

function refuse(): never {
  throw new ApiError("forbidden");
}

/** All that leaves the browser of whoever wrote it. */
function asWords({ text, out_of_character }: SavedMessage): PlayerMessage {
  const reader = out_of_character?.reader;
  const aside: Aside = reader === undefined ? null : reader === "everyone" ? "everyone" : "narrator";
  return { text, aside };
}
