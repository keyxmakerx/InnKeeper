import { asGroup, EngineError, newPiece } from "../../../engine";
import { addOwn, editOwn, printOf, saveOwn, settleChange, stepOf, takeWhatStays, treeStepOf } from "../../../engine/own";
import { openMessage } from "../../../engine/saved";
import type { StoryBook } from "../../../engine/types/StoryBook";
import type { Book } from "../../../protocol/Book";
import type { Collection } from "../../../protocol/Collection";
import type { KindRef } from "../../../protocol/KindRef";
import type { OwnPiece } from "../../../protocol/OwnPiece";
import type { Piece } from "../../../protocol/Piece";
import type { SavedMessage } from "../../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../../protocol/ServiceRef";
import { type Here, type Held as Remembered, ownId, unplaced, versionsIn } from "../../chat/sources";
import { addedBy, isAdded, type Learners, learnersOf } from "../../chat/standing";
import { Tree } from "../../chat/tree";
import type { Today } from "../../../ui/plan";
import { ApiError, type Data, type Item } from "../../data";
import { isCovered as isCoveredIn } from "../../chat/groups";
import { todayIn, toldIn } from "../../chat/happens";
import { stampedHere } from "../../chat/stamps";
import { withOtherStarts, withStarts } from "../../chat/starts";
import { acceptLore } from "../../memory/accept";
import type { ShownMemory } from "../../../engine/types/ShownMemory";
import { memoriesOf } from "../../memory/stored";
import { closeWithout } from "../../close/close.svelte";
import { Agreements, type Describe } from "../../together/agreed.svelte";
import { type Content, Editing, type Entries, type Held } from "../editing.svelte";
import { isFromOthers, isStoryFromOthers } from "../outside";
import { emptyBook } from "../records";
import { isThere } from "../removing";
import { same } from "./merge";
import { inVersion, isLastWord, isOriginal, isVersion, whatIsHere } from "./versions";

/**
 * One story with everything in it, while its page is open. What is changed here
 * counts only here: the story gets a version of its own, and the original stays as
 * it is. The versions are records of the page like any other, so saving, Undo and
 * changes from elsewhere need nothing special for them.
 */
export class StoryPage extends Editing {
  private readonly agreements: Agreements;

  /** `describe`: what the others in a shared story are told about an AI service. */
  constructor(data: Data, id: string, describe: Describe) {
    super(data, id);
    this.agreements = new Agreements(data, describe);
  }

  readonly story = $derived.by(
    () => this.records.get(this.id)?.content as SavedRoleplay | undefined,
  );
  /** All messages, read once a version depends on them. */
  private tree = $state.raw(new Tree());
  private messagesRead = $state(false);
  /** Versions that do not open here, as `versionsIn` tells them. */
  private closedOwn = $state.raw<Pick<ReturnType<typeof versionsIn>, "broken" | "unknown">>({
    broken: new Set(),
    unknown: [],
  });
  /** Made while the page is open. Nothing older can be lost, so it is changed itself. */
  private readonly made = new Set<string>();
  /** Whoever came into the story on this page and was never in it before. */
  private readonly joined = new Set<string>();
  /** The id that a new version of a piece gets, by the piece and the version that it
   * goes on from. The same after Undo, in another tab and on another device, so that
   * two of them never make two versions but ask, as with every other record. */
  private readonly ids = new Map<string, string>();
  /** Pictures of versions that went, for Undo. The server deletes them with the version. */
  private readonly kept = new Map<string, { picture: string; bytes: Uint8Array }>();
  /** Versions that only wait for a picture. */
  private readonly empty = new Set<string>();
  /** What each version began as, for when it was begun elsewhere as well. */
  private readonly began = new Map<string, OwnPiece>();

  /** What is remembered, read once a memory has added something to lore. */
  private held = $state.raw<Remembered>(() => []);

  private readonly messages = $derived.by(() => this.tree.branch(this.story?.newest ?? null).messages);
  private readonly branch = $derived(this.messages.map(stepOf));
  private readonly ofOwn = $derived.by(() =>
    [...this.records.values()].flatMap(({ collection, content }) =>
      collection === "own" ? [content as OwnPiece] : [],
    ),
  );
  /** Versions that depend on a message which is not here yet, or does not open. What is
   * typed now would go under them once it comes. */
  private readonly unplaced = $derived.by(() => {
    if (!this.messagesRead) return [];
    const { messages, whole } = this.tree.branch(this.story?.newest ?? null);
    return unplaced(this.ofOwn, whole, messages);
  });
  /** Whom nobody can show or change here now. */
  private readonly hidden = $derived(
    new Set([
      ...this.closedOwn.broken,
      ...this.ofOwn.flatMap(({ id, piece }) => (this.unplaced.includes(id) ? [piece] : [])),
    ]),
  );
  /** Everybody and all lore as they are at the newest message. */
  private readonly here = $derived.by(() => this.hereWith(() => true));

