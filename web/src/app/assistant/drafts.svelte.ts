import { EngineError, newPiece, openScene } from "../../engine";
import { SavedError } from "../../engine/saved";
import type { Book } from "../../protocol/Book";
import type { BuiltInKind } from "../../protocol/BuiltInKind";
import type { MapPlace } from "../../protocol/MapPlace";
import type { LibraryLevel } from "../../protocol/LibraryLevel";
import type { Piece } from "../../protocol/Piece";
import type { Reader } from "../../protocol/Reader";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { Section } from "../../protocol/Section";
import type { Shows } from "../../protocol/Shows";
import { standFor } from "../characters/homes";
import { numberedFace } from "../characters/faces";
import { newPersona } from "../characters/personas";
import { isPersonality } from "../characters/traits";
import { whyNot } from "../characters/story/words";
import { besideCast } from "../chat/begin";
import { surpriseName } from "../chat/encounters";
import { inTurnFor } from "../chat/one-by-one";
import { Story } from "../chat/story.svelte";
import type { Data } from "../data";
import { painted as places } from "../home/painted";
import type { OffPageMap } from "../map/off-page.svelte";
import { GROWN, isWrittenYoung } from "./ages";
import {
  type Aging,
  check,
  type Content,
  type Field,
  keep,
  KEEPER_SETS,
  NotApplied,
  opened,
  openingsOf,
  pieceOf,
  standing,
  STARTS_WITH,
  takeBack,
  withPeople,
  wordsIn,
} from "./apply";
import { BESIDE, type BesidePart, besideParts, GONE } from "./beside";
import { isTooYoung, tieIn, tieOf } from "./tied";
import { type Age, ageOn } from "./played";
import { TIE_LIMITS, WHOEVER_PLAYS } from "../characters/ties";
import type { Decided, KeptDraft } from "./kept";
import { eventsOf, isPlannedAs, planned, withoutWait } from "./events";
import type { Voicings } from "./voicing.svelte";
import { inBrackets, isNobody } from "./words";
import { type Apart, type Joins, type ReadBy, withoutPerson, withPerson } from "./joining";
import { doIt, isFixed, isSameKept, undoIt } from "./correct";
import { type Level, openLevelById } from "./ownwords";
import { changeMenu, type CloseThing, openMenuById } from "./closely";
import { saveLevel } from "../levels/levels.svelte";
import type { Thing, ThingKind } from "./things";
import { isSameTitle, meantFor, usualSections } from "./tidy";
import { findTrait, homeOfTraits, isFull, TRAITS_GO_TO, type WantedTrait, wordsForTrait } from "./traits";

/** What can be made new. */
export const NEW_KINDS = [
  "character",
  "persona",
  "place",
  "faction",
  "thing",
  "event",
  "rule",
  "plot",
  "other",
  "scene",
] as const;
export type NewKind = (typeof NEW_KINDS)[number];
export const isNewKind = (value: unknown): value is NewKind =>
  NEW_KINDS.includes(value as NewKind);

export const collectionOf = (kind: NewKind): ThingKind =>
  kind === "character" || kind === "persona" || kind === "scene" ? kind : "lore";

/** What the AI wants to stand in a draft. All of it is text from outside. */
export interface Wanted {
  name?: string;
  line?: string;
  /** What the AI made up that the person should know. */
  madeUp?: string | undefined;
  age?: string;
  /** Only those that the person gave. */
  nicknames?: readonly string[];
  words?: readonly string[];
  examples?: string;
  /** `theirs`: the app put it together with text that the person may have written. */
  sections: readonly { title: string; text: string; reader?: string; theirs?: boolean }[];
  opening?: { title: string; text: string };
  traits?: readonly WantedTrait[];
  /** Outfits, how they begin, and what else stands beside their texts. */
  beside?: readonly BesidePart[];
  /** Whom and what they belong to. */
  ties?: readonly DraftedTie[];
  cast?: readonly { id: string; name: string }[];
}

/** A connection, once it is known whom it leads to. */
export interface DraftedTie {
  to?: string;
  title: string;
  text: string;
  reader?: Reader;
  /** It leads to lore, which goes with them then. */
  isLore?: boolean;
  off?: boolean;
}

/** The most parts of one draft. */
const MOST_FIELDS = 40;
const LONGEST_LINE = 300;
const LONGEST_NAME = 200;

/** A text that is not saved anywhere until the person keeps it, part by part. */
export class Draft {
  fields = $state.raw<readonly Field[]>([]);
  /** The record is there. For something new, once the first part is kept. */
  exists = $state(false);
  /**
   * The conversation held text by somebody else when it was written. Then what a trick
   * would aim at is decided by itself.
   */
  careful = $state(false);
  /** Some of that text may be by somebody else, and not only on a map of the person's own. What
   * is saved is marked by this. Once it is so, it stays. */
  byOthers = false;
  /** The answer that it is a part of is still coming, so it can get more parts. */
  writing = $state(false);
  /** Read already, while the AI writes the rest of the same answer. It can still refuse all of
   * it, so nothing of this can be kept, and nothing else counts with it. */
  coming = $state(false);
  /** The person read what this event says, so it is no surprise. Not stored: after a reload it
   * is covered again. */
  wasSeen = false;
  /** How many events come with it, while they have no drafts of their own. */
  events = 0;
  /** The AI had been told of other things of the person's own. */
  marked = $state(false);
  /** The AI had been told of things that others have published. */
  borrowed = $state(false);
  /** The story that was open when new lore was begun. Its lorebook gets it, or a new one there. */
  home: { id: string; name: string } | undefined;
  /** The lorebook that new lore goes into. Null for a new one. */
  book = $state<string | null>(null);
  picked = false;
  /** What the AI has called it. It is not told what the person made of that. */
  readonly names = new Set<string>();
  /** The story or scene that was open when somebody new was begun. They join it once kept. */
  goes: Joins | undefined;
  /** The person wants them to be there at once. */
  comesIn = false;
  /** What Keeper knew when it wrote this. */
  readonly told = new Set<string>();
  /** Where they are now, by a press here or by themselves. */
  joined = $state.raw<Joins | undefined>();
  /** Why they did not join by themselves. */
  apartFrom = $state.raw<Apart | undefined>();
  /** An AI that reads this once it is kept, and may not read all that it was written from. */
  readBy = $state.raw<ReadBy | undefined>();
  /** The person decided where they are, so nothing changes that by itself. */
  isSettled = false;
  /** The person wants them in their collection for other stories too. */
  isTemplate = $state(false);
  /** For a scene: names of people who are new. Each joins it once both are kept. */
  awaited = $state.raw<readonly string[]>([]);
  /** Names of stories with a version of their own, which a change to the original does not reach. */
  apart = $state.raw<readonly string[]>([]);
  /** For new lore: the scene that uses its lorebook once both are kept. */
  forScene = $state.raw<string | undefined>();
  /** For a place that was only a name on the map of `home` or `forScene`: what the map calls it. */
  place: MapPlace | undefined;
  /** Who is in the saved scene now, also if they came or went on its page. */
  cast = $state.raw<readonly string[]>([]);
  /** For lore: its lorebook if that was made for it, and its own id once the scene has it. For a
   * scene: those who did, so that nobody who was taken out comes back. */
  readonly arrived = new Set<string>();
  /** What Keeper made up, in its words. Stands above the card. */
  madeUp = $state("");
  /** The person said who they are to them. */
  knowsYou = $state(false);
  /** Which of our paintings the person picked: a face by its number, or the place of a scene by
   * its word, until it is the picture. Only a press on the page of a new story sets it. */
  painted = $state<string | undefined>();
  /** For a scene: whom the person wants to play, by id. The same. */
  plays = $state<string | undefined>();
  /** As it was when the draft began, and with it what the person pressed that is no part. */
  start = $state.raw() as Content;
  /** Why the last part was not saved. */
  problem = $state("");
  /** Parts that were decided before the page was opened anew. Their texts are not here. */
  decided: readonly Decided[] = [];
  /** The line among them, as the AI wrote it. */
  private oldLine: string | undefined;

  constructor(
    /** What the AI calls it. It has none while it is `coming`. */
    public ref: string,
    readonly collection: ThingKind,
    readonly kind: NewKind | undefined,
    start: Content,
    /** The change counts only in this story, and the original stays. */
    readonly only: { id: string; name: string } | undefined = undefined,
    /** Holds only the ages of its people. */
    readonly ofAges = false,
  ) {
    this.start = start;
    this.exists = !this.isNew;
    if (collection === "scene") this.cast = (start as Scene).cast.map(({ piece }) => piece);
  }

  /** The parts as they were read while it was `coming`. */
  private read: readonly Field[] = [];
  /** Its answer has ended. It is filled anew at once, and only that counts. */
  isWritten(): void {
    this.coming = false;
    this.read = this.fields;
    this.fields = [];
    this.awaited = [];
    this.madeUp = "";
    this.names.clear();
  }
  /** What the person opened to read stays open, because it keeps its id. */
  asRead(fields: readonly Field[]): readonly Field[] {
    const { read } = this;
    this.read = [];
    return fields.map((one) => {
      const same = read.find(({ what, title, text }) => what === one.what && title === one.title && text === one.text);
      return same ? { ...one, id: same.id } : one;
    });
  }

