import { emptyMessage, openMessage, openRoleplay, saveMessage, saveRoleplay } from "../../engine/saved";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { TogetherState } from "../../protocol/TogetherState";
import { sameService } from "../ai/stream";
import { withMeanwhile } from "../chat/personas";
import { isDeleted, isPerson, reworded } from "../chat/story.svelte";
import { Tree } from "../chat/tree";
import { ApiError, type Change, type Data, type Draft, type Item } from "../data";
import type { Bookmark, HostBook, Person } from "./book";
import type { Agreed, NewIds, OpenNotes, Rules, SecretNotes, ServiceShown, StoryStore, TogetherStory } from "./parts";
import type { Entry, Shared, Write } from "./shared";
import { isOldEnough } from "./words";

/** The server takes this many writes at once. */
const AT_ONCE = 100;
/** Others may write while the host's browser does. */
const ROUNDS = 10;

export interface Unanswered {
  service: ServiceRef;
  shown: ServiceShown;
  /** Names of those who have not said yes. */
  missing: string[];
}

export interface HostOptions {
  data: Data;
  book: Bookmark<HostBook>;
  shared: Shared;
  rules: Rules;
  /** What the others are told about an AI service. */
  describe: (service: ServiceRef) => Omit<ServiceShown, "id">;
  /** Whether this window is the one that plays. Another one changes nothing for the others. */
  plays: () => boolean;
}

/**
 * The host plays from their own records, as always. This stands between the
 * playing screen and those records: what may leave goes on to the shared story,
 * and what the others write comes in.
 *
 * It is also the one place that decides which AI services read the story:
 * `readers` never holds one that somebody in it has not agreed to.
 */
export class HostStore implements StoryStore {
  /** Why the others do not see the newest yet. */
  behind: "offline" | "failed" | undefined;

  private readonly data: Data;
  private readonly book: Bookmark<HostBook>;
  private readonly shared: Shared;
  private readonly rules: Rules;
  private readonly describe: HostOptions["describe"];
  private readonly plays: () => boolean;
  private readonly unsubscribe: (() => void)[];
  /** The host's own messages, kept up to date. */
  private tree = new Tree();
  private stale = new Set<string>();
  private loaded = false;
  /** One change to the story after another. */
  private saving: Promise<unknown> = Promise.resolve();
  private working: Promise<void> | undefined;
  private again = false;
  private closed = false;
  /** What each thing of the host is called in the shared story, and the way back. */
  private readonly names = new Map<string, string>();
  private readonly listeners = new Set<() => void>();

  constructor({ data, book, shared, rules, describe, plays }: HostOptions) {
    this.data = data;
    this.book = book;
    this.shared = shared;
    this.rules = rules;
    this.describe = describe;
    this.plays = plays;
    this.unsubscribe = [data.subscribe((changes) => this.heard(changes)), shared.subscribe(() => this.kick())];
  }

  close(): void {
    this.closed = true;
    for (const stop of this.unsubscribe) stop();
    this.listeners.clear();
    this.tree = new Tree();
  }

  /** Calls back when the two stories have been brought together. */
  onchange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  // What the playing screen asks of a store

  get problem() {
    return this.data.problem;
  }
  subscribe: Data["subscribe"] = (listener) => this.data.subscribe(listener);
  fetchPage: Data["fetchPage"] = (...where) => this.data.fetchPage(...where);
  sync: Data["sync"] = () => this.data.sync();
  conflicts: Data["conflicts"] = () => this.data.conflicts();
  savePicture: Data["savePicture"] = (...picture) => this.data.savePicture(...picture);
  loadPicture: Data["loadPicture"] = (id) => this.data.loadPicture(id);
  removePicture: Data["removePicture"] = (id) => this.data.removePicture(id);
  keepPictures: Data["keepPictures"] = (...used) => this.data.keepPictures(...used);

  async get<T>(id: string): Promise<Item<T> | undefined> {
    const theirs = this.book.now.people.find(({ persona }) => persona?.id === id)?.persona;
    if (theirs) return { id, collection: "persona", parent: null, synced: true, state: "open", content: theirs as T };
    const item = await this.data.get<T>(id);
    if (id !== this.book.now.chat || item?.state !== "open") return item;
    // Also if something else has written to the record.
    const story = item.content as SavedRoleplay;
    const readers = await this.agreed(story.readers ?? []);
    return { ...item, content: { ...story, readers } as T };
  }