  private hereWith(counts: (one: OwnPiece) => boolean, saved = this.story): Here | undefined {
    if (!saved) return undefined;
    const { hidden } = this;
    const characters: Piece[] = [];
    const books = new Map<string, StoryBook>();
    const all = [...this.records];
    for (const [id, { collection, content }] of all) {
      if (collection === "lorebook") books.set(id, { book: content as Book, pieces: [] });
      if ((collection === "character" || collection === "persona") && !hidden.has(id)) {
        characters.push(content as Piece);
      }
    }
    for (const [id, { collection, parent, content }] of all) {
      if (collection === "lore" && !hidden.has(id)) books.get(parent!)?.pieces.push(content as Piece);
    }
    const own = this.ofOwn.filter((one) => !hidden.has(one.piece) && counts(one));
    const { messages: branch, held } = this;
    return whatIsHere({ saved, branch, characters, books: [...books.values()], own, held });
  }
  private readonly byId = $derived.by(() => {
    const lore = this.here?.books.flatMap(({ pieces }) => pieces) ?? [];
    return new Map([...lore.map((piece) => [piece.id, piece] as const), ...(this.here?.pieces ?? [])]);
  });
  /** The version that each piece comes from. Those without one are the originals. */
  private readonly holding = $derived.by(
    () => new Map(this.here?.holding.map(({ piece, version }) => [piece, version])),
  );

  private readonly learners = $derived.by((): Learners => {
    if (!this.here || this.unsure || !this.ofOwn.some(isAdded)) return new Map();
    const { roleplay, same } = this.here;
    return learnersOf(roleplay, this.messages, this.ofOwn, this.held(this.messages, same));
  });

  /** When it is in the story, for planning an event. Undefined until that is read. */
  readonly today = $derived.by((): Today | undefined => {
    if (!this.here) return undefined;
    if (this.here.roleplay.stamps === "off") return "off";
    if (!this.messagesRead) return undefined;
    const { roleplay } = this.here;
    const isTogether = roleplay.elsewhere.length === 0;
    return todayIn({ roleplay, branch: isTogether ? stampedHere(roleplay, this.messages) : this.messages });
  });
  /** The message that told each secret, for those on stage. Undefined until they are read. */
  readonly secretsTold = $derived.by((): Readonly<Record<string, string | null>> | undefined => {
    if (!this.here || !this.messagesRead) return undefined;
    const begun = new Set(this.messages.flatMap(({ events }) => events.map(({ event }) => event)));
    // A long branch takes a while to hand over.
    if (!this.lore.some(({ id, plan }) => plan?.reveals && begun.has(id))) return {};
    const { roleplay, pieces, books } = this.here;
    const view = roleplay.elsewhere.length ? asGroup(roleplay, this.messages, null) : { roleplay, branch: this.messages };
    return view ? toldIn({ ...view, pieces, books }) : {};
  });

  /** What is remembered at the newest message, as far as this page has needed it. */
  get remembered(): readonly ShownMemory[] {
    return this.here ? this.held(this.messages, this.here.same) : [];
  }

  /** Reads the messages, once somebody plans an event or comes in. */
  readStory(): Promise<void> {
    return this.inTurn(async () => {
      if (this.messagesRead || this.isClosed()) return;
      // Who knows a secret that came out.
      if (this.story && this.lore.some(({ plan }) => plan?.reveals)) {
        const held = await memoriesOf(this.data, this.story);
        if (this.isClosed()) return;
        this.held = held;
      }
      await this.readMessages();
    });
  }

  /** In the order of the cast. */
  readonly cast = $derived(
    (this.story?.cast ?? []).flatMap((member) => {
      const piece = this.piece(member.piece);
      return piece ? [{ member, piece }] : [];
    }),
  );
  readonly personas = $derived(
    (this.story?.personas ?? []).flatMap(({ id, kind }) =>
      kind === "persona" ? (this.piece(id) ?? []) : [],
    ),
  );
  /** The lorebooks of the story, and those that come along with somebody in it. */
  readonly books = $derived.by(() => {
    const own = this.story?.books ?? [];
    const theirs = this.cast.flatMap(({ piece }) => piece.voice?.books ?? []);
    return [...new Set([...own, ...theirs])].flatMap((id) => {
      const held = this.records.get(id);
      if (held?.collection !== "lorebook") return [];
      const pieces = [...this.records.values()].filter(({ parent }) => parent === id).length;
      const by = this.cast.find(({ piece }) => piece.voice?.books.includes(id))?.piece;
      return [{ book: held.content as Book, pieces, own: own.includes(id), by }];
    });
  });
  readonly lore = $derived.by(() => this.here?.books.flatMap(({ pieces }) => pieces) ?? []);