  /** What stays when the page is closed. */
  toKeep(): KeptDraft {
    const { ref, collection, start, only, ofAges, exists, careful, marked, borrowed, home, book, picked, goes, comesIn, joined, isSettled, isTemplate } = this;
    const hasName = this.fields.some(({ what, state }) => what === "name" && !state);
    const decided = this.fields.flatMap(({ what, title, state }): Decided[] => (state ? [{ what, title, state }] : []));
    return {
      ref, collection, ofAges, exists, careful, marked, borrowed, book, picked, comesIn, isSettled, isTemplate,
      kind: this.kind ?? null,
      id: this.id,
      start: this.isNew ? ({ ...start, name: hasName ? start.name : this.title } as Content) : null,
      only: only ?? null,
      home: home ?? null,
      goes: goes ?? null,
      joined: joined ?? null,
      readBy: this.readBy ?? null,
      apartFrom: this.apartFrom ?? null,
      fields: this.fields.filter(({ state }) => !state),
      decided: [...this.decided, ...decided],
      line: this.lineForAi ?? null,
      names: [...this.names],
      told: [...this.told],
      awaited: this.awaited,
      arrived: [...this.arrived],
      ...(this.madeUp ? { madeUp: this.madeUp } : {}),
      ...(this.forScene ? { forScene: this.forScene } : {}),
      ...(this.place ? { place: this.place } : {}),
      ...(this.painted ? { painted: this.painted } : {}),
      ...(this.plays ? { plays: this.plays } : {}),
      ...(this.byOthers ? {} : { byOthers: false }),
    };
  }

  static from(kept: KeptDraft, start: Content): Draft {
    const draft = new Draft(kept.ref, kept.collection, kept.kind ?? undefined, start, kept.only ?? undefined, kept.ofAges);
    const { fields, exists, careful, marked, borrowed, book, picked, comesIn, isSettled, isTemplate, awaited, decided } = kept;
    Object.assign(draft, { fields, exists, careful, marked, borrowed, book, picked, comesIn, isSettled, isTemplate, awaited, decided });
    draft.home = kept.home ?? undefined;
    draft.goes = kept.goes ?? undefined;
    draft.joined = kept.joined ?? undefined;
    draft.readBy = kept.readBy ?? undefined;
    draft.apartFrom = kept.apartFrom ?? undefined;
    draft.oldLine = kept.line ?? undefined;
    draft.madeUp = kept.madeUp ?? "";
    draft.forScene = kept.forScene;
    draft.place = kept.place;
    const isOurs = kept.collection === "scene" ? places.some(({ id }) => id === kept.painted) : numberedFace(kept.painted);
    draft.painted = isOurs ? kept.painted : undefined;
    draft.plays = kept.plays;
    draft.byOthers = kept.byOthers !== false;
    for (const one of kept.names) draft.names.add(one);
    // If nobody can say what Keeper knew, it may have been anything. Something that is not
    // there keeps it out of every story until the person decides.
    for (const one of (kept.told as readonly string[] | undefined) ?? ["unknown"]) draft.told.add(one);
    for (const one of kept.arrived) draft.arrived.add(one);
    return draft;
  }

  /** Not what the person made of it. */
  get lineForAi(): string | undefined {
    const now = this.fields.find(({ what }) => what === "line");
    return now ? (now.state === "gone" || now.own ? undefined : now.text) : this.oldLine;
  }

  /** The person decides where it goes. */
  pickBook(book: string | null): void {
    // Without one of theirs it goes with its scene again.
    this.picked = book !== null || !this.forScene;
    this.book = book;
  }
  suggestBook(book: string): void {
    if (this.picked) return;
    this.book = book;
    this.forScene = undefined;
  }
  /** New lore is for this scene, and for no story that is open. */
  goesWith(scene: string): void {
    this.forScene = scene;
    this.home = undefined;
    this.apartFrom = undefined;
    this.book = null;
  }
  /** New lore gets a lorebook of its own where a story could not have it by itself, and one
   * outside of the open story if that is the one. What the person picked stays. */
  staysOut({ story, book }: { story?: Apart; book?: Apart }): void {
    if (this.picked || !(story || book)) return;
    if (story || !this.home) {
      this.apartFrom = story ?? book;
      this.home = undefined;
    }
    this.book = null;
  }

  get isNew(): boolean {
    return this.kind !== undefined;
  }

  get id(): string {
    return this.start.id;
  }
  /** What the AI called them last. What the person wrote there instead is told to no AI. */
  get nameForAi(): string {
    return [...this.names].at(-1) ?? this.start.name;
  }
  /** What to call it on the screen. */
  get title(): string {
    return (
      this.fields.find(({ what, state }) => what === "name" && state !== "gone")?.text || this.start.name
    );
  }
}

/** The drafts of one conversation. They are gone with it. */
export class Drafts {
  all = $state.raw<readonly Draft[]>([]);
  /** Events that Keeper wrote before the person started over. They are no surprise for it
   * later either. Only their ids, and only until the page closes. */
  readonly eventsBefore = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();

  /** Whether a draft has a card of its own. The events of a new scene come with that one. */
  hasOwnCard: (draft: Draft) => boolean = () => false;

  constructor(
    private readonly data: Data,
    private readonly voicings?: Voicings,
    /** Why somebody stays out of a story until the person says so. */
    private readonly apart: (draft: Draft, story: string) => Promise<Apart | undefined> = async () => undefined,
    /** The same for new lore, which looks again right before it is saved. */
    private readonly loreStaysOut: (draft: Draft) => Promise<void> = async () => {},
    /** Stories, scenes and people that use a lorebook. */
    private readonly usersOf: (book: string) => Promise<readonly string[]> = async () => [],
    /** The number of a covered event in its lorebook. */
    private readonly surpriseNumber: (id: string) => number | undefined = () => undefined,
    /** How old whoever a connection leads to is. Without an id it is whom the person plays. */
    private readonly agesOf: (draft: Draft, to?: string) => Promise<readonly Age[]> = async () => [],
  ) {}

  /** Once all that was pressed until now is saved. */
  async settled(): Promise<void> {
    await this.queue;
  }

  /** Those of a conversation that goes on. */
  async restore(all: readonly KeptDraft[], made: number): Promise<void> {
    const drafts = await Promise.all(
      all.flatMap(known).map(async (one) => {
        const item = one.start ? undefined : await this.data.get(one.id);
        const level = one.collection === "level" ? await openLevelById(this.data, one.id) : one.collection === "close" ? await openMenuById(this.data, one.id) : undefined;
        const start = one.start ?? level ?? (item?.state === "open" ? opened(one.collection, item.content) : undefined);
        return start ? [Draft.from(one, start)] : [];
      }),
    );
    this.all = drafts.flat();
    this.made = made;
    await this.look(this.all.map(({ id }) => id));
  }

  /** Lets go of all that was not kept. */
  clear(): void {
    for (const { id, kind, isNew, exists } of this.all) if (kind === "event" && isNew && exists) this.eventsBefore.add(id);
    this.all = [];
  }

  /** An event that Keeper wrote, and that waits covered for the person. It may know of it, and
   * neither says nor shows what it is called. */
  isCovered({ id, content }: Pick<Thing, "id" | "content">): boolean {
    return "spoiler" in content && content.spoiler && !this.all.some((one) => one.id === id && one.wasSeen);
  }
  /** What the screen calls it. */
  nameOf(thing: Pick<Thing, "id" | "name" | "content">): string {
    return this.isCovered(thing) ? surpriseName(this.surpriseNumber(thing.id)) : thing.name;
  }

  byRef(ref: string): Draft | undefined {
    return this.all.find((one) => one.ref === ref);
  }

  /** `coming` is the same, as the person reads it already. */
  begin(kind: NewKind, coming?: Draft): Draft {
    const draft = coming?.kind === kind ? coming : this.coming(kind);
    draft.ref = this.nextRef();
    draft.isWritten();
    return this.add(draft);
  }
  /** Stands nowhere yet. */
  coming(kind: NewKind): Draft {
    const draft = new Draft("", collectionOf(kind), kind, startOf(kind));
    draft.coming = true;
    return draft;
  }

  /** The page of a place that is only a name on the map. The story goes on calling it that, also
   * if the person gives it another name. */
  isPageOf(draft: Draft, place: MapPlace, name: string): void {
    const start = draft.start as Piece;
    draft.place = place;
    draft.start = { ...start, usage: { ...start.usage, words: { ...start.usage.words, any: [name] } } };
  }

  /** A change to something that is there. Goes on with the one that it has. */
  beginFor({ id, collection, content }: Thing, only?: Draft["only"], ofAges = false): Draft {
    return (
      this.all.find((one) => one.id === id && one.only?.id === only?.id && one.ofAges === ofAges) ??
      this.add(new Draft(this.nextRef(), collection, undefined, content, only, ofAges))
    );
  }

  /** Something new that the AI already gave this name, so that it goes on with it. Somebody
   * can be “Vera” first and “Vera Holt” later. */
  named(kind: NewKind, name: string, exactly = false): Draft | undefined {
    const all = this.all.filter((one) => one.kind === kind);
    const same = all.findLast(({ names }) => [...names].some((other) => isSame(other, name)));
    if (same || exactly || (kind !== "character" && kind !== "persona")) return same;
    // Two whom a scene names side by side are two.
    const areTwo = (other: string) =>
      this.all.some(({ awaited }) => [name, other].every((one) => awaited.some((it) => isSame(it, one))));
    const like = all.filter(({ names }) => [...names].some((other) => isPartOf(other, name) && !areTwo(other)));
    return like.length === 1 ? like[0] : undefined;
  }

  /** Names of new people for a scene. They are drafted before or after this. */
  expect(scene: Draft, names: readonly string[]): void {
    // Four times “character” is four people.
    const isMany = (name: string) => isNobody(name) && names.filter((one) => isSame(one, name)).length > 1;
    const all = names.map((name, at) => (isMany(name) ? `${name} ${names.slice(0, at + 1).filter((one) => isSame(one, name)).length}` : name));
    const fresh = all.filter((name) => !scene.awaited.some((one) => isSame(one, name)));
    // Heard again, “Person 1” can have a name by now.
    let room = all.length - scene.awaited.length;
    scene.awaited = [...scene.awaited, ...fresh.filter((name) => !scene.awaited.length || !isNobody(name) || room-- > 0)];
  }