  list: Data["list"] = (...where) => this.data.list(...where);

  async save(draft: Draft): Promise<string> {
    return (await this.saveAll([draft]))[0]!;
  }

  saveAll(drafts: Draft[]): Promise<string[]> {
    return this.inTurn(async () => {
      const { chat, people } = this.book.now;
      if (drafts.some(({ id }) => people.some(({ persona }) => persona && persona.id === id))) throw new ApiError("forbidden");
      const mended = await this.mend(drafts);
      const ids = await this.data.saveAll(mended);
      if (mended.some((one) => one.id === chat || one.parent === chat)) this.kick();
      return ids;
    });
  }

  async remove(id: string): Promise<void> {
    await this.inTurn(() => this.data.remove(id));
    this.kick();
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.saving.then(task);
    this.saving = result.catch(() => undefined);
    return result;
  }

  // Saving in the host's own records

  private async mend(drafts: readonly Draft[]): Promise<Draft[]> {
    const { chat } = this.book.now;
    const isOurs = (one: Draft) => one.collection === "message" && one.parent === chat;
    if (!drafts.some((one) => one.id === chat || isOurs(one))) return [...drafts];
    const now = await this.story();
    await this.load();
    const done: Draft[] = [];
    for (const draft of drafts) {
      if (isOurs(draft)) done.push({ ...draft, content: this.mendMessage(asMessage(draft.content), now) });
      else if (draft.id === chat) done.push({ ...draft, content: await this.mendStory(asStory(draft.content), now) });
      else done.push(draft);
    }
    return done;
  }

  private mendMessage(message: SavedMessage, now: SavedRoleplay | undefined): unknown {
    const known = this.tree.get(message.id);
    const isTheirs = isPerson(message.from) && this.personOf(message.from.persona) !== undefined;
    // The host may take away what somebody else wrote, and never put other words there.
    if (isTheirs && (!known || (known.text !== message.text && !isDeleted(message)))) throw new ApiError("forbidden");
    if (known || !now) return plain(message);
    // Somebody wrote while this was being written. It comes after theirs.
    const since = this.tree.branch(now.newest).messages;
    const at = since.findIndex(({ id }) => id === message.after);
    const later = message.after === null ? since : at < 0 ? [] : since.slice(at + 1);
    const onlyTheirs = later.every(({ from }) => isPerson(from) && this.personOf(from.persona));
    return plain(later.length > 0 && onlyTheirs ? { ...message, after: later.at(-1)!.id } : message);
  }

  private async mendStory(next: SavedRoleplay, now: SavedRoleplay | undefined): Promise<unknown> {
    const mended = this.withPeople(next, now?.playing);
    const readers = await this.agreed(mended.readers);
    const refused = mended.readers.filter((one) => !readers.some((other) => sameService(one, other)));
    if (refused.length > 0) await this.want(refused);
    return JSON.parse(saveRoleplay({ ...mended, readers })) as unknown;
  }

  private personOf(persona: string): Person | undefined {
    return this.book.now.people.find((one) => one.persona?.id === persona);
  }

  /** Everybody at the table stands by: on stage, and no AI writes for them. */
  private withPeople(story: SavedRoleplay, playing: string | undefined): SavedRoleplay {
    let next = story;
    for (const { persona, gone } of this.book.now.people) {
      if (!persona) continue;
      const { id } = persona;
      if (!next.personas.some((one) => one.id === id)) {
        next = { ...next, personas: [...next.personas, { id, kind: "persona" }] };
      }
      const member = next.cast.find(({ piece }) => piece === id);
      if (gone && member?.place === "stage") next = withMeanwhile(next, id, "leaves");
      else if (!gone && (!member || !member.muted)) next = withMeanwhile(next, id, "stands_by");
    }
    // Nobody plays somebody else's persona.
    if (this.personOf(next.playing)) {
      const own = next.personas.find(({ id }) => !this.personOf(id));
      next = { ...next, playing: playing && !this.personOf(playing) ? playing : own!.id };
    }
    return next;
  }