  get bookIds(): readonly string[] {
    return this.story?.books ?? [];
  }

  get readers(): readonly ServiceRef[] {
    return this.story ? this.agreements.readersOf(this.story) : [];
  }

  override get isShared(): boolean {
    return this.agreements.isShared(this.id);
  }

  override lookAgain(): Promise<void> {
    return this.agreements.read();
  }

  /** As it is in this story. */
  override piece(id: string): Piece | undefined {
    return this.byId.get(id);
  }

  /** A version did not open, and nobody can say of what it is. It may have kept
   * something from an AI, so none is asked. */
  override get unsure(): boolean {
    return this.closedOwn.unknown.length > 0 || this.arriving;
  }

  override get arriving(): boolean {
    return this.unplaced.length > 0;
  }

  /** Whether the story has a version of its own of it. */
  isOwn(id: string): boolean {
    return this.holding.has(id);
  }

  /** Whether changes go into the original, because it was made just now. */
  isNew(id: string): boolean {
    // A version that came meanwhile holds, and so it is what changes from then on.
    return this.made.has(id) && !this.holding.has(id);
  }

  isLore(id: string): boolean {
    return this.here?.books.some(({ pieces }) => pieces.some((piece) => piece.id === id)) ?? false;
  }

  /** As it is in the collection or its lorebook. Undefined if it is gone there. */
  original(id: string): Piece | undefined {
    const held = this.records.get(id);
    return held && ["character", "persona", "lore"].includes(held.collection) ? (held.content as Piece) : undefined;
  }

  /** Whether the original has changed since the story got its version of it. */
  changedSince(id: string): boolean {
    const [original, version] = [this.original(id), this.ofOwn.find((one) => one.id === this.holding.get(id))];
    return !!original && !!version && version.original !== printOf(original);
  }

  /** All that there are, also those that do not count here or wait for a yes. */
  get versions(): readonly OwnPiece[] {
    return this.ofOwn;
  }

  /** Whether a version is what the story shows. */
  holds({ id, piece, now }: OwnPiece): boolean {
    return this.holding.get(piece) === id || ("same_as" in now && !this.byId.has(piece));
  }

  /** Whether the story as it is now has come past where the version begins. */
  isOnBranch({ from }: OwnPiece): boolean {
    return from === null || this.branch.some(({ id }) => id === from);
  }

  /** Who does not know yet what a memory adds to lore with this change, by id. With a yes
   * they do. Null if that memory is gone, undefined if nobody can say. */
  learnersOf(change: string): readonly string[] | null | undefined {
    return this.learners.get(change);
  }

  /** Whether what a change says would spoil something for whoever plays: it is about a
   * spoiler, or comes from where nobody whom they play was. */
  isSurprise(change: string): boolean {
    if (!this.story) return true;
    const isCovered = isCoveredIn(this.story);
    return this.ofOwn.some(({ change: of, piece, now, from, because }) => {
      if (of !== change) return false;
      const pieces = [this.piece(piece), "piece" in now ? now.piece : undefined, "same_as" in now ? this.piece(now.same_as) : undefined];
      const messages = [...(from === null ? [] : [from]), ...because.map(({ message }) => message)];
      const isAway = (id: string) => {
        const message = this.tree.get(id);
        return !message || isCovered(message);
      };
      return pieces.some((one) => one?.spoiler) || messages.some(isAway);
    });
  }

  /** What a message says. */
  textOf(message: string): string | undefined {
    return this.tree.get(message)?.text;
  }

  /** What the piece would be here if this change had not been made. */
  without({ piece, change }: OwnPiece): Piece | undefined {
    const here = this.hereWith((one) => one.change !== change);
    return here?.pieces.get(piece) ?? here?.books.flatMap(({ pieces }) => pieces).find(({ id }) => id === piece);
  }

  override waiting(id?: string): boolean {
    return super.waiting(id) || (id !== undefined && this.versionsOf(id).some((one) => super.waiting(one)));
  }

  override refusedFor(id: string): string | undefined {
    const own = this.versionsOf(id).flatMap((one) => super.refusedFor(one) ?? []);
    return own[0] ?? super.refusedFor(id);
  }

  /** Also of one that has just gone. */
  private versionsOf(id: string): string[] {
    const there = this.ofOwn.filter(({ piece }) => piece === id).map((one) => one.id);
    const made = [...this.ids].flatMap(([of, version]) => (of.startsWith(id) ? [version] : []));
    return [...new Set([...there, ...made])];
  }

  protected override with(id: string, part: Partial<Content>): Entries {
    const piece = this.byId.get(id);
    if (id === this.id || this.isNew(id)) return super.with(id, part);
    // One whose version here does not open is not on the page, and its original stays.
    return piece ? this.versionWith({ ...piece, ...(part as Partial<Piece>) }, "picture" in part) : [];
  }