  /** Somebody for whom a scene had only something like “Person 2”, or a role, gets a name.
   * `text` is what is written about them, which can say who of several they are. */
  nameAwaited(name: string, isOpen = isNobody, text = ""): void {
    if (this.all.some(({ awaited }) => awaited.some((one) => isSame(one, name)))) return;
    const isFree = (one: string) => isOpen(one) && !this.named("character", one);
    const scene = this.all.findLast(({ awaited }) => awaited.some(isFree));
    if (!scene) return;
    const told = text.toLocaleLowerCase();
    const meant = scene.awaited.findIndex((one) => isFree(one) && told.includes(one.toLocaleLowerCase()));
    const at = meant < 0 ? scene.awaited.findIndex(isFree) : meant;
    scene.awaited = scene.awaited.with(at, name);
  }

  /** Nobody new has that name after all. Returns the scenes that waited for them. */
  takeAwaited(name: string): Draft[] {
    const scenes = this.all.filter(({ awaited }) => awaited.some((one) => isSame(one, name)));
    for (const scene of scenes) scene.awaited = scene.awaited.filter((one) => !isSame(one, name));
    return scenes;
  }

  /** The new people of a scene. One has no draft while the AI has not written it. */
  peopleOf(scene: Draft): { name: string; draft: Draft | undefined }[] {
    return scene.awaited.map((name) => ({ name, draft: this.named("character", name) }));
  }

  /** The scenes that somebody new goes into. */
  scenesOf(draft: Draft): Draft[] {
    return this.all.filter((one) => this.peopleOf(one).some((person) => person.draft === draft));
  }

  /** What happens by itself in a scene, and stands on its card. */
  eventsOn(scene: Draft): Draft[] {
    return scene.collection === "scene" ? eventsOf(this.all, scene.id).filter((one) => one.fields.length > 0 && !this.hasOwnCard(one)) : [];
  }

  /** One that came to nothing. */
  drop(draft: Draft): void {
    this.all = this.all.filter((one) => one !== draft);
  }

  made = 0;
  private nextRef = () => `draft-${++this.made}`;
  private add(draft: Draft): Draft {
    this.all = [...this.all, draft];
    return draft;
  }

  /**
   * Puts what the AI wrote in the draft, on top of what is not decided yet.
   * `now` is the thing as it is, and `original` what it is outside of the story. Returns
   * what did not fit, in words for the AI.
   */
  fill(draft: Draft, now: Content, wanted: Wanted, original: Content = now): string[] {
    const problems: string[] = [];
    const fields = [...draft.fields];
    const add = (one: Omit<Field, "id" | "before" | "state">) => {
      if (!one.text) return;
      const before = standing(now, one as Field);
      if (before === undefined) return void problems.push(`${labelOf(one)} does not fit here.`);
      if (before === one.text) return;
      if (!place(fields, { ...one, before })) problems.push(`${labelOf(one)} is one too many.`);
    };
    const line = (what: Field["what"], text: string | undefined, most: number) => {
      const short = (text ?? "").trim().replace(/\s+/g, " ");
      if ([...short].length > most) problems.push(`The ${what} is too long.`);
      else add({ what, title: "", text: short });
    };

    line("name", wanted.name, LONGEST_NAME);
    if (wanted.name?.trim()) draft.names.add(wanted.name);
    const madeUp = [...(wanted.madeUp ?? "").trim().replace(/\s+/g, " ")];
    if (draft.isNew && madeUp.length && madeUp.length <= LONGEST_LINE) draft.madeUp = madeUp.join("");
    // A story's own line is only for its page, and no AI is told of it.
    if (draft.collection === "chat" && wanted.line) problems.push("A story has no line to change.");
    else line("line", wanted.line, LONGEST_LINE);
    const stands = pieceOf(now)?.age ?? null;
    const isChild = [stands, pieceOf(original)?.age ?? null].some((age) => age !== null && age < GROWN);
    if (Number(wanted.age) >= GROWN && (isChild || (stands === null && draft.exists && isWrittenYoung(now as Piece)))) {
      problems.push("This is a child or a teenager. Only the person can make them grown up, by hand on the page of this character.");
    } else line("age", wanted.age, 60);
    if (wanted.age?.trim() && !/^\d+$/.test(wanted.age.trim())) {
      problems.push("The age has to be a number, in digits. Draft only the age again with this ref.");
    }
    if (wanted.nicknames?.length) {
      // Those that are there stay, also in a draft that is not decided yet.
      const waiting = draft.fields.find(({ what, state }) => what === "nicknames" && !state)?.text;
      const there = wordsIn(waiting ?? pieceOf(now)?.nicknames?.join() ?? "");
      const more = wordsIn(wanted.nicknames.join()).filter((name) => !there.some((one) => isSame(one, name)) && !isSame(name, wanted.name ?? draft.nameForAi));
      if (draft.collection !== "character" && draft.collection !== "persona") problems.push("Only a character or a persona has nicknames.");
      else if (more.length) add({ what: "nicknames", title: "", text: [...there, ...more].join(", ") });
    }
    const words = wordsIn((wanted.words ?? []).join(",")).join(", ");
    // Small models give a scene some and draft it again if told that it has none.
    if (standing(now, { what: "words" } as Field) !== undefined) add({ what: "words", title: "", text: words });
    for (const { title: long, text, reader, theirs } of wanted.sections) {
      const title = long.trim().replace(/\s+/g, " ");
      if (!title || [...title].length > LONGEST_NAME) {
        problems.push("A section needs a short title.");
        continue;
      }
      const { known, readBy } = sectionFor({ collection: draft.collection, kind: draft.kind, fields }, now, title, reader);
      const [there] = known;
      if (known.length > 1) problems.push(`More than one section is called “${title}”.`);
      else if (there?.locked) problems.push(`“${title}” is locked, so it stays as it is.`);
      else {
        const meant = meantFor(reader, there?.reader);
        if (meant && there?.reader === "everyone") {
          problems.push(`“${title}” is for every AI in the story. What only some may know belongs in another section.`);
        }
        add({
          what: "section",
          title: there?.title ?? title,
          text: text.trim(),
          reader: readBy,
          ...(there ? { target: there.id } : {}),
          ...(theirs ? { own: true } : {}),
          ...(meant ? { meant } : {}),
          ...(draft.collection === "character" && isPersonality({ title }) && (!there || there.shows === STARTS_WITH)
            ? { shows: KEEPER_SETS }
            : {}),
          ...(!there && "sections" in now && now.sections.some((one) => isSame(one.title, title))
            ? { twin: true }
            : {}),
        });
      }
    }
    for (const one of wanted.traits ?? []) this.fillTrait(draft, now, fields, one, add, problems);
    if (wanted.beside?.length) {
      const { parts, problems: unfit } = besideParts(wanted.beside, draft, pieceOf(now), pieceOf(original));
      problems.push(...unfit);
      for (const one of parts) add(one);
    }
    for (const one of wanted.ties ?? []) this.fillTie(draft, now, one, add, problems);
    add({ what: "examples", title: "", text: wanted.examples?.trim() ?? "" });
    const there = new Set("cast" in now ? now.cast.map(({ piece }) => piece) : []);
    const joining = (wanted.cast ?? []).filter(({ id }) => !there.has(id));
    if (joining.length && draft.collection !== "scene") problems.push("Only a scene has a cast to change.");
    else if (joining.length) {
      const names = joining.map(({ name }) => name || "Without a name").join(", ");
      add({ what: "cast", title: "", text: names, people: joining.map(({ id }) => id) });
    }
    if (wanted.opening) {
      const title = wanted.opening.title.trim().replace(/\s+/g, " ").slice(0, LONGEST_NAME);
      const known = openingsOf(now).find((one) => title && isSame(one.title, title));
      const target = known ? { target: known.id } : {};
      add({ what: "opening", title: known?.title ?? title, text: wanted.opening.text.trim(), ...target });
    }
    draft.fields = draft.asRead(fields);
    return problems;
  }

  private fillTie({ collection }: Draft, now: Content, { to, title, text, reader, isLore, off }: DraftedTie, add: (one: Omit<Field, "id" | "before" | "state">) => void, problems: string[]): void {
    const piece = pieceOf(now);
    if (!piece || (collection !== "character" && collection !== "persona")) {
      const no = "Only a character or a persona has ties.";
      return problems.includes(no) ? undefined : void problems.push(no);
    }
    const place = { what: "tie" as const, title, ...(to ? { to } : {}) };
    const there = tieOf(piece, place);
    const isLinked = !!to && piece.links.includes(to);
    if (off) {
      if (!there) return void problems.push(`There is no tie to “${title}” to take out.`);
      return add({ ...place, text: GONE, off: true, home: there.id, reader: there.reader, ...(isLore && isLinked ? { links: true } : {}) });
    }
    if (!tieIn(text)) return void problems.push(`The tie to “${title}” is too long: the word holds ${TIE_LIMITS.what} letters, the line ${TIE_LIMITS.line}.`);
    if (there && meantFor(reader, there.reader)) return void problems.push(`More may know of the tie to “${title}” than you meant. Only the person changes that, on the page.`);
    const isTwin = !there && !!piece.ties?.some((one) => (to ? one.to === to : one.to === null && isSame(one.name, title)));
    add({
      ...place,
      text,
      reader: there?.reader ?? reader ?? "everyone",
      ...(there ? { home: there.id } : {}),
      ...(!there && isLore && !isLinked ? { links: true } : {}),
      ...(isTwin ? { twin: true } : {}),
    });
  }

