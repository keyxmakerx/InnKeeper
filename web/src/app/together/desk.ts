import { ApiError, type Data } from "../data";
import { fromBase64, toBase64, VaultError } from "../vault";
import { Bookmark, type HostBook, type OpenLink, type Person } from "./book";
import type { Agreed, Invitation, Keys, Member, Parts, Players, StoryKey } from "./parts";
import { decode, encode, Shared, type Write } from "./shared";

/** What somebody says who asks to be let in. */
export interface Ask {
  /** What they call themselves. */
  name: string;
  agreed: Agreed;
}

/** Somebody at the door. */
export interface Knock extends Ask {
  player: string;
  member: Member;
  /** The host's own note on the link they came by. */
  label: string;
  /** Compare it with theirs, by another way than the link. */
  code: string;
}

/** How much somebody new may read. */
export type Since = "from here on" | "from the beginning";

const LONGEST_NAME = 60;

export interface NewTable {
  /** The host's own story. */
  chat: string;
  /** The last message that stays with the host. None shares the whole branch. */
  from: string | null;
  so_far: string;
  explicit: boolean;
}

/** Opens one of the host's stories to others. Nothing of it is sent before the
 * first of them is in. */
export async function openTable(data: Data, { keys, server }: Pick<Parts, "keys" | "server">, what: NewTable): Promise<Bookmark<HostBook>> {
  const story = crypto.randomUUID();
  const player = crypto.randomUUID();
  const { keys: own, secrets } = await keys.newPlayer();
  const me = await keys.usePlayer({ player, keys: own }, secrets);
  const first = keys.newStoryKey();
  const list = {
    story,
    host: player,
    number: Date.now(),
    players: [{ id: player, keys: own, vaults: [first.vault] }],
    vaults: [{ id: first.vault, start: keys.newStart() }],
  };
  const { explicit, ...rest } = what;
  // The keys first. Without them, a page that closes now would leave a story that nobody can open.
  const book = await Bookmark.create<HostBook>(data, {
    ...rest,
    role: "host",
    story,
    player,
    keys: own,
    secrets,
    host: { player, keys: own },
    list: null,
    story_keys: [first],
    explicit,
    wants_explicit: explicit,
    wanted: [],
    met: [],
    taken: 0,
    links: [],
    people: [],
  });
  const players = { number: list.number, blob: toBase64(await keys.sealPlayers(first, list, me)) };
  try {
    await server.start({ story, vault: first.vault, player, players });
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
    private readonly keys: Keys,
    private readonly server: Parts["server"],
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

  /** A link for one person. Returns what comes after `#join=`. */
  async invite(label: string, says: Invitation): Promise<OpenLink> {
    const { story } = this.shared.seat;
    const { link, findHash, blob } = await this.keys.sealInvite(story, this.shared.me, encode(says));
    const { id, last_day } = await this.server.newLink({ story, find_hash: findHash, blob: toBase64(blob) });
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
    const { shared, keys, book } = this;
    const { story } = shared.seat;
    const found: Knock[] = [];
    for (const { link: id, player, blob } of await this.server.asks(story)) {
      const link = book.now.links.find((one) => one.id === id && one.state === "open" && one.last_day * 1000 + DAY > Date.now());
      if (!link) continue;
      try {
        const { asker, content } = await keys.openAsk(link.link, story, shared.me, player, fromBase64(blob));
        const { name, agreed } = askFrom(decode(content));
        const code = await keys.code(link.link, story, shared.seat.host, asker, name);
        found.push({ player, member: asker, name, agreed, label: link.label, code });
      } catch (error) {
        if (!(error instanceof VaultError || error instanceof SyntaxError || error instanceof TypeError)) throw error;
      }
    }
    return found;
  }

  async refuse(player: string): Promise<void> {
    await this.server.refuse(this.shared.seat.story, player);
  }

  /** Lets somebody in whose code is the same. Call it only once the host has said so. */
  letIn({ player, member, name, agreed }: Knock, since: Since): Promise<void> {
    return this.inTurn(async () => {
      const { shared, book, server } = this;
      const { story } = shared.seat;
      const { explicit, wants_explicit } = book.now;
      if ((explicit || wants_explicit) && !agreed.explicit) throw new ApiError("forbidden");
      await shared.pull();
      // Whoever comes in now must not open what was written before.
      if (since === "from here on" && shared.messages().length > 0) await this.newKey([]);
      const now = shared.players;
      const vaults = since === "from here on" ? [shared.info.vault] : now.vaults.map(({ id }) => id);
      const list = this.after({ ...now, players: [...now.players, { id: player, keys: member.keys, vaults }] });
      const its = shared.seat.story_keys.filter(({ vault }) => vaults.includes(vault));
      const handed = [await this.hand(member, its, list.number)];
      // Before the server does it, so that no AI reads on without their yes.
      const asked = (await server.asks(story)).find((one) => one.player === player);
      if (!asked) throw new ApiError("not_found");
      const person: Person = { player, name, member, vaults, agreed, persona: null, gone: false };
      await book.change((one) => ({ ...one, people: [...one.people.filter((other) => other.player !== player), person] }));
      try {
        await server.letIn({ story, player, players: await this.seal(list, shared.seat.story_keys), handed });
      } catch (error) {
        await book.change((one) => ({ ...one, people: one.people.filter((other) => other.player !== player) }));
        throw error;
      }
      await this.markLink(asked.link, "used");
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
      // It may have broken off before the last word on a key was written.
      if (this.shared.state === "open") await this.closeAll();
    });
  }

  end(): Promise<void> {
    return this.inTurn(async () => {
      await this.server.end(this.shared.seat.story);
      await this.shared.refresh();
    });
  }

  private after(players: Omit<Players, "hash">): Omit<Players, "hash"> {
    const { story, host, players: all, vaults } = players;
    return { story, host, number: Math.max(Date.now(), this.shared.players.number + 1), players: all, vaults };
  }

  private async seal(list: Omit<Players, "hash">, story_keys: readonly StoryKey[]) {
    const newest = story_keys.find(({ vault }) => vault === list.vaults.at(-1)!.id)!;
    return { number: list.number, blob: toBase64(await this.keys.sealPlayers(newest, list, this.shared.me)) };
  }

  private async hand(to: Member, story_keys: readonly StoryKey[], number: number) {
    const { story } = this.shared.seat;
    const blob = toBase64(await this.keys.hand(story_keys, story, number, to, this.shared.me));
    return { player: to.player, vault: story_keys.at(-1)!.vault, blob };
  }

  /** A new vault for everybody but `gone`, and the last word on the one before. */
  private async newKey(gone: readonly string[]): Promise<void> {
    const { shared, keys, book, server } = this;
    const { story, player: host } = shared.seat;
    await shared.pull();
    const fresh = keys.newStoryKey();
    const now = shared.players;
    const story_keys = [...shared.seat.story_keys, fresh];
    const list = this.after({
      ...now,
      players: now.players.filter(({ id }) => !gone.includes(id)).map((one) => ({ ...one, vaults: [...one.vaults, fresh.vault] })),
      vaults: [...now.vaults, { id: fresh.vault, start: shared.newestLink }],
    });
    // Kept first, so that nothing is locked with a key that nobody has.
    await shared.keep(fresh);
    const others = list.players.filter(({ id }) => id !== host);
    const handed = await Promise.all(others.map(({ id, keys: its }) => this.hand({ player: id, keys: its }, [fresh], list.number)));
    await server.newKey({ story, vault: fresh.vault, players: await this.seal(list, story_keys), handed });
    await book.change((one) => ({ ...one, people: one.people.map((other) => withKey(other, gone, fresh.vault)) }));
    await shared.refresh();
    await this.closeAll();
  }

  /**
   * The last word on every key that is no longer used: what was locked with it, and
   * who wrote it. Without it, somebody who left could go on writing there together
   * with whoever runs the server. Only those who had the key get it, so whoever
   * comes later learns nothing of what was before.
   */
  private async closeAll(): Promise<void> {
    const { shared, keys, book } = this;
    const writes: Write[] = [];
    for (const { id: vault } of shared.players.vaults) {
      if (vault === shared.info.vault) continue;
      const sealed = shared.sealedIn(vault);
      for (const { id: only, vaults } of shared.players.players) {
        if (!vaults.includes(vault)) continue;
        // Those who left are known from here on, by the keys that they had.
        const former = book.now.people.flatMap(({ gone, player, member, vaults: its }) =>
          gone && its.includes(vault) ? [{ id: player, keys: member.keys, vaults: its.filter((one) => vaults.includes(one)) }] : [],
        );
        for (let part = 0; part === 0 || part * AT_ONCE < sealed.length; part++) {
          const seed = `closing/${vault}/${only}/${part}`;
          if (shared.get(await shared.idOf(seed))) continue;
          const some = sealed.slice(part * AT_ONCE, (part + 1) * AT_ONCE);
          writes.push({ kind: "closing", seed, only, content: decode(await keys.closeVault(vault, some, former)) });
        }
      }
    }
    await shared.write(writes);
  }
}

const DAY = 86_400_000;
/** So many records of a vault are named in one closing. */
const AT_ONCE = 4000;

const withKey = (one: Person, gone: readonly string[], vault: string): Person => {
  if (one.gone) return one;
  return gone.includes(one.player) ? { ...one, gone: true } : { ...one, vaults: [...one.vaults, vault] };
};

function askFrom(given: unknown): Ask {
  const { name, agreed } = given as Partial<Ask>;
  const isFine =
    typeof name === "string" && name.trim() !== "" && name.length <= LONGEST_NAME &&
    typeof agreed?.explicit === "boolean" && Array.isArray(agreed.services) && agreed.services.every((one) => typeof one === "string");
  if (!isFine) throw new TypeError("Not an ask");
  return { name: name.trim(), agreed: { services: agreed.services, explicit: agreed.explicit } };
}