  /** The person's change to a piece in this story. */
  private versionWith(piece: Piece, own_picture = false): Entries {
    const { id } = piece;
    const held = this.records.get(id);
    const original = held?.content as Piece | undefined;
    const versions = this.ofOwn.filter((one) => one.piece === id && isVersion(one));
    const known = this.holding.get(id);
    const isLore = held ? held.collection === "lore" : !this.here!.pieces.has(id);
    const isPersona = this.story!.personas.some((one) => one.id === id && one.kind === "persona");
    const place = placeOf(id, known);
    // Only something that came this moment has none yet.
    if (!this.ids.has(place)) this.ids.set(place, crypto.randomUUID());
    const version = editOwn(this.branch, versions, {
      piece,
      what: isLore ? "lore" : isPersona ? "persona" : "character",
      book: isLore ? (held?.parent ?? null) : null,
      own_picture,
      original: original ?? null,
      id: this.ids.get(place)!,
      change: crypto.randomUUID(),
      now: Date.now(),
    });
    // It is another one here, and that one is on the page in its place.
    if (!version) return [];
    // Those stand only on the original.
    if ("piece" in version.now) Object.assign(version.now.piece, { limits: [], wishes: [], for_story: false });
    const isThere = this.records.has(version.id);
    const others = versions.filter((one) => one.id !== version.id);
    if (!isNeeded(others, version) && isOriginal(version, original)) {
      // Typing may go on in it.
      this.ids.set(placeOf(id), version.id);
      return isThere ? [[version.id, undefined]] : [];
    }
    // Saving sets it again, with what other devices have written.
    if (!isThere && !this.empty.has(version.id)) {
      const now = { piece: inVersion(this.byId.get(id)!) };
      this.began.set(version.id, { ...version, own_picture: false, now });
    }
    if (!isThere) version.turn = Math.max(0, ...others.map(({ turn }) => turn)) + 1;
    return [[version.id, { collection: "own", parent: this.id, content: version }]];
  }

  protected fits(collection: Collection): boolean {
    return collection === "chat";
  }

  protected named(): string[] {
    if (!this.story) return [];
    const { cast, personas, books } = this.story;
    return [...cast.map(({ piece }) => piece), ...personas.map(({ id }) => id), ...books];
  }

  protected async gather(): Promise<void> {
    await this.lookAgain();
    if (!this.story) return;
    const { cast, personas, books } = this.story;
    const versions = await this.data.list<OwnPiece>("own", this.id);
    if (versions.some((one) => one.state === "open" && needsMessages(one.content))) await this.readMessages();
    const isAny = versions.some((one) => one.state === "open" && isAdded(one.content));
    const held = isAny ? await memoriesOf(this.data, this.story) : undefined;
    if (this.isClosed()) return;
    if (held) this.held = held;
    this.closedOwn = versionsIn(versions, []);
    let unreadable = this.takeNew(versions);
    const own = this.ofOwn;
    const others = own.flatMap(({ now }) => ("same_as" in now ? [now.same_as] : []));
    const people = [...cast.map(({ piece }) => piece), ...personas.map(({ id }) => id)];
    unreadable += await this.bring(new Set([...people, ...others]));
    if (this.isClosed()) return;
    // Another lorebook can be theirs here than in the collection.
    const originals = [...people, ...others].flatMap((id) => (this.records.get(id)?.content as Piece | undefined) ?? []);
    const theirs = [...originals, ...own.flatMap(({ now }) => ("piece" in now ? [now.piece] : []))].flatMap(
      ({ voice }) => voice?.books ?? [],
    );
    theirs.push(...own.flatMap(({ book }) => book ?? []));
    for (const book of new Set([...books, ...theirs])) {
      if (!this.records.has(book)) unreadable += await this.bringBook(book);
      if (this.isClosed()) return;
    }
    this.unreadable = unreadable;
    if (this.state === "opening") await this.dropEmpty();
    await this.makeIds();
  }

  /** A page that closed while a picture was on its way leaves a version that says
   * nothing, and the story would no longer follow the original. */
  private async dropEmpty(): Promise<void> {
    // One that does not open could count again without the one that stands on it.
    if (this.closedOwn.unknown.length > 0) return;
    const old = Date.now() - 600_000;
    for (const one of this.ofOwn) {
      if (this.hidden.has(one.piece)) continue;
      const others = this.versionsAt(one.piece).filter(({ id }) => id !== one.id);
      if (one.written > old || isNeeded(others, one) || !isOriginal(one, this.original(one.piece))) continue;
      // If it says something of its own, the original only came to say the same later.
      if ("piece" in one.now && one.original !== printOf(one.now.piece)) continue;
      await this.data.remove(one.id);
      this.forget(one.id);
    }
  }