  private fillTrait(
    { collection }: Draft,
    now: Content,
    fields: readonly Field[],
    wanted: WantedTrait,
    add: (one: Omit<Field, "id" | "before" | "state">) => void,
    problems: string[],
  ): void {
    const piece = pieceOf(now);
    const name = wanted.name.trim().replace(/\s+/g, " ").replace(/\.+$/, "");
    if (!name) return;
    if (!piece || (collection !== "character" && collection !== "persona")) return void problems.push("Only a character or a persona has traits.");
    const there = findTrait(piece.sections, name);
    const home = there?.section ?? homeOfTraits(piece.sections);
    if (wanted.off && !there) return void problems.push(`There is no trait “${name}” to take off.`);
    if (home?.locked) return void problems.push(`The traits stand in “${home.title}”, which is locked, so they stay as they are.`);
    const { title, reader } = home ?? TRAITS_GO_TO;
    const twin = !home && piece.sections.some((one) => isSame(one.title, title)) ? { twin: true } : {};
    if (wanted.off) return add({ what: "trait", title: there!.trait.name, text: "Taken off", off: true, home: there!.section.id, reader });
    const drafted = fields.find(({ what, state }) => what === "age" && state !== "gone")?.text ?? "";
    const words = wordsForTrait(wanted, /^\d+$/.test(drafted) ? Number(drafted) : piece.age);
    if ("problem" in words) return void problems.push(words.problem);
    const waiting = fields.filter(
      (one) => one.what === "trait" && !one.state && !isSame(one.title, words.name) && (one.off || !findTrait(piece.sections, one.title)),
    );
    const more = waiting.reduce((sum, { off }) => sum + (off ? -1 : 1), 0);
    if (!there && isFull(home, more)) return void problems.push(`“${words.name}” is one trait too many. One or two show best.`);
    add({ what: "trait", title: there?.trait.name ?? words.name, text: words.text, reader, ...twin });
  }

  /** Changes to what is kept beside the texts: the Ledger of a story, what it remembers,
   * and voices. Returns what did not fit. */
  correct(draft: Draft, parts: readonly Omit<Field, "id" | "state">[]): string[] {
    const isFull = draft.fields.length + parts.length > MOST_FIELDS;
    const fields = draft.fields.filter(({ state }) => !isFull || !state);
    const full = parts.filter((one) => !place(fields, one));
    draft.fields = fields;
    return full.map((one) => `${labelOf(one)} is one too many.`);
  }

  // What the person decides. Only their own press may call these.

  /** Changes the text of a part that is not decided yet. */
  change(draft: Draft, id: string, text: string): void {
    const field = draft.fields.find((one) => one.id === id);
    if (field && isFixed(field)) {
      draft.problem =
        field.what === "cast"
          ? "To change who is in it, throw this away and ask for others."
          : "This one can only be kept or thrown away.";
    } else this.set(draft, id, (one) =>
      one.state || one.text === text ? one : { ...one, text, own: true },
    );
  }

  /** If the AI wrote it again in the meantime, that one is next to decide. */
  throwAway(draft: Draft, id: string): void {
    this.set(draft, id, (one) => {
      if (one.state) return one;
      const { again, own: _, ...rest } = one;
      return again === undefined ? { ...one, state: "gone" } : { ...rest, text: again };
    });
  }

  /** How strongly it shows once it is kept. */
  show(draft: Draft, id: string, shows: Shows | null): void {
    this.set(draft, id, (one) => (one.state || one.shows === undefined ? one : { ...one, shows }));
  }

  /** Puts everybody and all lore of a scene in place, where that failed before. */
  gather(scene: Draft): Promise<void> {
    return this.inQueue(scene, async () => {
      await this.bringTogether();
      await this.bringLore();
    });
  }

  /** They looked at it, and it is right as it is. From now on it is their own word. */
  agree(draft: Draft, id: string): void {
    this.set(draft, id, (one) => (one.state ? one : { ...one, own: true }));
  }

  /** The age of somebody who is not kept yet. */
  setAge(draft: Draft, age: number): void {
    const text = String(age);
    const there = draft.fields.find(({ what }) => what === "age");
    if (there) this.set(draft, there.id, ({ state: _, again: __, ...one }) => ({ ...one, text, own: true }));
    else draft.fields = [...draft.fields, { id: crypto.randomUUID(), what: "age", title: "", before: "", text, own: true }];
  }

  /** A scene that nobody has kept yet and its new people, as they would be saved. Empty once the
   * scene is saved. Nothing of what is covered is in it. */
  unsaved(scene: Draft): { id: string; collection: "scene" | "character"; content: Content }[] {
    if (scene.exists) return [];
    const whole = (draft: Draft): Content =>
      draft.fields.reduce((now, one) => {
        if (one.state || one.voicing || one.what === "moods") return now;
        try {
          return keep(now, one);
        } catch {
          return now;
        }
      }, draft.start);
    const people = this.peopleOf(scene).flatMap(({ draft }) => (draft && !isThrownAway(draft) ? [draft] : []));
    const content = withPeople(whole(scene) as Scene, people.map(({ id }) => id));
    return [
      { id: scene.id, collection: "scene", content },
      ...people.filter(({ exists }) => !exists).map((one) => ({ id: one.id, collection: "character" as const, content: whole(one) })),
    ];
  }

  /** How open a new scene is. It is no part of the draft, because no AI has a say in it. */
  setLevel(scene: Draft, level: LibraryLevel | null): Promise<void> {
    return this.inQueue(scene, async () => {
      if (scene.exists) await this.changePlace(placeOf(scene), (now) => ({ ...now, level }));
      scene.start = { ...(scene.start as Scene), level };
    });
  }

  /** The picture is uploaded, and belongs to somebody who is kept. Gives the one before. */
  async wear(draft: Draft, picture: string | null): Promise<string | null> {
    let old: string | null = null;
    await this.inQueue(draft, async () => {
      const now = (await this.read(draft)) as Piece;
      old = now.picture;
      await this.write(draft, { ...now, picture });
      draft.start = { ...(draft.start as Piece), picture };
      draft.painted = undefined;
    });
    return old;
  }

  /** Somebody whom the person had before stays out of a new scene. */
  leaveOut(scene: Draft, id: string): Promise<void> {
    if (!scene.exists) {
      this.withoutPeople(scene, id);
      return Promise.resolve();
    }
    return this.inQueue(scene, () => this.changePlace(placeOf(scene), (now) => withoutPerson(now, id)));
  }
  /** And is in it again. */
  bringBack(scene: Draft, { id, name }: { id: string; name: string }): Promise<void> {
    if (scene.exists) return this.inQueue(scene, () => this.changePlace(placeOf(scene), (now) => withPeople(now as Scene, [id])));
    const there = scene.fields.find(({ what, state }) => what === "cast" && !state);
    if (there) this.set(scene, there.id, (one) => ({ ...one, text: `${one.text}, ${name}`, people: [...(one.people ?? []), id] }));
    else scene.fields = [...scene.fields, { id: crypto.randomUUID(), what: "cast", title: "", before: "", text: name, people: [id] }];
    return Promise.resolve();
  }

  /** Keeps what stands there and puts the new text after it. Saved only by `keep`. */
  addTo(draft: Draft, id: string): void {
    const field = draft.fields.find((one) => one.id === id);
    if (field) this.change(draft, id, `${field.before.trim()}\n\n${field.text}`);
  }

  async keepAll(draft: Draft): Promise<void> {
    await this.keepNew(draft);
    for (const { id } of draft.fields) await this.keep(draft, id);
  }

  /**
   * Makes something new out of all its texts with one save, which takes far less time than one
   * for each. If that fails nothing is made, and each part can be kept by itself to find out why.
   */
  async keepNew(draft: Draft): Promise<void> {
    if (draft.exists || draft.coming || draft.only) return;
    const parts = draft.fields.filter(({ state, voicing, aging, kept, what }) => !state && !voicing && !aging && !kept && what !== "moods");
    if (parts.length > 1 && parts.some(({ what }) => what === "name")) await this.keepParts(draft, parts);
  }

  /** Whom the connections among these lead to, as they are called now and how old they are. */
  private async whoIsMeant(draft: Draft, parts: readonly Field[]): Promise<Map<string, { field: Field; ages: readonly Omit<Age, "id">[] }>> {
    const all = new Map<string, { field: Field; ages: readonly Omit<Age, "id">[] }>();
    for (const part of parts) {
      if (part.what !== "tie") continue;
      const to = part.to ?? part.waitsFor;
      if (!to) {
        all.set(part.id, { field: part, ages: part.title === WHOEVER_PLAYS ? await this.agesOf(draft) : [] });
        continue;
      }
      const other = this.all.find((one) => one.id === to && !one.only) ?? this.all.find(({ id }) => id === to);
      if (other?.isNew && !other.exists) {
        // They may never be kept, and then it would lead nowhere. So for now the name stands alone.
        const alone = ({ to: _, links: __, waitsFor: ___, ...one }: Field): Field => ({ ...one, ...(isThrownAway(other) ? {} : { waitsFor: other.id }) });
        this.set(draft, part.id, alone);
        all.set(part.id, { field: alone(part), ages: [{ age: ageOn(other) }] });
        continue;
      }
      const item = await this.data.get(to).catch(() => undefined);
      const there = (item?.state === "open" ? item.content : other?.start) as Partial<Piece> | undefined;
      // In a story they can have another name.
      const called = (draft.only && (await this.nameIn(draft.only.id, to))) || there?.name;
      all.set(part.id, { field: { ...part, ...(called ? { called } : {}) }, ages: [{ age: other ? ageOn(other) : null }, { age: there?.age ?? null }, ...(await this.agesOf(draft, to))] });
    }
    return all;
  }