  // Which AI services read the story

  /** Those of them that everybody in the story has said yes to. */
  private async agreed(services: readonly ServiceRef[]): Promise<ServiceRef[]> {
    const shown = await Promise.all(services.map((one) => this.show(one)));
    return services.filter((_, n) => this.missing(shown[n]!.id).length === 0);
  }

  private missing(service: string): Person[] {
    return this.book.now.people.filter(({ gone, agreed }) => !gone && !agreed.services.includes(service));
  }

  async show(service: ServiceRef): Promise<ServiceShown> {
    return { id: await this.nameFor(`service/${JSON.stringify(service)}`), ...this.describe(service) };
  }

  /** Asks everybody whether these may read the story. */
  async want(services: readonly ServiceRef[]): Promise<void> {
    await this.book.change((now) => {
      const fresh = services.filter((one) => !now.wanted.some((other) => sameService(one, other)));
      return fresh.length > 0 ? { ...now, wanted: [...now.wanted, ...fresh] } : now;
    });
    this.kick();
  }

  async noLongerWant(service: ServiceRef): Promise<void> {
    await this.book.change((now) => ({ ...now, wanted: now.wanted.filter((one) => !sameService(one, service)) }));
    this.kick();
  }

  /** Whether the story holds sexual content. If it does from now on, everybody is asked. */
  async stateExplicit(explicit: boolean): Promise<void> {
    await this.book.change((now) => ({ ...now, wants_explicit: explicit, explicit: explicit && now.explicit }));
    this.kick();
  }

  async unanswered(): Promise<Unanswered[]> {
    return Promise.all(
      this.book.now.wanted.map(async (service) => {
        const shown = await this.show(service);
        return { service, shown, missing: this.missing(shown.id).map(({ name }) => name) };
      }),
    );
  }

  /** Takes up what everybody has agreed to by now, and stops what somebody has not. */
  private async settle(): Promise<void> {
    const { wants_explicit, explicit, people, chat, wanted } = this.book.now;
    if (wants_explicit && !explicit && people.every(({ gone, agreed }) => gone || agreed.explicit)) {
      await this.book.change((now) => ({ ...now, explicit: true }));
    }
    const item = await this.data.get<SavedRoleplay>(chat);
    if (item?.state !== "open") return;
    const now = asStory(item.content);
    const fresh = await this.agreed(wanted);
    const kept = await this.agreed(now.readers);
    const readers = [...kept, ...fresh.filter((one) => !kept.some((other) => sameService(one, other)))];
    const next = this.withPeople({ ...now, readers }, now.playing);
    const lost = now.readers.filter((one) => !kept.includes(one));
    if (lost.length > 0) await this.want(lost);
    if (JSON.stringify(next) !== JSON.stringify(now)) {
      await this.data.save({ id: chat, collection: "chat", content: JSON.parse(saveRoleplay(next)) });
    }
    if (fresh.length > 0) {
      await this.book.change((book) => ({ ...book, wanted: book.wanted.filter((one) => !fresh.some((other) => sameService(one, other))) }));
    }
  }

  // Bringing the two stories together

  private heard(changes: readonly Change[]): void {
    const { chat, met } = this.book.now;
    let ours = false;
    for (const { id, collection, parent } of changes) {
      if (collection === "message" && parent === chat) this.stale.add(id);
      ours ||= parent === chat || id === chat || met.includes(id);
    }
    if (ours) this.kick();
  }

  private async story(): Promise<SavedRoleplay | undefined> {
    const item = await this.data.get<SavedRoleplay>(this.book.now.chat);
    return item?.state === "open" ? asStory(item.content) : undefined;
  }

  private async load(): Promise<void> {
    const { chat } = this.book.now;
    if (!this.loaded) {
      this.stale.clear();
      const items = await this.data.list<SavedMessage>("message", chat);
      this.tree = new Tree(items.flatMap((item) => (item.state === "open" ? [asMessage(item.content)] : [])));
      this.loaded = true;
    }
    while (this.stale.size > 0) {
      const [id] = this.stale;
      this.stale.delete(id!);
      const item = await this.data.get<SavedMessage>(id!);
      if (item?.state === "open" && item.parent === chat) this.tree.put(asMessage(item.content));
      else this.tree.remove(id!);
    }
  }