  /** The original keeps its own picture. */
  override async savePicture(id: string, bytes: Uint8Array): Promise<void> {
    if (id === this.id || this.isNew(id)) return super.savePicture(id, bytes);
    await this.flush();
    const piece = this.piece(id);
    if (!piece) return;
    const [[version] = []] = this.versionWith(piece, true);
    if (!version) return;
    // The server takes a picture only for a record that it has. Until the picture is
    // there, the version says what the story shows anyway, and is no change yet.
    const isNew = !(await this.data.get(version));
    if (isNew) this.empty.add(version);
    try {
      if (isNew) {
        const content = this.began.get(version);
        await this.data.save({ id: version, collection: "own", parent: this.id, content });
      }
      const picture = await this.data.savePicture(version, bytes);
      this.change(`${id}/picture`, this.with(id, { picture }));
      this.empty.delete(version);
    } catch (error) {
      // In turn, so that nobody still reads it when it goes.
      await this.inTurn(async () => {
        if (isNew && !this.isClosed() && !this.records.has(version)) await this.data.remove(version);
        this.empty.delete(version);
      });
      throw error;
    }
  }

  protected override take(item: Item): boolean {
    return this.empty.has(item.id) || super.take(item);
  }

  private versionsAt(id: string): OwnPiece[] {
    return this.ofOwn.filter((one) => one.piece === id && isVersion(one));
  }

  /** The original gets what this story says, and the story follows it again. */
  async alsoOriginal(id: string): Promise<void> {
    await this.flush();
    const [before, shown] = [this.original(id)?.picture ?? null, this.piece(id)?.picture ?? null];
    // A picture belongs to one record, so the original gets one of its own.
    const picture =
      shown === before || !shown ? shown : await this.data.savePicture(id, await this.data.loadPicture(shown));
    // Those of another branch go on there.
    const all = this.versionsAt(id);
    const goes = all.filter((one) => (one.state === "holds" && this.isOnBranch(one)) || isLastWord(one));
    const stays = all.filter((one) => !goes.includes(one));
    await this.keepPictures(goes);
    // An AI's text in a story with text by others would look like the person's own there.
    const isStrange = !this.story || (await isStoryFromOthers(this.data, this.story, this.isShared));
    const held = this.records.get(id);
    const [piece, original] = [this.piece(id), this.original(id)];
    const version = this.ofOwn.find((one) => one.id === this.holding.get(id));
    if (!held || !piece || !original || !version || !("piece" in version.now)) throw new ApiError("closed");
    // In this story, a link can lead to another one than it names.
    const { links, ties } = version.now.piece;
    const { limits, wishes, for_story } = original;
    const content: Piece = {
      ...piece,
      ...(isStrange && piece.drafted_from_private ? { drafted_from_outside: true } : {}),
      picture,
      links,
      ...(ties && { ties }),
      limits,
      wishes,
      for_story,
    };
    const word = this.lastWord(content, version, all);
    const isAbove = stays.some(({ by, state }) => by === "person" && state === "holds");
    // One that does not open could be such a word of theirs too.
    const said = this.unsure || isAbove || (stays.length > 0 && word.gone.length > 0) ? [word] : [];
    const kept = said.map((one): Entries[number] => [one.id, { collection: "own", parent: this.id, content: one }]);
    this.change(`${id}/own`, [[id, { ...held, content }], ...withoutThem(goes), ...kept]);
    await this.flush();
  }

  /** As a template it says what this story says now. */
  override async standAs(template: boolean, id: string): Promise<void> {
    if (template && this.isOwn(id) && this.original(id)) await this.alsoOriginal(id);
    await super.standAs(template, id);
  }

  /**
   * Who may read a piece is what the person said last in the whole story. That went into
   * the original, but an older version of theirs on another branch would now be the last
   * word, and an AI's can have a section that they deleted. So this one stays above
   * them. It rests on a message that never was, which is its own id, so it holds nowhere
   * and has no texts.
   */
  private lastWord(original: Piece, version: OwnPiece, all: readonly OwnPiece[]): OwnPiece {
    const id = crypto.randomUUID();
    const { what, book, change } = version;
    const piece = inVersion(original);
    const now = Date.now();
    // What the original hid until now counts where the person had said nothing here.
    const before = this.original(piece.id) ?? null;
    const edit = { piece, what, book, own_picture: false, original: before, id, change, now };
    const said = editOwn(this.branch, [...all], edit);
    if (!said) throw new ApiError("closed");
    const sections = original.sections.map((section) => ({ ...section, title: "", text: "", traits: undefined }));
    return saveOwn({ ...said, id, from: id, own_picture: false, original: null, now: { piece: { ...piece, summary: "", sections } } });
  }