  private async nameIn(id: string, piece: string): Promise<string | undefined> {
    const story = new Story(this.data, id);
    try {
      await story.open();
      if (story.state !== "open" || story.unsure) throw new NotApplied("gone");
      return story.pieceHere(piece)?.name;
    } finally {
      story.close();
    }
  }

  /** The connections that had only their name lead to somebody new. Those that are saved already
   * do so once the person has kept them, or they would lead to nobody. */
  lead(one: Draft): void {
    if (!one.isNew || one.kind === null || !["character", "persona", "place"].includes(one.kind!)) return;
    for (const draft of this.all) {
      if (draft === one) continue;
      for (const { id, what, to, title, state, off, home, waitsFor } of draft.fields) {
        if (what !== "tie" || to || off || title === WHOEVER_PLAYS || (waitsFor ? waitsFor !== one.id : this.named(one.kind!, title) !== one)) continue;
        if (state === "kept" && !one.exists) continue;
        const isLore = one.collection === "lore";
        const leads = () => this.set(draft, id, ({ waitsFor: _, ...field }) => ({ ...field, to: one.id, ...(isLore ? { links: true } : {}) }));
        if (state !== "kept") {
          leads();
          continue;
        }
        const change = (now: Content): Content => {
          const piece = pieceOf(now);
          const tie = piece?.ties?.find((tie) => tie.id === (home ?? id) && tie.to === null);
          // What was kept under a name alone stays with the name, if it is not for them.
          if (!piece || !tie || isTooYoung(tie, [piece, { age: ageOn(one) }])) return now;
          leads();
          const links = isLore && !piece.links.includes(one.id) ? [...piece.links, one.id] : piece.links;
          return { ...piece, links, ties: piece.ties!.map((it) => (it === tie ? { ...it, to: one.id, name: it.name === title ? one.title : it.name } : it)) };
        };
        void this.inQueue(draft, async () => {
          if (draft.only) await this.changeIn(draft.only.id, draft.id, change);
          else if (draft.exists) await this.write(draft, change(await this.read(draft)));
        });
      }
    }
  }

  async keep(draft: Draft, id: string): Promise<void> {
    const field = draft.fields.find((one) => one.id === id);
    if (!field || field.state || draft.coming) return;
    // It is made under the name at the top of the draft.
    const name = draft.fields.find(({ what, state }) => what === "name" && !state);
    if (field.voicing && !draft.exists) {
      // There has to be somebody to give it to.
      if (name) await this.keep(draft, name.id);
      if (!draft.exists) {
        draft.problem ||= "Keep the name first.";
        return;
      }
    }
    const parts = !draft.exists && name && name !== field ? [name, field] : [field];
    await this.keepParts(draft, parts);
  }
  private async keepParts(draft: Draft, parts: readonly Field[]): Promise<void> {
    const isFirst = draft.collection === "scene" && draft.isNew && !draft.exists;
    for (const part of parts) this.set(draft, part.id, (one) => ({ ...one, state: "kept" }));
    let ties: Awaited<ReturnType<Drafts["whoIsMeant"]>> = new Map();
    await this.save(draft, parts, (now) => parts.reduce((content, part) => {
      const tie = ties.get(part.id);
      const says = tie && !part.off ? tieIn(part.text) : undefined;
      const mine = pieceOf(content);
      if (says && mine) {
        const [here, any] = [tie!.ages.filter((one) => !one.isAnyOfTheirs), tie!.ages.filter((one) => one.isAnyOfTheirs)];
        if (isTooYoung(says, [mine, { age: ageOn(draft) }, ...here])) throw new NotApplied("too_young");
        if (isTooYoung(says, any)) throw new NotApplied("too_young_played");
      }
      return keep(content, tie?.field ?? part);
    }, now), undefined, async () => void (ties = await this.whoIsMeant(draft, parts)));
    if (draft.isNew && draft.exists) this.lead(draft);
    // They come with the scene, as its card says. After a stranger's text each needs a look.
    if (isFirst && draft.exists) for (const one of this.eventsOn(draft)) if (!one.careful && !draft.careful) await this.keepAll(one);
  }

  /** Nothing happens by itself in this scene after all. */
  async leaveOutEvents(scene: Draft, events = this.eventsOn(scene)): Promise<void> {
    // The last one first, so that none waits for one that is gone.
    for (const event of events.toReversed()) {
      const kept = event.fields.filter(({ state }) => state === "kept");
      // Its name last, or it could not be without.
      for (const { id } of kept.toSorted((one, two) => Number(one.what === "name") - Number(two.what === "name"))) await this.undo(event, id);
      if (!event.problem) for (const { id } of event.fields) this.throwAway(event, id);
    }
  }
  async bringEvents(scene: Draft, events = this.eventsOn(scene)): Promise<void> {
    for (const event of events) {
      for (const { id, state } of event.fields) if (state === "gone") await this.undo(event, id);
      if (scene.exists && !event.careful) await this.keepAll(event);
    }
  }
  /** What an event that was written for a scene waits for, unless the person changed that. */
  waitsFor(event: Draft): "messages" | "event" | undefined {
    if (event.kind !== "event" || !event.forScene) return undefined;
    const all = eventsOf(this.all, event.forScene);
    const isThere = ({ exists, fields }: Draft) => (event.exists ? exists : fields.some(({ state }) => state !== "gone"));
    return all.slice(0, all.indexOf(event)).some(isThere) ? "event" : "messages";
  }

  /** Decides again about a part. If it was kept, what was there comes back. */
  async undo(draft: Draft, id: string): Promise<void> {
    const field = draft.fields.find((one) => one.id === id);
    if (!field?.state) return;
    if (draft.place && draft.exists && field.what === "name" && field.state === "kept") {
      draft.problem = PLACE_STAYS;
      return;
    }
    this.set(draft, id, (one) => ({ ...one, state: undefined }));
    if (field.state === "gone") return;
    // Nothing is left but its name, which it cannot be without.
    if (field.what === "name" && (await this.leaveScene(draft, field.text))) return;
    await this.save(draft, [{ ...field, state: undefined }], (now) => takeBack(now, field), "kept");
  }

  /** Puts somebody who was kept into a story or scene. */
  putInto(draft: Draft, place: Joins): Promise<void> {
    draft.isSettled = true;
    return this.inQueue(draft, () => this.join(draft, place));
  }

  /** Takes them out again. They stay in the collection. */
  takeOut(draft: Draft): Promise<void> {
    draft.isSettled = true;
    return this.inQueue(draft, async () => {
      const { joined } = draft;
      if (!joined) return;
      draft.goes ??= joined;
      await this.changePlace(joined, (now) => {
        if ("playing" in now && now.playing === draft.id) throw new NotApplied("does_not_fit");
        return withoutPerson(now, draft.id);
      });
      draft.joined = undefined;
      // Or nobody would find them there again.
      await standFor(this.data, [draft.id], false);
    });
  }

  /** They stay where they are, and are there for other stories too. */
  keepInYours(draft: Draft): Promise<void> {
    return this.inQueue(draft, async () => {
      await standFor(this.data, [draft.id], false);
      draft.isTemplate = true;
    });
  }

  private inQueue(draft: Draft, act: () => Promise<void>): Promise<void> {
    draft.problem = "";
    const acting = this.queue.then(async () => {
      try {
        await act();
      } catch (error) {
        draft.problem = wordsFor(error);
      }
    });
    this.queue = acting;
    return acting;
  }

  private async join(draft: Draft, place: Joins): Promise<void> {
    await this.changePlace(place, (now) =>
      "playing" in now ? withPerson(now, draft.id, draft.comesIn) : withPeople(now, [draft.id]),
    );
    await this.madeFor(draft, place);
  }

  private async madeFor(draft: Draft, place: Joins): Promise<void> {
    draft.joined = place;
    draft.apartFrom = undefined;
    if (draft.isNew && !draft.isTemplate) await standFor(this.data, [draft.id], true);
  }

  private changePlace({ id, what }: Joins, change: (now: SavedRoleplay | Scene) => SavedRoleplay | Scene): Promise<void> {
    const collection = what === "story" ? "chat" : "scene";
    return inTurnFor(this.data, id, async () => {
      const item = await this.data.get(id);
      if (item?.state !== "open" || item.collection !== collection) throw new NotApplied("gone");
      const now = opened(collection, item.content) as SavedRoleplay | Scene;
      const content = opened(collection, change(now));
      check(collection, content);
      await this.data.save({ id, collection, content });
    });
  }

  /** Somebody who was made for an open story or scene is in it as soon as they are kept. Those
   * whom a new scene names wait for that one. */
  private async joinByItself(draft: Draft): Promise<void> {
    const { goes } = draft;
    if (!goes || !draft.exists || draft.isSettled || this.scenesOf(draft).length) return;
    draft.isSettled = true;
    try {
      const apart = goes.what === "story" ? await this.apart(draft, goes.id) : undefined;
      if (apart) draft.apartFrom = apart;
      else await this.join(draft, goes);
    } catch (error) {
      draft.problem = wordsFor(error);
    }
  }

  private set(draft: Draft, id: string, change: (field: Field) => Field): void {
    draft.fields = draft.fields.map((one) => (one.id === id ? change(one) : one));
  }