  /** Brings both together soon. Never throws. */
  kick(): void {
    void this.meet();
  }

  /** Takes in what the others wrote, and passes on what they may have. */
  meet(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.again = true;
    this.working ??= (async () => {
      try {
        while (this.again && !this.closed) {
          this.again = false;
          await this.once();
        }
        this.behind = undefined;
      } catch (error) {
        if (this.closed) return;
        this.behind = error instanceof ApiError && error.code === "offline" ? "offline" : "failed";
      } finally {
        this.working = undefined;
        for (const listener of [...this.listeners]) listener();
      }
    })();
    return this.working;
  }

  private async once(): Promise<void> {
    if (!this.plays()) return;
    for (let round = 0; round < ROUNDS && !this.closed; round++) {
      await this.inTurn(async () => {
        await this.takePeople();
        await this.settle();
        await this.takeMessages();
      });
      if (this.shared.state !== ("open" satisfies TogetherState)) return;
      const writes = await this.inTurn(() => this.toWrite());
      if (writes.length === 0) return;
      for (let at = 0; at < writes.length; at += AT_ONCE) await this.shared.write(writes.slice(at, at + AT_ONCE));
    }
  }

  /** What the others bring: their persona, and what they have agreed to. */
  private async takePeople(): Promise<void> {
    for (const entry of this.shared.all("persona")) {
      const person = this.book.now.people.find(({ player }) => player === entry.author);
      if (!person || person.gone || entry.state !== "open" || entry.only !== entry.author) continue;
      // One persona for each. Their next one is a new version of the same record.
      if (person.persona && person.persona.id !== entry.id) continue;
      let persona: Piece;
      let agreed: Agreed;
      try {
        ({ persona, agreed } = this.rules.takeBrought(entry.content, entry.id));
      } catch {
        continue;
      }
      if (!person.persona && (await this.data.get(entry.id))) continue;
      const { explicit, wants_explicit } = this.book.now;
      const fits = !(explicit || wants_explicit) || (agreed.explicit && isOldEnough(persona));
      const next = { ...person, agreed: fits ? agreed : { ...agreed, explicit: false }, persona: fits ? persona : person.persona };
      if (JSON.stringify(next) === JSON.stringify(person)) continue;
      await this.book.change((now) => ({ ...now, people: now.people.map((one) => (one.player === next.player ? next : one)) }));
    }
  }

  private async takeMessages(): Promise<void> {
    const { book, shared, data } = this;
    const { chat } = book.now;
    const story = await this.story();
    if (!story) return;
    await this.load();
    const { tree } = this;
    const changed = new Map<string, SavedMessage>();
    const put = (message: SavedMessage) => {
      tree.put(message);
      changed.set(message.id, message);
    };
    let { newest } = story;
    let { taken } = book.now;

    const entries = shared.messages();
    const order = new Map(entries.map(({ id, place }) => [id, place]));
    const placeOf = async (own: SavedMessage) => order.get(this.isFromOthers(own) ? own.id : await this.nameFor(`message/${own.id}`));

    for (const entry of entries) {
      if (entry.author === shared.me.player) continue;
      const person = book.now.people.find(({ player }) => player === entry.author);
      if (!person) continue;
      const own = tree.get(entry.id);
      if (own) {
        const next = this.asChanged(own, entry, person);
        if (next) put(next);
        continue;
      }
      if (entry.place <= taken || entry.state !== "open" || !person.persona) continue;
      taken = entry.place;
      let given;
      try {
        given = this.rules.takeMessage(entry.content);
      } catch {
        continue;
      }
      // An id that already means something here is refused.
      if (await data.get(entry.id)) continue;

      // After the last one on screen that everybody has before it.
      const branch = tree.branch(newest).messages;
      let after: SavedMessage | undefined;
      let next: SavedMessage | undefined;
      for (const one of branch.toReversed()) {
        const place = await placeOf(one);
        const isBefore = place === undefined ? !this.isAfterStart(one) : place < entry.place;
        // What only the host has stays with what it follows.
        const isPrivate = place === undefined && !isBefore && this.isKeptBack(one, branch);
        if (isBefore || isPrivate) after ??= one;
        if (isBefore) break;
        if (!isPrivate) [next, after] = [one, undefined];
      }
      const moved = next ? [...tree.versions(next)] : [];
      put(asSaved(entry.id, after?.id ?? null, given, person.persona, story));
      if (next) for (const one of moved) put({ ...one, after: entry.id });
      else newest = entry.id;
    }

    const drafts: Draft[] = [...changed.values()].map((message) => ({
      id: message.id,
      collection: "message",
      parent: chat,
      content: plain(message),
    }));
    if (newest !== story.newest) {
      drafts.push({ id: chat, collection: "chat", content: JSON.parse(saveRoleplay({ ...story, newest })) });
    }
    if (drafts.length > 0) await data.saveAll(drafts);
    if (taken !== book.now.taken) await book.change((now) => ({ ...now, taken: Math.max(now.taken, taken) }));
  }