  /** The story follows the original again, on every branch. */
  async backToOriginal(id: string): Promise<void> {
    await this.flush();
    const goes = this.versionsAt(id).filter(({ state }) => state !== "undone");
    await this.keepPictures(goes);
    const [before, after] = [this.piece(id), this.original(id)];
    const begins = before && after ? this.beginningWith(before, after) : {};
    this.change(`${id}/own`, [...withoutThem(goes), ...(Object.keys(begins).length ? this.with(this.id, begins) : [])]);
    await this.flush();
  }

  private async keepPictures(versions: readonly OwnPiece[]): Promise<void> {
    for (const { id, now, own_picture } of versions) {
      const picture = own_picture && "piece" in now && now.piece.picture;
      if (picture) this.kept.set(id, { picture, bytes: await this.data.loadPicture(picture) });
    }
  }

  /** Puts back the pictures of versions that Undo has brought back. */
  override async flush(): Promise<void> {
    await super.flush();
    for (const [version, { picture, bytes }] of [...this.kept]) {
      const back = this.records.get(version);
      if (this.isClosed() || !back) continue;
      this.kept.delete(version);
      // Typing can begin the same version again, without the picture.
      const { now } = back.content as OwnPiece;
      if (!("piece" in now) || now.piece.picture !== picture) continue;
      try {
        await this.data.sync();
        if (!(await isThere(this.data, picture))) await this.data.savePicture(version, bytes, picture);
      } catch {
        // With the next change it is tried again.
        this.kept.set(version, { picture, bytes });
        this.failed = !this.isClosed();
      }
    }
  }

  /**
   * Takes what the Scribe suggested or did and was undone, or with `holds` off takes it
   * back. Not a step of Undo, because it can be answered the other way at any time. What
   * a memory added to lore is told to everybody in the story with the yes.
   */
  async answer(change: string, holds: boolean): Promise<void> {
    await this.flush();
    await this.inTurn(async () => {
      const adds = holds && this.ofOwn.find((one) => one.change === change && addedBy(one));
      const here = adds ? this.piece(adds.piece) : undefined;
      if (adds && !here) throw new ApiError("closed");
      if (holds && !here && this.ofOwn.some((one) => one.change === change && isAdded(one))) {
        if (!(await acceptLore(this.data, this.id, change))) throw new ApiError("closed");
        return;
      }
      const before = await this.ownBefore();
      const taken = here && takeWhatStays(before, this.messages.map(stepOf), change, here);
      const { save, remove } = taken ?? settleChange(before, change, holds);
      const drafts = save.map((one) => ({ id: one.id, collection: "own" as const, parent: this.id, content: saveOwn(one) }));
      if (drafts.length > 0) await this.data.saveAll(drafts);
      for (const id of remove) await this.data.remove(id);
    });
  }

  /** As the store has it now, because another device may have written some. */
  private async ownBefore() {
    const personas = this.story!.personas.map(({ id }) => id);
    const { own } = versionsIn(await this.data.list<OwnPiece>("own", this.id), []);
    if (own.some(needsMessages) && !this.messagesRead) await this.readMessages();
    return { messages: this.tree.messages().map(treeStepOf), own, personas };
  }

  private async makeIds(): Promise<void> {
    // Both, because the version that holds now may go.
    const all = [...this.byId.keys()].flatMap((id) => [[id, ""], [id, this.holding.get(id) ?? ""]] as const);
    const missing = all.filter(([id, on]) => !this.ids.has(placeOf(id, on)));
    const made = await Promise.all(missing.map(([id, on]) => ownId(this.data, this.id, id, on)));
    // Somebody may have typed meanwhile.
    missing.forEach(([id, on], at) => {
      if (!this.ids.has(placeOf(id, on))) this.ids.set(placeOf(id, on), made[at]!);
    });
  }

  /** Another tab or device may have begun the same version. */
  protected override baseOf(id: string): Content | undefined {
    return super.baseOf(id) ?? this.began.get(id);
  }

  /** Undo of the first change takes the version away, but not what came from elsewhere. */
  protected override heldBefore(id: string): Held | undefined {
    const content = this.began.get(id);
    return content && { collection: "own", parent: this.id, content };
  }

  private async readMessages(): Promise<void> {
    const items = await this.data.list<SavedMessage>("message", this.id);
    if (this.isClosed()) return;
    this.tree = new Tree(items.flatMap(readable));
    this.messagesRead = true;
  }

  protected override async arrives(item: Item): Promise<void> {
    if (item.collection !== "own" || item.state !== "open" || this.messagesRead) return;
    if (needsMessages(item.content as OwnPiece)) await this.readMessages();
  }