  /** One after another. If it fails, the parts are as they were. */
  private save(
    draft: Draft,
    parts: readonly Field[],
    change: (now: Content) => Content,
    otherwise?: Field["state"],
    /** Looks up what the change needs, in its turn. */
    first?: () => Promise<void>,
  ): Promise<void> {
    draft.problem = "";
    const saving = this.queue.then(async () => {
      let now: Content | undefined;
      try {
        await first?.();
        const next = (before: Content) => {
          now = before;
          const changed = change(before);
          // A switch holds no text.
          const content = parts.every(({ what }) => what === "moods") ? changed : mark(changed, draft);
          check(draft.collection, content);
          return content;
        };
        const [part] = parts;
        if (part?.voicing) {
          if (!this.voicings) throw new NotApplied("gone");
          return await this.voicings.apply(part.voicing, otherwise === "kept");
        }
        if (part?.aging) return await this.giveAge(part.aging, change, otherwise === "kept");
        if (part?.kept) {
          // Its records have no place for the mark, so the story takes it.
          if (isMarkedStrange(draft) && otherwise === undefined) await this.markStory(draft.only?.id ?? draft.id);
          const undo = await (part.state === undefined && otherwise === "kept" ? undoIt : doIt)(this.data, draft.id, part);
          this.set(draft, part.id, (one) => {
            // What comes back that the person wrote themselves is another record.
            const isBack = one.kept?.does === "forget" && undo && "made" in undo;
            return { ...one, undo, ...(isBack ? { kept: { ...one.kept, memory: undo.made } as Field["kept"] } : {}) };
          });
          return;
        }
        if (draft.only) await this.changeIn(draft.only.id, draft.id, next);
        else if (draft.collection === "close") {
          // Where it does not open, it says so and is not written over.
          await this.read(draft);
          await changeMenu(this.data, draft.id, (one) => next(one) as CloseThing);
        } else {
          const change = async () => this.write(draft, next(await this.read(draft)));
          // Or a reply that is saved in between would be lost.
          await (draft.collection === "chat" ? inTurnFor(this.data, draft.id, change) : change());
        }
        await this.bringTogether();
        await this.bringLore();
        await this.joinByItself(draft);
      } catch (error) {
        for (const { id } of parts) this.set(draft, id, (one) => ({ ...one, state: otherwise }));
        draft.problem = wordsFor(error);
        if (!(error instanceof NotApplied) || error.reason !== "changed") return;
        if (error.now && otherwise === undefined) {
          for (const { id } of parts) this.set(draft, id, (one) => ({ ...one, ...error.now }));
        }
        if (!now) return;
        // Show what stands there now, and let the person decide again.
        for (const { id } of parts) {
          this.set(draft, id, (one) =>
            one.state ? one : { ...one, before: standing(now!, one) ?? one.before },
          );
        }
      }
    });
    this.queue = saving;
    return saving;
  }

  /** It is deleted, so nothing may bring it back into a scene. Gives its own draft. */
  forget(id: string): Draft | undefined {
    const own = this.all.find((one) => one.id === id);
    if (own) this.drop(own);
    for (const draft of this.all) this.withoutPeople(draft, id);
    return own;
  }
  private withoutPeople(draft: Draft, id: string): void {
    if (!draft.fields.some(({ people }) => people?.includes(id))) return;
    draft.fields = draft.fields.flatMap((one) => {
      if (!one.people?.includes(id)) return [one];
      const people = one.people.filter((it) => it !== id);
      const names = one.text.split(", ");
      const at = one.people.indexOf(id);
      const text = names.length === one.people.length ? names.filter((_, one) => one !== at).join(", ") : one.text;
      return people.length ? [{ ...one, people, text }] : [];
    });
  }

  /** Looks again who is in the scenes, after something was saved. */
  async look(changed: readonly string[]): Promise<void> {
    for (const scene of this.all.filter(({ id, collection }) => collection === "scene" && changed.includes(id))) {
      const item = await this.data.get(scene.id);
      if (item?.state === "open") scene.cast = (opened("scene", item.content) as Scene).cast.map(({ piece }) => piece);
    }
  }

  /** Puts new people into their scenes, as far as the person has kept both. */
  private async bringTogether(): Promise<void> {
    for (const scene of this.all) {
      if (!scene.exists) continue;
      const joining = this.peopleOf(scene).flatMap(({ draft }) =>
        draft?.exists && !scene.arrived.has(draft.id) ? [draft.id] : [],
      );
      if (!joining.length) continue;
      try {
        const content = withPeople((await this.read(scene)) as Scene, joining);
        check("scene", content);
        await this.write(scene, content);
        for (const id of joining) {
          scene.arrived.add(id);
          const draft = this.all.find((one) => one.id === id);
          if (draft?.isNew) await this.madeFor(draft, { id: scene.id, name: scene.title, what: "scene" });
        }
      } catch (error) {
        scene.problem = wordsFor(error);
      }
    }
  }

  /** What the scene is called that new lore goes with, or nothing if it is gone or not wanted.
   * Its marks go wherever its name goes. */
  private async sceneOf({ forScene }: Draft): Promise<Partial<Book> | undefined> {
    if (!forScene) return undefined;
    const draft = this.all.find(({ id }) => id === forScene);
    if (draft && !draft.exists) return isThrownAway(draft) || !draft.title ? undefined : (mark({ name: draft.title } as Content, draft) as Partial<Book>);
    const item = await this.data.get<Scene>(forScene);
    if (item?.state !== "open" || !item.content.name) return undefined;
    const { name, drafted_from_private = false, drafted_from_outside = false } = item.content;
    return { name, drafted_from_private, drafted_from_outside };
  }

  /** The lorebook that this scene alone uses. One that others share would bring the lore to them. */
  private async ownBook({ forScene }: Draft): Promise<string | undefined> {
    const scene = forScene ? await this.data.get<Scene>(forScene) : undefined;
    const beside = this.all.flatMap((one) => (one.forScene === forScene && (one.exists || one.arrived.has(one.book!)) && !one.picked && one.book ? [one.book] : []));
    for (const book of new Set([...beside, ...(scene?.state === "open" ? scene.content.books : [])])) {
      if ((await this.data.get(book))?.state !== "open") continue;
      if ((await this.usersOf(book)).every((id) => id === forScene)) return book;
    }
    return undefined;
  }

  /** A scene uses the lorebook of what was written for it, as far as the person has kept both. */
  private async bringLore(): Promise<void> {
    for (const draft of this.all) {
      const { id, forScene, book } = draft;
      if (!forScene || !book || !draft.exists || draft.picked || draft.arrived.has(id)) continue;
      if (!(await this.data.get(forScene))) continue;
      try {
        await this.changePlace({ id: forScene, name: "", what: "scene" }, (now) => (now.books.includes(book) ? now : { ...now, books: [...now.books, book] }));
        // One that the person had before stays where it stands.
        if (this.all.some(({ arrived }) => arrived.has(book))) await standFor(this.data, [book], true);
        // Taken off on the scene's page, it does not come back.
        for (const one of this.all) if (one.book === book) one.arrived.add(one.id);
      } catch (error) {
        draft.problem = wordsFor(error);
      }
    }
  }

  /** All of it was taken back, so it goes, and its lorebook too if nothing else is in there. */
  private async leaveScene(draft: Draft, name: string): Promise<boolean> {
    let isGone = false;
    await this.inQueue(draft, async () => {
      const { id, forScene, book } = draft;
      // A place would be gone from the map with its page.
      if (!forScene || !book || draft.place || draft.picked || !draft.exists || draft.fields.some(({ state }) => state === "kept")) return;
      // What the person wrote on its page stays.
      const now = await this.read(draft);
      // A story that began from the scene stays as it is.
      if ((await this.usersOf(book)).some((one) => one !== forScene)) return;
      const start = opened(draft.collection, draft.start);
      const isSame = isPlannedAs(now, start) && isSameContent("plan" in now ? { ...now, plan: (start as Piece).plan, spoiler: (start as Piece).spoiler } : now, start);
      if (now.name !== name || !isSame) return;
      draft.exists = false;
      draft.arrived.delete(id);
      draft.book = null;
      isGone = true;
      await this.data.remove(id);
      await this.waitNoLonger(draft);
      // So does a lorebook that the person made, also when it is empty.
      const shelf = await this.data.get<Book>(book);
      if (!this.all.some(({ arrived }) => arrived.has(book)) || shelf?.state !== "open") return;
      // And one to which they gave a name or a text of their own.
      const { name: given, summary, picture, tags } = shelf.content;
      const { name: usual } = (await this.sceneOf(draft)) ?? newBook();
      if (given !== usual || summary || picture || tags.length) return;
      if ((await this.data.list("lore", book)).length) return;
      if (await this.data.get(forScene)) {
        await this.changePlace({ id: forScene, name: "", what: "scene" }, (now) => ({ ...now, books: now.books.filter((one) => one !== book) }));
      }
      await this.data.remove(book);
    });
    return isGone;
  }

  /** The event after this one would never start. */
  private async waitNoLonger(gone: Draft): Promise<void> {
    if (gone.kind !== "event") return;
    for (const one of eventsOf(this.all, gone.forScene ?? "")) {
      const now = one.exists && one !== gone ? await this.read(one).then((now) => withoutWait(now, gone.id), () => undefined) : undefined;
      if (now) await this.write(one, now);
    }
  }

  /** An age says nothing private, so it leaves no mark on whoever gets it. */
  private async giveAge({ who, only, collection }: Aging, change: (now: Content) => Content, back: boolean): Promise<void> {
    const next = (now: Content) => {
      // Theirs stays, however it came there.
      if (!back && pieceOf(now)?.age !== null) throw new NotApplied("has_age");
      const content = change(now);
      check(collection, content);
      return content;
    };
    if (only) return this.changeIn(only, who, next);
    const item = await this.data.get(who);
    if (item?.state !== "open") throw new NotApplied("gone");
    await this.data.save({ id: who, collection, content: next(opened(collection, item.content)) });
  }

