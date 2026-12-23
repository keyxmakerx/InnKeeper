import { openRoleplay, saveRoleplay } from "../../engine/saved";
import { ApiError, type Data } from "../data";
import { fromBase64, type OpenVault, toBase64, together, VaultError } from "../vault";
import { Bookmark, type HostBook, type OpenLink, type Person } from "./book";
import type { Agreed, Invitation, Server, ServiceShown } from "./parts";
import type { Player, Shared } from "./shared";
import { LONGEST_NAME } from "./words";

/** Somebody at the door. */
export interface Knock {
  member: Player;
  /** What they call themselves. */
  name: string;
  agreed: Agreed;
  /** The link they came by, and the host's own note on it. */
  link: string;
  label: string;
  /** Compare it with theirs, by another way than the link. */
  code: string;
}

/** How much somebody new may read. */
export type Since = "from here on" | "from the beginning";

export interface NewTable {
  /** The host's own story. */
  chat: string;
  /** The last message that stays with the host. None shares the whole branch. */
  from: string | null;
  /** The newest message now. */
  opened: string | null;
  so_far: string;
  explicit: boolean;
  /** What the host calls themselves. */
  called: string;
}

const DAY_MS = 86_400_000;
/** As long as the server keeps a link. */
const LINK_DAYS = 7;
const MOST_SERVICES = 50;

/** Opens one of the host's stories to others. Nothing of it is sent before the
 * first of them is in. */
export async function openTable(data: Data, server: Server, own: OpenVault, what: NewTable): Promise<Bookmark<HostBook>> {
  const story = crypto.randomUUID();
  const { me: player, secrets } = await together.newPlayer();
  const me = await together.Me.from(player, secrets, own);
  const first = together.newStoryKey();
  const { explicit, ...rest } = what;
  // The keys first. Without them, a page that closes now would leave a story that nobody can open.
  const book = await Bookmark.create<HostBook>(data, {
    ...rest,
    role: "host",
    story,
    begun: Date.now(),
    me: player,
    secrets,
    host: player,
    seen: null,
    story_keys: [first],
    // Once everybody's age is known.
    explicit: false,
    wants_explicit: explicit,
    everyone_first: false,
    described: [],
    wanted: [],
    known: { met: [], unseen: [] },
    earlier: [],
    stays: [],
    by_hand: [],
    taken: null,
    links: [],
    people: [],
  });
  const vault = await together.openStory(first, own);
  const list = { number: together.nextNumber(0), closing: null, service: "", holds: explicit, players: [player] };
  const { blob } = await together.sealPlayers(vault, me, story, list);
  try {
    await server.start({ story, vault: first.vault, player: player.player, players: { number: list.number, blob: toBase64(blob) } });
  } catch (error) {
    await data.remove(book.id);
    throw error;
  }
  await answerLess(data, what.chat);
  return book;
}

/** What anybody writes is answered by the host's AI. */
export const MOST_REPLIES = 2;
/** To begin with. The host can change it like any other setting of the story. */
async function answerLess(data: Data, chat: string): Promise<void> {
  const item = await data.get<unknown>(chat);
  if (item?.state !== "open") return;
  const story = openRoleplay(JSON.stringify(item.content));
  if (story.turns.most <= MOST_REPLIES) return;
  const next = { ...story, turns: { ...story.turns, most: MOST_REPLIES } };
  await data.save({ id: chat, collection: "chat", parent: null, content: JSON.parse(saveRoleplay(next)) });
}