  /** What was written or edited in the chat can decide which version holds. */
  protected override heardMessages(ids: readonly string[]): void {
    if (!this.messagesRead) return;
    void this.inTurn(async () => {
      const items = await Promise.all(ids.map((id) => this.data.get<SavedMessage>(id)));
      if (this.isClosed()) return;
      const tree = new Tree(this.tree.messages());
      items.forEach((item, at) => {
        const [message] = item ? readable(item) : [];
        if (message) tree.put(message);
        else tree.remove(ids[at]!);
      });
      this.tree = tree;
    });
  }

  protected override async fit(drafts: [string, Held][], refused: Map<string, string>): Promise<string[]> {
    const mine = drafts.filter(([, { collection }]) => collection === "own");
    if (mine.length === 0 || !this.story) return [];
    const { own, ...before } = await this.ownBefore();
    const gone: string[] = [];
    // Those that Undo brings back keep their order.
    const turn = ([, { content }]: [string, Held]) => (content as OwnPiece).turn;
    for (const [id, held] of mine.toSorted((one, two) => turn(one) - turn(two))) {
      // Nothing about it has changed, such as after Undo right away.
      if (own.some((one) => same(one, held.content))) continue;
      // It has no place in the story that could be looked for.
      if (isLastWord(held.content as OwnPiece)) continue;
      try {
        const { save, remove } = addOwn({ ...before, own }, [held.content as OwnPiece]);
        const at = drafts.findIndex(([one]) => one === id);
        drafts[at] = [id, { ...held, content: save[0]! }];
        own.splice(0, own.length, ...own.filter((one) => one.id !== id && !remove.includes(one.id)), save[0]!);
        gone.push(...remove);
      } catch (error) {
        if (!(error instanceof EngineError)) throw error;
        refused.set(id, error.message);
        drafts.splice(drafts.findIndex(([one]) => one === id), 1);
      }
    }
    return gone;
  }

  /** Changes the story itself. */
  edit(at: string, part: Partial<SavedRoleplay>, typing = false): void {
    this.change(at, this.with(this.id, part), typing);
  }

  /**
   * Lets an AI service read this story. Not a step of Undo, because what was
   * sent stays sent. In a shared story the others are asked instead.
   */
  allow(service: ServiceRef): void {
    const held = this.records.get(this.id);
    if (this.state !== "open" || !held || this.allows(service)) return;
    if (this.isShared) return void this.agreements.ask(this.id, service);
    const { readers } = held.content as SavedRoleplay;
    const entries = this.with(this.id, { readers: [...readers, service] });
    this.rewrite(this.id, held.content, entries[0]![1]!.content);
    this.set(entries);
    this.changed([this.id], false);
  }
  /** Changes a piece in this story, and how the story uses it. */
  override editPiece(
    id: string,
    at: string,
    part: Partial<Piece>,
    typing = false,
    story: Partial<SavedRoleplay> = {},
  ): void {
    const entries = this.with(id, part);
    const before = this.piece(id);
    const all = { ...story, ...(before && this.beginningWith(before, { ...before, ...part })) };
    if (Object.keys(all).length) entries.push(...this.with(this.id, all));
    this.change(at, entries, typing);
  }

  /** What changes in the story when somebody new to it begins in another way. Whoever is
   * in a story that has begun has a page there already, and that stays as it is. */
  private beginningWith(before: Piece, after: Piece): Partial<SavedRoleplay> {
    const { story } = this;
    if (!story || !(this.joined.has(before.id) || story.newest === null)) return {};
    return begunWith(story, withOtherStarts(story, before, after));
  }

  /** Whether somebody has said something in the story, or the Ledger has noted something of
   * them, on any branch. */
  private wasHere(id: string): boolean {
    return this.tree.messages().some(({ from, ledger }) => {
      const speaker = typeof from === "string" ? undefined : "persona" in from ? from.persona : from.character;
      return speaker === id || ledger.changes.some(({ whose }) => whose === id);
    });
  }

  /** Adds someone new, who is on stage. Returns the id. */
  addPerson(name: string, kind: KindRef = { built_in: "person" }): string {
    const piece = { ...newPiece(kind, this.kinds), name, for_story: true, made: Date.now() };
    const cast = [onStage(piece.id), ...this.story!.cast];
    this.made.add(piece.id);
    this.joined.add(piece.id);
    this.unnamed.add(piece.id);
    this.change("people", [
      [piece.id, { collection: "character", parent: null, content: piece }],
      ...this.with(this.id, { cast }),
    ]);
    return piece.id;
  }