  /** Changes somebody or some lore for one story alone, as the page of the story does. */
  private async changeIn(id: string, piece: string, change: (now: Content) => Content): Promise<void> {
    const story = new Story(this.data, id);
    try {
      await story.open();
      // Under another id it turned out to be somebody else.
      if (story.state !== "open" || story.unsure || story.pieceHere(piece)?.id !== piece) throw new NotApplied("gone");
      await story.changeHere(piece, (now) => change(now) as Piece);
    } finally {
      story.close();
    }
  }

  private async read(draft: Draft): Promise<Content> {
    if (!draft.exists) return draft.start;
    if (draft.collection === "level" || draft.collection === "close") {
      const now = await (draft.collection === "level" ? openLevelById : openMenuById)(this.data, draft.id);
      if (!now) throw new NotApplied("gone");
      return now;
    }
    const item = await this.data.get(draft.id);
    if (item?.state !== "open") throw new NotApplied("gone");
    return opened(draft.collection, item.content);
  }

  private async write(draft: Draft, content: Content): Promise<void> {
    const { id, collection } = draft;
    // That one is changed where it is stored, see `save`.
    if (collection === "close") throw new NotApplied("does_not_fit");
    if (collection === "level") {
      const { level, text } = content as Level;
      return saveLevel(this.data, level, text);
    }
    if (draft.exists) return void (await this.data.save({ id, collection, content }));
    if (collection === "lore") {
      // Deleted meanwhile, and nobody would find the lore in there.
      if (draft.book && !(await this.data.get(draft.book))) draft.book = null;
      await this.loreStaysOut(draft);
      if (draft.forScene && !draft.picked) draft.book = (await this.ownBook(draft)) ?? null;
      // The person can have taken it off the scene since.
      if (draft.book && this.all.some((one) => one.book === draft.book && one.arrived.has(one.id))) draft.arrived.add(id);
    }
    if (draft.kind === "event" && draft.forScene) {
      const all = eventsOf(this.all, draft.forScene);
      const before = all.slice(0, all.indexOf(draft)).findLast(({ exists }) => exists);
      // Covered on the screen, so the story doesn't name it before its time either.
      content = { ...planned(content, before?.id), ...(draft.wasSeen ? {} : { spoiler: true }) } as Content;
    }
    // Opened before the page is there, or the map knows that name no more.
    const map = draft.place && (await this.mapOf(draft));
    try {
      if (collection !== "lore") {
        await this.data.save({ id, collection, parent: null, content });
      } else if (draft.book) {
        await this.data.save({ id, collection, parent: draft.book, content });
      } else {
        const { home } = draft;
        const named = home?.name ? { name: home.name } : await this.sceneOf(draft);
        const book = { ...newBook(), ...named, for_story: !!home };
        // Known before it is saved. If the answer gets lost, a second try finds this one, and
        // doesn't leave it empty beside another.
        draft.book = book.id;
        draft.arrived.add(book.id);
        try {
          await this.data.saveAll([
            { id: book.id, collection: "lorebook", parent: null, content: book },
            { id, collection, parent: book.id, content },
          ]);
        } catch (error) {
          const isThere = await this.data.get(book.id).catch(() => true);
          if (!isThere) {
            draft.book = null;
            draft.arrived.delete(book.id);
          }
          throw error;
        }
      }
      // Without this only its spot is lost.
      if (map) await map.hasPage(draft.place!, id).catch(() => undefined);
    } finally {
      map?.close();
    }
    if (draft.home && draft.book && draft.arrived.has(draft.book)) await this.addBook(draft.home.id, draft.book);
    draft.exists = true;
    await this.letNextWait(draft);
  }

  private async mapOf({ home, forScene }: Draft): Promise<OffPageMap | undefined> {
    const { OffPageMap } = await import("../map/off-page.svelte");
    if (home) return OffPageMap.open(this.data, { story: home.id }).catch(() => undefined);
    return forScene ? OffPageMap.open(this.data, { scene: forScene }).catch(() => undefined) : undefined;
  }

  /** One that was kept before the one that comes earlier. Both would start at once. */
  private async letNextWait(event: Draft): Promise<void> {
    if (event.kind !== "event" || !event.forScene) return;
    const all = eventsOf(this.all, event.forScene);
    const next = all.slice(all.indexOf(event) + 1).find(({ exists }) => exists);
    if (!next) return;
    const now = await this.read(next).catch(() => undefined);
    if (now && isPlannedAs(now, next.start) && !(now as Piece).plan?.starts.some((one) => "after_event" in one)) await this.write(next, planned(now, event.id));
  }

  private markStory(id: string): Promise<void> {
    return inTurnFor(this.data, id, async () => {
      const item = await this.data.get(id);
      if (item?.state !== "open") throw new NotApplied("gone");
      const now = opened("chat", item.content) as SavedRoleplay;
      if (now.drafted_from_outside) return;
      await this.data.save({ id, collection: "chat", content: { ...now, drafted_from_outside: true } });
    });
  }

  /** From here on the story uses this lorebook. */
  private addBook(story: string, book: string): Promise<void> {
    return inTurnFor(this.data, story, async () => {
      const item = await this.data.get(story);
      if (item?.state !== "open") throw new NotApplied("gone");
      const now = opened("chat", item.content) as SavedRoleplay;
      if (now.books.includes(book)) return;
      const content = { ...now, books: [...now.books, book] };
      check("chat", content);
      await this.data.save({ id: story, collection: "chat", content });
    });
  }

  /** The texts of somebody new, so that the AI does not write over them blindly. Only what it
   * wrote itself. `now` is who was kept, as they are now: the person may have changed a part on
   * their page, or set it to be for no AI, and then not even its title is told. */
  written(ref: string, now?: Content): string {
    const draft = this.byRef(ref);
    if (!draft?.isNew || !draft.kind || (draft.exists && !now)) return "";
    const texts = draft.fields.flatMap((one) => {
      if (one.state === "gone" || !WRITTEN.includes(one.what)) return [];
      const there = one.state && now ? standsIn(now, one) : one.text;
      if (there === undefined) return [];
      return `${inBrackets(labelOf(one))}: ${one.own || there !== one.text ? "(the person's own words, which stay)" : one.text}`;
    });
    return texts.length ? `${ref} says now:\n${texts.join("\n")}` : "";
  }

  /** What the person decided, for the AI. Says only what it wrote itself, and what
   * `toldName` gives for something that was there before. */
  state(toldName: (id: string) => string | undefined): string {
    // Whom a connection leads to can be hidden by now.
    const tied = (one: Field | Decided): Pick<Field, "what" | "title"> => {
      const to = "to" in one ? one.to : undefined;
      if (one.what !== "tie" || ("id" in one && !to) || this.all.some(({ id, isNew }) => isNew && id === to)) return one;
      return { what: one.what, title: (to && toldName(to)) ?? "somebody" };
    };
    return this.all
      .map(({ ref, id, kind, names, fields, decided, lineForAi: line }) => {
        const name = inBrackets([...names].at(-1) ?? "");
        const those = (state: Field["state"]) =>
          [...decided, ...fields].filter((one) => one.state === state).map((one) => inBrackets(labelOf(tied(one)))).join(", ");
        const parts = (
          [
            ["kept", those("kept")],
            ["thrown away", those("gone")],
            ["not decided", those(undefined)],
          ] as const
        ).filter(([, names]) => names);
        const about = [`new ${kind}${name ? ` “${name}”` : ""}`, ...(line ? [inBrackets(line)] : [])].join(": ");
        const told = kind ? about : inBrackets(toldName(id) ?? "");
        return `${ref}${told ? ` (${told})` : ""}: ${parts.map(([how, names]) => `${how} ${names}`).join("; ")}`;
      })
      .join(". ");
  }
}

/** What a kept part says now. Undefined if it is gone or no AI may read it. */
function standsIn(now: Content, one: Field): string | undefined {
  if (one.what === "section") {
    const id = one.target ?? one.id;
    return "sections" in now ? now.sections.find((it) => it.id === id && it.reader !== "nobody")?.text : undefined;
  }
  if (one.what === "opening") return openingsOf(now).find(({ id }) => id === (one.target ?? one.id))?.text;
  return standing(now, one) || undefined;
}

/** A newer InnKeeper may have kept something that this one does not know. That is left out, and
 * the rest goes on. */
const known = (one: KeptDraft): KeptDraft[] => {
  const isKnown = ({ what }: Pick<Field, "what">) => Object.hasOwn(LABELS, what);
  if (!COLLECTIONS.includes(one.collection) || (one.kind !== null && !isNewKind(one.kind))) return [];
  const [fields, decided] = [one.fields.filter(isKnown), one.decided.filter(isKnown)];
  // Of a draft with nothing else in it, nothing is left.
  if (!fields.length && !decided.length && (one.fields.length || one.decided.length)) return [];
  return [{ ...one, fields, decided }];
};
const COLLECTIONS: readonly string[] = ["character", "persona", "lore", "lorebook", "scene", "chat", "level", "close"] satisfies ThingKind[];

const WRITTEN: readonly Field["what"][] = ["name", "nicknames", "line", "age", "section", "examples", "opening", "trait", "tie", ...BESIDE];

/** Puts one part where the last one for the same place stands, unless the person has
 * changed that. False if there is no more room. */