  private isFromOthers({ from }: SavedMessage): boolean {
    return isPerson(from) && this.personOf(from.persona) !== undefined;
  }

  /** The host's copy of what somebody else wrote, if that has changed since. */
  private asChanged(own: SavedMessage, entry: Entry, person: Person): SavedMessage | undefined {
    if (isDeleted(own)) return undefined;
    if (entry.state === "removed" || (entry.state === "emptied" && person.gone)) return emptyMessage(own);
    if (entry.state !== "open") return undefined;
    try {
      const { text } = this.rules.takeMessage(entry.content);
      return text === own.text ? undefined : reworded(own, text);
    } catch {
      return undefined;
    }
  }

  /** Whether a message of the host's stays with the host. */
  private isKeptBack(message: SavedMessage, branch: readonly SavedMessage[]): boolean {
    return this.rules.message(message, () => undefined, this.isAnswerToOthers(message, branch)) === "kept_back";
  }

  /** Whether the last person who wrote before this was somebody else than the host. */
  private isAnswerToOthers(message: SavedMessage, branch: readonly SavedMessage[]): boolean {
    const before = branch.slice(0, branch.indexOf(message)).findLast(({ from }) => isPerson(from));
    return before !== undefined && this.isFromOthers(before);
  }

  /** Whether the others may have it at all. */
  private isAfterStart(message: SavedMessage): boolean {
    const { from } = this.book.now;
    if (from === null) return true;
    return !this.tree.branch(from).messages.some(({ id }) => id === message.id);
  }

  private async nameFor(own: string): Promise<string> {
    const known = this.names.get(own);
    if (known) return known;
    const name = await this.shared.idOf(own);
    this.names.set(own, name);
    return name;
  }