/** The host's door: links, letting in, taking out, new keys, and the end. */
export class Desk {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly server: Server,
    private readonly own: OpenVault,
    private readonly book: Bookmark<HostBook>,
    private readonly shared: Shared,
  ) {}

  /** Two changes of the keys must not cross. */
  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  // Links

  /** A link for one person. `link` in it is what comes after `#join=`. */
  async invite(label: string, about: Invitation): Promise<OpenLink> {
    const { me, seat } = this.shared;
    const until = Date.now() + LINK_DAYS * DAY_MS;
    const { link, findHash, blob } = await together.sealInvite(me, { story: seat.story, until, about });
    const { id, last_day } = await this.server.newLink({ story: seat.story, find_hash: findHash, blob: toBase64(blob) });
    const made: OpenLink = { id, link, label, last_day, state: "open" };
    await this.book.change((now) => ({ ...now, links: [...now.links, made] }));
    return made;
  }

  async stopLink(id: string): Promise<void> {
    // Here first: an ask by this link is ignored from now on, whatever the server does.
    await this.markLink(id, "stopped");
    await this.server.stopLink({ story: this.shared.seat.story, id });
  }

  /**
   * The links by which somebody has asked and waits at the door. A link that the server
   * no longer has leads nowhere: that ask was taken back or refused.
   */
  async usedLinks(): Promise<ReadonlySet<string>> {
    // One that is made meanwhile is not in the list.
    const open = this.book.now.links.filter(({ state }) => state === "open").map(({ id }) => id);
    const there = await this.server.links(this.shared.seat.story);
    const gone = open.filter((id) => !there.some((one) => one.id === id));
    if (gone.length > 0) {
      await this.book.change((now) => ({
        ...now,
        links: now.links.map((one) => (gone.includes(one.id) && one.state === "open" ? { ...one, state: "used" } : one)),
      }));
    }
    return new Set(there.flatMap(({ id, used }) => (used ? [id] : [])));
  }

  private markLink(id: string, state: OpenLink["state"]): Promise<HostBook> {
    return this.book.change((now) => ({ ...now, links: now.links.map((one) => (one.id === id ? { ...one, state } : one)) }));
  }

  // Letting in

  /** Those who wait at the door. Whoever came by a link that the host did not make,
   * or that is no longer open, is not shown. */
  async knocks(): Promise<Knock[]> {
    const { me, seat } = this.shared;
    const found: Knock[] = [];
    // Another window may have made the link.
    await this.book.read();
    for (const { link: id, player, blob } of await this.server.asks(seat.story)) {
      const link = this.book.now.links.find((one) => one.id === id);
      if (link?.state !== "open" || link.last_day * 1000 + DAY_MS < Date.now()) continue;
      try {
        const ask = await together.openAsk(me, seat.story, link.link, fromBase64(blob));
        const name = ask.name.trim();
        if (ask.player.player !== player || this.isTaken(player) || name === "" || name.length > LONGEST_NAME) continue;
        const agreed = agreedFrom(ask.about);
        const code = await together.codeOf(link.link, seat.story, seat.host, ask.player, ask.name);
        found.push({ member: ask.player, name, agreed, link: id, label: link.label, code });
      } catch (error) {
        if (!(error instanceof VaultError || error instanceof TypeError || error instanceof DOMException)) throw error;
        if (error instanceof VaultError && error.code === "locked") throw error;
      }
    }
    return found;
  }

  /** Nobody comes in under an id that somebody has had, also after they left. */
  private isTaken(player: string): boolean {
    return this.shared.member(player) !== undefined || this.book.now.people.some((one) => one.player === player);
  }

  async refuse({ member }: Knock): Promise<void> {
    await this.server.refuse({ story: this.shared.seat.story, player: member.player });
  }

  /** Lets somebody in whose code is the same. Call it only once the host has said so.
   * `before` runs before a new key for them: `HostStore.sendWaiting`. */
  letIn({ member, name, agreed, link }: Knock, since: Since, before: () => Promise<void>): Promise<void> {
    return this.inTurn(async () => {
      const { shared, book } = this;
      const { story } = shared.seat;
      const { player } = member;
      const { explicit, wants_explicit } = await book.read();
      if ((explicit || wants_explicit) && !agreed.explicit) throw new ApiError("forbidden");
      await shared.pull();
      if (this.isTaken(player)) throw new ApiError("conflict");
      if (since === "from here on") await before();
      // Before the server does it, so that no AI reads on without their yes.
      const person: Person = { player, name, member, agreed, persona: null, portrait: null, gone: false };
      await book.change((now) => ({ ...now, people: [...now.people, person] }));
      try {
        // Whoever comes in now must not open what was written before.
        if (since === "from here on" && shared.all("closing").length + shared.messages().length > 0) await this.newKey(member);
        else await this.admit(story, member);
      } catch (error) {
        await shared.refresh().catch(() => undefined);
        // An answer can get lost.
        if (!shared.member(player)) {
          await book.change((now) => ({ ...now, people: now.people.filter((one) => one.player !== player) }));
          throw error;
        }
      }
      await this.markLink(link, "used");
      await shared.refresh();
      const first = since === "from here on" ? shared.vault : shared.keys[0]!.vault;
      await book.change((now) => ({ ...now, people: now.people.map((one) => (one.player === player ? { ...one, since: first } : one)) }));
    });
  }

  /** With all the keys that there are. */
  private async admit(story: string, member: Player): Promise<void> {
    const { shared, server } = this;
    const { player } = member;
    const replaces = shared.list.number;
    const number = together.nextNumber(replaces);
    const handed = await Promise.all(shared.keys.map((key) => this.hand(key, number, member)));
    const players = await this.seal(shared.vault, { ...shared.list, number, players: [...shared.list.players, member] });
    await server.letIn({ story, player, replaces, players, handed });
  }

  // Leaving

  takeOut(player: string): Promise<void> {
    return this.inTurn(async () => {
      await this.server.takeOut({ story: this.shared.seat.story, player });
      await this.newKey();
    });
  }

  /** Makes a new key if somebody left, so that they can read nothing that comes. */
  mend(): Promise<void> {
    return this.inTurn(async () => {
      await this.shared.refresh();
      if (this.shared.state === "waits_for_host") await this.newKey();
    });
  }

  end(): Promise<void> {
    return this.inTurn(async () => {
      await this.server.end(this.shared.seat.story);
      await this.shared.refresh();
    });
  }

  private async seal(vault: string, { number, closing, holds, players }: Omit<together.PlayerList, "host" | "service">) {
    const key = this.shared.seat.story_keys.find((one) => one.vault === vault)!;
    const shared = await together.openStory(key, this.own);
    // What each has agreed to stands in their own yes, because it can change without a new list.
    const list = { number, closing, holds, players, service: "" };
    const { blob } = await together.sealPlayers(shared, this.shared.me, this.shared.seat.story, list);
    return { number, blob: toBase64(blob) };
  }

  private async hand(key: together.StoryKey, number: number, to: Player) {
    const { me, seat } = this.shared;
    return { player: to.player, vault: key.vault, blob: toBase64(await together.handOver(me, seat.story, key, number, to)) };
  }

  /** A new key for everybody who is still in it, and for whoever comes in with it.
   * With it goes the last word on the one before. */
  private async newKey(comes?: Player): Promise<void> {
    const { shared, book, server } = this;
    const { story } = shared.seat;
    await shared.refresh();
    const { closing, hash, seen } = await shared.closeVault();
    const fresh = together.newStoryKey();
    // Kept first, so that nothing is locked with a key that nobody has.
    await shared.keep(fresh);
    const { still_in } = shared.info;
    const replaces = shared.list.number;
    const number = together.nextNumber(replaces);
    const stay = shared.list.players.filter(({ player }) => still_in.includes(player));
    const players = comes ? [...stay, comes] : stay;
    const list = await this.seal(fresh.vault, { number, closing: hash, holds: book.now.explicit, players });
    const others = players.filter(({ player }) => player !== shared.player);
    const handed = await Promise.all(others.map((one) => this.hand(fresh, number, one)));
    const lets_in = comes?.player ?? null;
    await server.newKey({ story, vault: fresh.vault, replaces, players: list, lets_in, handed, seen, closing });
    const isGone = ({ player }: Person) => !players.some((one) => one.player === player);
    await book.change((now) => ({ ...now, people: now.people.map((one) => (isGone(one) ? { ...one, gone: true } : one)) }));
    await shared.refresh();
  }
}

/** What a stranger says they agree to. */
export function agreedFrom(given: unknown): Agreed {
  const { services, explicit } = fieldsOf(given, ["services", "explicit"]);
  if (!Array.isArray(services) || services.length > MOST_SERVICES || typeof explicit !== "boolean") throw new TypeError("Not a yes");
  return { services: services.map(serviceFrom), explicit };
}

export function serviceFrom(given: unknown): ServiceShown {
  const { id, name, local } = fieldsOf(given, ["id", "name", "local"]);
  if (typeof id !== "string" || typeof name !== "string" || typeof local !== "boolean") throw new TypeError("Not a service");
  return { id, name, local };
}

/** An object with exactly these fields. */
export function fieldsOf<K extends string>(given: unknown, names: readonly K[]): Record<K, unknown> {
  const isObject = typeof given === "object" && given !== null && !Array.isArray(given);
  if (!isObject || Object.keys(given).length !== names.length || !names.every((name) => Object.hasOwn(given, name))) {
    throw new TypeError("Other fields than expected");
  }
  return given as Record<K, unknown>;
}