function place(fields: Field[], one: Omit<Field, "id" | "state">): boolean {
  const at = fields.findIndex((other) => isSamePlace(other, one));
  // A kept part that is written again has its place in the record by now.
  const id = at >= 0 && fields[at]!.state !== "kept" ? fields[at]!.id : crypto.randomUUID();
  const old = fields[at];
  const isTheirs = old?.own && !old.state && !one.off;
  const field: Field = isTheirs && one.own
    ? { ...one, ...(one.target ? {} : { reader: old.reader }), id }
    : isTheirs
    ? {
        ...one,
        ...(one.target ? {} : { reader: old.reader }),
        id,
        text: old.text,
        own: true,
        ...(one.text === old.text ? {} : { again: one.text }),
      }
    : { ...one, id };
  // They may have chosen it on the card.
  if (field.shows !== undefined && old?.shows !== undefined) field.shows = old.shows;
  if (at >= 0) fields[at] = field;
  else if (fields.length < MOST_FIELDS) fields.push(field);
  else return false;
  return true;
}

const isMarkedStrange = ({ careful, byOthers }: Draft): boolean => careful && byOthers;

/** The publishing, sharing and exporting screens ask about this again, and the assistant is
 * careful with what came from text by others. */
const mark = (content: Content, draft: Draft): Content =>
  ({
    ...content,
    ...(draft.marked || draft.borrowed || draft.careful ? { drafted_from_private: true } : {}),
    ...(isMarkedStrange(draft) ? { drafted_from_outside: true } : {}),
  }) as Content;

function startOf(kind: NewKind): Content {
  if (kind === "persona") return newPersona("", "");
  // Whoever is in it answers as themselves. Without that the narrator writes everybody.
  if (kind === "scene") return openScene({ id: crypto.randomUUID(), name: "", narrator: besideCast(), made: Date.now() });
  const built_in: BuiltInKind = kind === "character" ? "person" : kind;
  const piece: Piece = newPiece({ built_in }, []);
  return kind === "character" ? { ...piece, made: Date.now() } : piece;
}

/** With its page the place would be gone from the map. */
const PLACE_STAYS = "The name stays, and so does the place on the map. You can undo its texts here, or delete its page in the lorebook.";

const newBook = (): Book => ({
  id: crypto.randomUUID(),
  name: "Lore",
  summary: "",
  picture: null,
  tags: [],
  creator: "",
  look_back: null,
  kept: {},
  drafted_from_private: false,
  drafted_from_outside: false,
  for_story: false,
});

/** Who reads a section of this title if nobody says otherwise. A scene starts without its
 * Situation, and its people have to know that. */
const usualReader = (kind: NewKind | undefined, title: string): Reader | undefined =>
  kind && usualSections(kind).find((one) => isSameTitle(one.title, title))?.reader;

/** Which sections of a page a title means, and who reads what is drafted there. */
export function sectionFor({ collection, kind, fields }: Pick<Draft, "collection" | "kind" | "fields">, now: Content, title: string, reader: string | undefined): { known: Section[]; readBy: Reader } {
  // Never a word about a section that no AI may read, not even that it is there.
  const open = "sections" in now ? now.sections.filter(({ reader }) => reader !== "nobody") : [];
  const same = open.filter((one) => isSame(one.title, title));
  // A title that only resembles it does not lead to more readers.
  const known = same.length
    ? same
    : open.filter((one) => isSameTitle(one.title, title) && !meantFor(reader, one.reader));
  const [there] = known;
  // The person took one of this title from every AI, or it was drafted for fewer before.
  const isClosed =
    ("sections" in now && now.sections.some((one) => one.reader === "nobody" && isSameTitle(one.title, title))) ||
    fields.some((one) => one.what === "section" && one.reader !== "everyone" && isSameTitle(one.title, title));
  return { known, readBy: there?.reader ?? readerFor(collection, reader ?? (isClosed ? undefined : usualReader(kind, title))) };
}

/** Never for no AI, and if in doubt the narrowest. */
export function readerFor(collection: ThingKind, wanted: string | undefined): Reader {
  const fits: readonly string[] =
    collection === "character" || collection === "persona" || collection === "lore"
      ? ["everyone", "character", "narrator"]
      : ["everyone", "narrator"];
  if (wanted !== undefined && fits.includes(wanted)) return wanted as Reader;
  return collection === "character" || collection === "persona" ? "character" : "narrator";
}

const plainName = (name: string) => name.trim().toLocaleLowerCase().replace(/^(?:the|an?) (?=\S)/, "");
export const isSame = (one: string, two: string) => plainName(one) === plainName(two);

/** Whether one name is the other with something left out. “Tom's son” is not Tom. */
const placeOf = ({ id, title }: Draft): Joins => ({ id, name: title, what: "scene" });

/** Nobody is asked about it any more. */
export const isThrownAway = ({ fields, decided }: Draft): boolean => {
  const all = [...fields, ...decided];
  return all.length > 0 && all.every(({ state }) => state === "gone");
};

/** But for the name, and the marks that say where it came from. */
const isSameContent = (one: Content, two: Content): boolean => {
  const bare = (content: Content) => JSON.stringify({ ...content, name: "", drafted_from_private: false, drafted_from_outside: false });
  return bare(one) === bare(two);
};

function isPartOf(one: string, two: string): boolean {
  const [short, long] = [one, two].map((name) => new Set(name.toLocaleLowerCase().match(/[\p{L}\p{N}’']+/gu) ?? [])).sort((a, b) => a.size - b.size) as [Set<string>, Set<string>];
  return short.size > 0 && [...short].every((word) => long.has(word));
}

const isSamePlace = (one: Field, two: Omit<Field, "id" | "before">): boolean =>
  one.kept && two.kept
    ? isSameKept(one.kept, two.kept)
    : one.voicing || two.voicing
      ? one.voicing?.who === two.voicing?.who
    : one.what === "close" || two.what === "close"
      ? one.what === two.what && one.target === two.target
    : one.what === two.what &&
      ((one.target !== undefined && one.target === two.target) ||
        (one.what === "tie" && one.to && two.to ? one.to === two.to : (one.what === "section" ? isSameTitle : isSame)(one.title, two.title)));

const LABELS: Record<Field["what"], string> = {
  name: "Name",
  line: "In one line",
  age: "Age",
  words: "Trigger words",
  examples: "Example lines",
  section: "Section",
  opening: "Opening",
  cast: "Cast",
  trait: "Trait",
  moods: "Moods",
  ledger: "Ledger",
  voice: "Voice",
  level: "Text",
  note: "Author’s note",
  close: "When it gets close",
  nicknames: "Nicknames",
  memory: "Remembered",
  outfit: "Outfit",
  starts: "Begins",
  says: "How much they say",
  speaks_up: "Speaks up unasked",
  importance: "How important",
  tags: "Tags",
  tie: "Connection",
};
export const labelOf = ({ what, title }: Pick<Field, "what" | "title">): string =>
  what === "tie" ? `${LABELS.tie}: ${title === WHOEVER_PLAYS ? "whoever is played" : title}` :
  what === "opening" && title ? `Opening: ${title}` : what === "trait" || what === "outfit" || what === "starts" ? `${LABELS[what]}: ${title}` : title || LABELS[what];

const REASONS: Record<string, string> = {
  changed: "This has changed since. Look at what stands there now, then decide again.",
  gone: "It is not there any more, or cannot be opened.",
  no_section: "That section is not there any more.",
  locked: "That is locked.",
  trait_too_long: "A trait holds at most 500 characters.",
  too_many_traits: "There are 12 traits already. Take one off first.",
  off_the_page: "You took that line off the page. Put it back there first.",
  line_is_a_number: "That line counts something, so it needs a number, such as 30 of 50.",
  other_voices: "Something else reads aloud now. Ask again for a voice of that one.",
  no_message: "The story has no message yet that could hold it.",
  too_many_nicknames: "There is room for 8 nicknames of up to 60 letters each.",
  text_too_long: "It holds at most 2,000 letters.",
  too_long: "That is too long for this place. Make it shorter.",
  too_many: "There is no room for another. Take one off first.",
  has_age: "Somebody gave an age in the meantime, and it stays.",
  not_a_number: "The age has to be a number.",
  does_not_fit: "That does not fit here.",
  not_as_outfit: "Put a comma between the pieces. There is room for 12, each with a name of up to 30 letters and only once, and for 30 outfits.",
  outfit_without_name: "Give the outfit a name first.",
  has_outfit: "They have an outfit with that name by now. Give this one another.",
  not_as_starts: "A page has room for 12 lines of up to 120 letters. For clothes put a comma between the pieces: up to 12, each only once, with names of up to 30 letters.",
  not_as_says: "Say “Few words”, “Usual” or “A lot”.",
  not_as_speaks_up: "That goes from 0% to 100%.",
  not_as_importance: "Say “Minor”, “Supporting”, “Standard”, “Important” or “Critical”.",
  not_as_tie: `A connection is a word of up to ${TIE_LIMITS.what} letters, then a colon and a line of up to ${TIE_LIMITS.line}. A page has room for ${TIE_LIMITS.ties}.`,
  too_young: "One of the two is under 18, and this reads like love. Write it another way, or change the age.",
  too_young_played: "Somebody you play is under 18, and this page counts in every story. Write it another way.",
  not_as_tags: "There is room for 100 tags, with a comma between them.",
};
/** Why something was not saved. */
export function wordsFor(error: unknown): string {
  if (error instanceof NotApplied) return REASONS[error.reason]!;
  if (error instanceof EngineError || error instanceof SavedError) {
    return REASONS[error.message] ?? whyNot(error.message);
  }
  return "It could not be saved. Try again.";
}