  /** What stands in the shared story and should not, or the other way round. */
  private async toWrite(): Promise<Write[]> {
    const { book, shared, rules, tree } = this;
    const story = await this.story();
    if (!story) return [];
    await this.load();
    const { messages, whole } = tree.branch(story.newest);
    // Without all of it nobody can say what does not belong there.
    if (!whole) return [];
    const branch = messages.filter((one) => this.isAfterStart(one));

    const met = new Set([...book.now.met, ...rules.met(story, branch), ...onStage(story)]);
    if (met.size !== book.now.met.length) await book.change((now) => ({ ...now, met: [...new Set([...now.met, ...met])] }));

    const casts = new Map<string, string>();
    const people = [...new Set([...story.personas.map(({ id }) => id), ...met])];
    for (const own of people) casts.set(own, await this.nameFor(`cast/${own}`));
    const ids: NewIds = (own) => casts.get(own);

    const writes: Write[] = [];
    const put = async (kind: Write["kind"], seed: string, content: unknown, only: string | null = null) => {
      const known = shared.get(await this.nameFor(seed));
      const isOld = only === null && known !== undefined && known.vault !== shared.info.vault;
      const isSame = known?.state === (content === undefined ? "removed" : "open") && same(known.content, content);
      // Under an old key, a message can be taken away and no longer changed.
      if (kind === "message" && isOld && !isSame) {
        if (content === "kept_back" && known.state === "open") writes.push({ kind, seed, only, content: undefined });
      } else if (!isSame || (isOld && kind !== "message" && kind !== "ledger")) {
        if (known || content !== undefined) writes.push({ kind, seed, only, content });
      }
    };

    for (const own of people) {
      const person = this.personOf(own);
      const item = await this.get<Piece>(own);
      if (item?.state !== "open") continue;
      const isPersona = story.personas.some(({ id }) => id === own);
      const place = own === story.playing ? "stage" : (story.cast.find(({ piece }) => piece === own)?.place ?? "away");
      const player = person?.player ?? (isPersona ? shared.me.player : null);
      await put("cast", `cast/${own}`, rules.cast(item.content, ids(own)!, player, place));
    }

    // What everybody reads, in order, so that new ones follow each other.
    const shown = new Set<string>();
    for (const message of branch) {
      const { open, secret } = rules.notes(message, ids);
      if (this.isFromOthers(message)) {
        const entry = shared.get(message.id);
        if (!entry) continue;
        if (isDeleted(message)) {
          if (entry.state !== "removed") writes.push({ kind: "message", id: message.id, content: undefined });
          continue;
        }
        shown.add(message.id);
        await put("ledger", `notes/${message.id}`, { message: message.id, ...open } satisfies OpenNotes);
      } else {
        const seed = `message/${message.id}`;
        shown.add(await this.nameFor(seed));
        const content = rules.message(message, ids, this.isAnswerToOthers(message, branch));
        // Nobody has to know that there is something.
        if (content === "kept_back" && !shared.get(await this.nameFor(seed))) continue;
        await put("message", seed, content);
      }
      for (const { player, persona, gone } of book.now.people) {
        if (!persona || gone) continue;
        const ledger = secret.find((one) => one.persona === persona.id)?.ledger ?? [];
        const about = this.isFromOthers(message) ? message.id : await this.nameFor(`message/${message.id}`);
        const lines = ledger.length > 0 ? ({ message: about, ledger } satisfies SecretNotes) : undefined;
        await put("ledger", `secret/${player}/${message.id}`, lines, player);
      }
    }
    const off: string[] = [];
    for (const entry of shared.messages()) {
      if (shown.has(entry.id) || entry.state !== "open") continue;
      if (entry.author !== shared.me.player) off.push(entry.id);
      else if (entry.content !== "kept_back") {
        const isOld = entry.vault !== shared.info.vault;
        writes.push({ kind: "message", id: entry.id, content: isOld ? undefined : "kept_back" });
      }
    }

    const { explicit, wants_explicit, wanted, so_far } = book.now;
    const whole_story: TogetherStory = {
      ...rules.story(story, ids, so_far),
      services: await Promise.all((await this.agreed(story.readers)).map((one) => this.show(one))),
      wanted: await Promise.all(wanted.map((one) => this.show(one))),
      explicit,
      wants_explicit,
      off,
    };
    await put("story", "story", whole_story);
    return writes;
  }
}

const onStage = ({ cast }: SavedRoleplay): string[] =>
  cast.filter(({ place }) => place === "stage").map(({ piece }) => piece);

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const asStory = (content: unknown): SavedRoleplay => openRoleplay(JSON.stringify(content));
const asMessage = (content: unknown): SavedMessage => openMessage(JSON.stringify(content));
const plain = (message: SavedMessage): unknown => JSON.parse(saveMessage(message));

/** What somebody else wrote, as a message of the host's story. Everything but the
 * words is decided here. */
function asSaved(
  id: string,
  after: string | null,
  { text, aside }: ReturnType<Rules["takeMessage"]>,
  persona: Piece,
  story: SavedRoleplay,
): SavedMessage {
  const present = { known: [...new Set([story.playing, ...onStage(story)])] };
  return asMessage({
    id,
    after,
    written: Date.now(),
    from: { persona: persona.id },
    name: persona.name,
    text,
    revision: 0,
    hidden: false,
    present,
    stamp: null,
    out_of_character: aside && { reader: aside === "everyone" ? "everyone" : { only: "narrator" }, standing: false },
    events: [],
    ledger: { read: null, changes: [] },
    mark: null,
    model: null,
    ended: "complete",
    opening: null,
    begins_stretch: false,
    picture: null,
  });
}
