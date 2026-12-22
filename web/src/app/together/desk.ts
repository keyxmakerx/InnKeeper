import { ApiError, type Data } from "../data";
import { fromBase64, type OpenVault, toBase64, together, VaultError } from "../vault";
import { Bookmark, type HostBook, type OpenLink, type Person } from "./book";
import type { Agreed, Invitation, Server, ServiceShown } from "./parts";
import type { Player, Shared } from "./shared";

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
}

const DAY_MS = 86_400_000;
/** As long as the server keeps a link. */
const LINK_DAYS = 7;
const LONGEST_NAME = 60;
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
    me: player,
    secrets,
    host: player,
    seen: null,
    story_keys: [first],
    explicit,
    wants_explicit: explicit,
    wanted: [],
    met: [],
    hidden: [],
    stays: [],
    answers: [],
    taken: 0,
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
  return book;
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
    await this.server.stopLink(this.shared.seat.story, id);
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
    for (const { link: id, player, blob } of await this.server.asks(seat.story)) {
      const link = this.book.now.links.find((one) => one.id === id);
      if (link?.state !== "open" || link.last_day * 1000 + DAY_MS < Date.now()) continue;
      try {
        const ask = await together.openAsk(me, seat.story, link.link, fromBase64(blob));
        const name = ask.name.trim();
        if (ask.player.player !== player || name === "" || name.length > LONGEST_NAME) continue;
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

  async refuse({ member }: Knock): Promise<void> {
    await this.server.refuse(this.shared.seat.story, member.player);
  }

  /** Lets somebody in whose code is the same. Call it only once the host has said so. */
  letIn({ member, name, agreed, link }: Knock, since: Since): Promise<void> {
    return this.inTurn(async () => {
      const { shared, book, server } = this;
      const { story } = shared.seat;
      const { player } = member;
      const { explicit, wants_explicit } = book.now;
      if ((explicit || wants_explicit) && !agreed.explicit) throw new ApiError("forbidden");
      await shared.pull();
      // Whoever comes in now must not open what was written before.
      const isNew = since === "from here on";
      if (isNew && shared.messages().length > 0) await this.newKey([]);
      const number = together.nextNumber(shared.list.number);
      const keys = shared.seat.story_keys.filter(({ vault }) => !isNew || vault === shared.vault);
      const handed = await Promise.all(keys.map((key) => this.hand(key, number, member)));
      const players = await this.seal(shared.vault, { ...shared.list, number, players: [...shared.list.players, member] });
      // Before the server does it, so that no AI reads on without their yes.
      const person: Person = { player, name, member, agreed, persona: null, gone: false };
      const without = (now: HostBook) => now.people.filter((one) => one.player !== player);
      await book.change((now) => ({ ...now, people: [...without(now), person] }));
      try {
        await server.letIn({ story, player, players, handed });
      } catch (error) {
        await book.change((now) => ({ ...now, people: without(now) }));
        throw error;
      }
      await this.markLink(link, "used");
      await shared.refresh();
    });
  }

  // Leaving

  takeOut(player: string): Promise<void> {
    return this.inTurn(async () => {
      await this.server.takeOut(this.shared.seat.story, player);
      await this.newKey([player]);
    });
  }

  /** Makes a new key if somebody left, so that they can read nothing that comes. */
  mend(): Promise<void> {
    return this.inTurn(async () => {
      await this.shared.refresh();
      if (this.shared.state === "waits_for_host") await this.newKey(this.shared.info.left ?? []);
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

  /** A new key for everybody but `gone`, and the last word on the one before. */
  private async newKey(gone: readonly string[]): Promise<void> {
    const { shared, book, server } = this;
    const { story } = shared.seat;
    await shared.pull();
    const { parts, hash } = await shared.closeVault();
    const fresh = together.newStoryKey();
    // Kept first, so that nothing is locked with a key that nobody has.
    await shared.keep(fresh);
    const number = together.nextNumber(shared.list.number);
    const players = shared.list.players.filter(({ player }) => !gone.includes(player));
    const list = await this.seal(fresh.vault, { number, closing: hash, holds: book.now.explicit, players });
    const others = players.filter(({ player }) => player !== shared.player);
    const handed = await Promise.all(others.map((one) => this.hand(fresh, number, one)));
    const closing = parts.map(({ id, blob }) => ({ id, blob: toBase64(blob) }));
    await server.newKey({ story, vault: fresh.vault, players: list, handed, closing });
    await book.change((now) => ({ ...now, people: now.people.map((one) => (gone.includes(one.player) ? { ...one, gone: true } : one)) }));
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