  /** Brings in characters or lorebooks that exist already. Says how many came. */
  async bringIn(collection: "character" | "lorebook", ids: readonly string[]): Promise<number> {
    const items = await Promise.all(ids.map((id) => this.data.get(id)));
    if (this.state !== "open" || !this.story) return 0;
    const here = items.flatMap((item) => {
      if (item?.collection !== collection) return [];
      // `gather` brings a lorebook together with its lore.
      if (collection === "lorebook") return item.state === "open" ? [item.id] : [];
      return this.records.has(item.id) || this.take(item) ? [item.id] : [];
    });
    // Whoever was in it before keeps what stands there of them.
    if (collection === "character" && this.story.newest !== null) {
      await this.readStory();
      if (this.state !== "open" || !this.story) return 0;
    }
    const { cast, books } = this.story;
    const add = (have: readonly string[]) => here.filter((id) => !have.includes(id));
    if (collection === "character") {
      const added = add(cast.map(({ piece }) => piece));
      const fresh = added.filter((id) => !this.isPlayed(id) && !this.wasHere(id));
      for (const id of fresh) this.joined.add(id);
      const next = { ...this.story, cast: [...added.map(onStage), ...cast] };
      // As they are in this story, which can have a version of them already.
      const pieces = this.hereWith(() => true, next)?.pieces;
      const begun = withStarts(this.story, fresh.flatMap((id) => pieces?.get(id) ?? []));
      if (added.length) this.edit("people", { cast: next.cast, ...begunWith(this.story, begun) });
    } else {
      const added = add(books);
      if (added.length) this.edit("world", { books: [...books, ...added] });
    }
    await this.inTurn(() => this.gather());
    await this.flush();
    if (!this.isClosed()) await this.count();
    return here.length;
  }

  /** Whether the user plays, or has played, this character here. */
  isPlayed(id: string): boolean {
    return this.story?.personas.some((one) => one.id === id) ?? false;
  }

  /** Takes a character out of this story only. Their messages stay. */
  takeOut(id: string): void {
    const story = this.story;
    if (!story || this.isPlayed(id)) return;
    this.edit("people", {
      cast: story.cast.filter(({ piece }) => piece !== id),
      openings: story.openings.map((one) => ({
        ...one,
        speaker: one.speaker === id ? null : one.speaker,
        stage: one.stage.filter((piece) => piece !== id),
      })),
      adjusted: story.adjusted.filter(({ piece }) => piece !== id),
      ...closeWithout(story, id),
    });
  }

  /** Takes a lorebook out of this story only. */
  takeBookOut(id: string): void {
    if (!this.story) return;
    const held = this.here?.books.find(({ book }) => book.id === id);
    // Messages may have been written from it, and do not say so.
    const isStrange = !held || [held.book, ...held.pieces].some(isFromOthers);
    this.edit("world", {
      books: this.story.books.filter((one) => one !== id),
      ...(isStrange ? { drafted_from_outside: true } : {}),
    });
  }

  /** Adds lore to the story's first lorebook, made if it has none. */
  addLore(at: string, kind: KindRef, name: string): string {
    const piece = { ...newPiece(kind, this.kinds), name };
    const entries: Entries = [];
    this.made.add(piece.id);
    this.unnamed.add(piece.id);
    let book = this.story!.books.find((id) => this.records.has(id));
    if (!book) {
      const content: Book = { ...emptyBook(), name: this.story!.name || "Lore", for_story: true };
      book = content.id;
      entries.push(
        [book, { collection: "lorebook", parent: null, content }],
        ...this.with(this.id, { books: [...this.story!.books, book] }),
      );
    }
    entries.push([piece.id, { collection: "lore", parent: book, content: piece }]);
    this.change(at, entries);
    return piece.id;
  }
}

/**
 * Whether a version has to stay beside these, also when it says what the original
 * says. An AI's would hold again without it. And what the person last said about who
 * may read a section would again be what stands in an older one. One that was taken back
 * can still have a section that the person has deleted.
 */
const isNeeded = (others: readonly OwnPiece[], { gone }: OwnPiece) =>
  others.some(({ by, state }) => by === "person" || state === "holds") || (others.length > 0 && gone.length > 0);

/** What the Ledger of the story and its marks became, or nothing. */
const begunWith = (before: SavedRoleplay, after: SavedRoleplay): Partial<SavedRoleplay> => {
  if (after === before) return {};
  const { ledger, drafted_from_private, drafted_from_outside } = after;
  return { ledger, drafted_from_private, drafted_from_outside };
};

const withoutThem = (versions: readonly OwnPiece[]) => versions.map(({ id }): Entries[number] => [id, undefined]);

const placeOf = (piece: string, holding = "") => `${piece} ${holding}`;

/** Whether what was said decides if it holds. */
const needsMessages = ({ from, because }: OwnPiece) => from !== null || because.length > 0;

const readable = (item: Item<SavedMessage>) =>
  item.state === "open" ? [openMessage(JSON.stringify(item.content))] : [];

const onStage = (piece: string): SavedRoleplay["cast"][number] => ({
  piece,
  place: "stage",
  muted: false,
  group: null,
  voice: { model: null, length: null, settings: {} },
});
