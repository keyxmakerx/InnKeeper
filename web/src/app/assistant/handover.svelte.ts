/**
 * The page on which Keeper hands over a new story. It stands in place of the cards for the scene,
 * its people and what happens by itself, and holds the same drafts. The page itself only draws
 * what `story` says.
 *
 * One press on “Begin” keeps all of it and begins, once. Each step can be done again: what is kept
 * stays kept under the id that it had as a draft, so after a fault it goes on where it was and
 * makes nobody a second time.
 */
import { SvelteMap } from "svelte/reactivity";
import { estimateTokens, openPiece, openScene } from "../../engine";
import type { LibraryLevel } from "../../protocol/LibraryLevel";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import { readerNames } from "../../ui/readers";
import type { Accent } from "../../ui/theme";
import type { Models } from "../ai/mine.svelte";
import { faceNumber, faces, numberedFace } from "../characters/faces";
import { fittingFaces } from "../characters/faces/fitting";
import { saysAges } from "../characters/level";
import { NotAPicture, type Pictures, redraw } from "../characters/pictures.svelte";
import { readable } from "../characters/records";
import { askedOther } from "../chat/asked.svelte";
import { beginFrom, saveAge } from "../chat/begin";
import { saveBegun } from "../chat/save-begun";
import { type WhoMayRead, whoReads } from "../chat/whoreads.svelte";
import type { Data } from "../data";
import { evenly, fetchAll } from "../fetch-all";
import { painted as places, placeFor } from "../home/painted";
import { address } from "../shell/address";
import { keep, standing } from "./apply";
import { type Draft, isSame, isThrownAway, labelOf } from "./drafts.svelte";
import { eventsOf, STARTS_AFTER } from "./events";
import { NAME } from "./name";
import { isDoubtful, needsLook, notesOn, stands } from "./notes";
import type { Happening, NewStory, Note, Part, Person, Presses, Stage } from "./start/story";
import { STOPPED, type Talk } from "./talk.svelte";
import { isSameTitle, worthSaying } from "./tidy";
import { isSecret } from "./words";
import { forPerson } from "./you";

interface Options {
  talk: Talk;
  data: Data;
  models: Models;
  pictures: Pictures;
  asks: WhoMayRead;
  /** The story has begun, and the person is still here. */
  onbegun: (story: string) => void;
}

/** A picture that the person picked and that is nowhere else yet. */
interface Own {
  bytes: Uint8Array;
  url: string;
}

const listed = new Intl.ListFormat("en", { type: "conjunction" });
const NOTHING: ReadonlyMap<string, Piece> = new Map();

/** A face for whoever the person plays, who had none. */
interface Given {
  scene: string;
  face: string;
  /** Uploaded already, in a press that went wrong after that. */
  picture?: string;
}

/** She, he or neither, by the words of a text. */
function pronounIn(text: string): string {
  const count = (words: RegExp) => text.match(words)?.length ?? 0;
  const [she, he] = [count(/\bshe\b/gi), count(/\bhe\b/gi)];
  return she > he ? "She." : he > she ? "He." : "";
}

/** What tells which faces fit somebody. */
function looksOf({ summary, sections }: Piece): string {
  const textOf = (title: string) => sections.find((one) => isSameTitle(one.title, title))?.text ?? "";
  // “About” is all that the short form for a persona asks for.
  const seen = [summary, textOf("Appearance"), textOf("About")].filter((text) => text.trim()).join("\n");
  return `${seen}\n${pronounIn(`${seen}\n${textOf("Profile")}`)}`;
}

/** The ones that are easiest to tell apart come first. */
const COLOURS: readonly Accent[] = ["orange", "teal", "pink", "gold", "purple", "green", "red", "blue", "gray"];

export class Handover {
  /** The scene whose page is open. */
  shown = $state.raw<Draft>();
  private busy = $state<"begin" | "keep">();
  private problem = $state("");
  /** The page as it stood at the press. It is shown until all is saved and read again, or parts
   * that are not saved yet would come and go. */
  private still = $state.raw<{ of: Draft; story: NewStory }>();
  /** Scenes of which a story has begun. They need no page any more. */
  private begun = $state.raw<ReadonlySet<string>>(new Set());
  private hasLooked = $state(false);
  private personas = $state.raw<readonly Piece[]>([]);
  /** Whom the person played last. */
  private last = $state.raw<string>();
  /** What is kept, as it is now: people of a scene, and those of its events that are kept. */
  private there = $state.raw<ReadonlyMap<string, Piece>>(NOTHING);
  private readonly own = new SvelteMap<string, Own>();
  /** By the id of a persona. Nothing of it is saved before the press that keeps the rest. */
  private readonly given = new SvelteMap<string, Given>();
  /** All faces are here, or there is no way to get them now. */
  private isReady = $state(false);
  /** Whom one can play was read. */
  private hasRead = $state(false);
  /** Every face, once all of them are here. */
  private files = $state.raw<ReadonlyMap<string, Uint8Array<ArrayBuffer>>>();
  /** Parts that the person agreed to, with the words of the button. */
  private readonly agreed = new SvelteMap<string, { of: string; text: string; press: string }>();
  /** Whom the person had before and left out here. */
  private readonly apart = new SvelteMap<string, { scene: string; name: string }>();
  /** The id that the story of a scene gets, however often it is tried. */
  private readonly ids = new Map<string, string>();
  /** A picture that could not be uploaded was said once. Then it begins without. */
  private readonly excused = new Set<string>();
  private readonly opened = new Set<string>();
  private wasBusy = false;
  private looks = 0;
  private closed = false;

  constructor(private readonly options: Options) {}

  close(): void {
    this.closed = true;
    this.looks++;
    this.shown = undefined;
    this.personas = [];
    this.there = NOTHING;
    for (const { url } of this.own.values()) URL.revokeObjectURL(url);
    this.own.clear();
    this.given.clear();
  }

  // Which drafts have a page

  /** The new people whom a scene names, also those who are only read yet. */
  private newPeople(scene: Draft): { name: string; draft: Draft | undefined }[] {
    const { drafts, coming } = this.options.talk;
    const seen = new Set<Draft>();
    return scene.awaited.flatMap((name) => {
      const draft = drafts.named("character", name) ?? coming.find((one) => one.kind === "character" && [...one.names].some((other) => isSame(other, name)));
      if (draft && seen.has(draft)) return [];
      if (draft) seen.add(draft);
      return [{ name, draft }];
    });
  }
  private events = (scene: Draft): Draft[] => eventsOf(this.options.talk.drafts.all, scene.id);
  /** Written after a stranger's text. The person's own map alone makes nobody a stranger. */
  private isStrange = ({ careful }: Draft): boolean => careful && !this.options.talk.hasOnlyOwn;
  /** Whom Keeper wrote for the person. */
  private readonly idea: Draft | undefined = $derived.by(() => {
    const { drafts, coming } = this.options.talk;
    return [...drafts.all, ...coming].findLast((one) => one.kind === "persona" && !this.isStrange(one) && !isThrownAway(one));
  });

  private hasPage(scene: Draft): boolean {
    const { talk } = this.options;
    if (scene.kind !== "scene" || isThrownAway(scene) || this.begun.has(scene.id) || !(this.hasLooked || talk.busy)) return false;
    const people = this.newPeople(scene);
    const those = people.flatMap(({ draft }) => draft ?? []);
    if (!those.length && !(talk.busy && people.length)) return false;
    // What was written after a stranger's text is looked at part by part.
    if ([scene, ...those, ...this.events(scene)].some(this.isStrange)) return false;
    // In a story it is one more thing beside it, and nothing that begins now.
    if (those.some(({ goes }) => goes?.what === "story")) return false;
    return !(those.every(({ coming }) => coming) && talk.openStory()?.collection === "chat");
  }
  readonly scenes: readonly Draft[] = $derived.by(() => {
    const { drafts, coming } = this.options.talk;
    return [...new Set([...drafts.all, ...coming])].filter((one) => this.hasPage(one));
  });
  /** The scene on whose page this stands instead of on a card. */
  pageOf = (draft: Draft): Draft | undefined =>
    this.scenes.find((scene) => scene === draft || draft.forScene === scene.id && draft.kind === "event" || this.newPeople(scene).some((one) => one.draft === draft)) ??
    (draft === this.idea ? this.scenes.at(-1) : undefined);

  /** Opens the page of a new scene by itself, once, while it is being written. Call it in an
   * effect. `isLooking`: the person has Keeper's window open. */
  follow(isLooking: boolean): void {
    const { busy } = this.options.talk;
    const isLive = busy || this.wasBusy;
    this.wasBusy = busy;
    for (const scene of this.scenes) {
      if (this.opened.has(scene.id)) continue;
      this.opened.add(scene.id);
      if (isLive && isLooking) this.open(scene);
    }
    if (!busy && !this.busy) this.letGo();
    const { shown, scenes } = this;
    if (!shown || this.busy) return;
    const { drafts, coming } = this.options.talk;
    // It is gone, such as after a refusal. While it is written, one that was only read is
    // empty for a moment.
    if (busy ? ![...drafts.all, ...coming].includes(shown) : !scenes.includes(shown)) this.shown = undefined;
  }

  /** Of whoever is no longer in the conversation, such as after “Start over”. */
  private letGo(): void {
    const ids = new Set(this.options.talk.drafts.all.map(({ id }) => id));
    for (const id of [...this.own.keys()]) if (!ids.has(id)) this.dropOwn(id);
    for (const [id, { of }] of [...this.agreed]) if (!ids.has(of)) this.agreed.delete(id);
    for (const map of [this.apart, this.given]) for (const [id, { scene }] of [...map]) if (!ids.has(scene)) map.delete(id);
  }

  open(scene: Draft): void {
    this.problem = "";
    this.shown = scene;
    this.loadFaces();
  }
  hide(): void {
    this.shown = undefined;
  }

  /** All of them, or a log would tell which ones fit somebody in a private story. */
  private loadFaces(): void {
    if (this.files) return void (this.isReady = true);
    fetchAll(faces).then(
      (files) => ([this.files, this.isReady] = [files, true]),
      // Without a connection nobody is offered a face. The next time it asks again.
      () => (this.isReady = true),
    );
  }

  /** Reads what the page needs of the records. Call it after each change of them. */
  async look(): Promise<void> {
    const mine = ++this.looks;
    const { data, talk } = this.options;
    if (![...talk.drafts.all, ...talk.coming].some(({ kind }) => kind === "scene")) return;
    const stories = readable(await data.list("chat"), (one) => one as SavedRoleplay);
    if (mine !== this.looks || this.closed) return;
    const begun = new Set(stories.flatMap(({ scene }) => scene ?? []));
    // The same is not set again, or whoever watches `scenes` would never stop looking.
    if (begun.size !== this.begun.size || [...begun].some((id) => !this.begun.has(id))) this.begun = begun;
    this.hasLooked = true;
    const { scenes, idea } = this;
    // While Keeper writes, one that was only read is gone for a moment. What was read stays.
    if (!scenes.length) return;
    const personas = readable(await data.list("persona"), openPiece).sort((a, b) => a.name.localeCompare(b.name));
    const last = personas.length > 1 ? await this.lastPlayed(stories, personas) : undefined;
    const ids = scenes.flatMap((scene) => [
      ...scene.cast,
      ...scene.fields.flatMap(({ people = [] }) => people),
      ...[...this.newPeople(scene).map(({ draft }) => draft), ...this.events(scene), idea].flatMap((one) => (one?.exists ? one.id : [])),
      ...[...this.apart].flatMap(([id, one]) => (one.scene === scene.id ? id : [])),
    ]);
    const items = await Promise.all([...new Set(ids)].map((id) => data.get(id)));
    const there = new Map(readable(items.flatMap((one) => one ?? []), openPiece).map((one) => [one.id, one]));
    if (mine !== this.looks || this.closed) return;
    [this.personas, this.there, this.last] = [personas, there, last];
    for (const scene of scenes) this.giveColours(scene);
    this.hasRead = true;
    for (const one of [...personas, ...there.values()]) this.options.pictures.want(one.picture);
  }
  /** Everybody new gets a colour that nobody else in the scene has, also not whoever is played.
   * It is theirs from then on, and once they are kept only the person changes it. */
  private giveColours(scene: Draft): void {
    const { idea } = this;
    const plays = this.playedIn(scene);
    const isFree = (draft: Draft) => !draft.exists;
    const news = [...this.newPeople(scene).flatMap(({ draft }) => draft ?? []), ...(idea ? [idea] : [])];
    const cast = [...scene.cast, ...scene.fields.flatMap(({ state, people = [] }) => (state === "gone" ? [] : people))];
    const others = [...cast, ...news.flatMap((one) => (isFree(one) ? [] : one.id)), ...(plays ? [plays] : [])];
    const pieces = [...this.personas.filter(({ id }) => id === plays), ...[...this.there.values()].filter(({ id }) => others.includes(id))];
    const taken = new Set<Accent>(pieces.map(({ accent }) => accent ?? "gray"));
    for (const draft of news.filter(isFree)) {
      const start = draft.start as Piece;
      const accent = start.accent && !taken.has(start.accent) ? start.accent : COLOURS.find((one) => !taken.has(one)) ?? start.accent ?? COLOURS[0]!;
      if (accent !== start.accent) draft.start = { ...start, accent };
      taken.add(accent);
    }
  }
  private async lastPlayed(stories: readonly SavedRoleplay[], personas: readonly Piece[]): Promise<string | undefined> {
    let found: { id: string; at: number } | undefined;
    for (const { newest, playing } of stories) {
      if (!newest || !personas.some(({ id }) => id === playing)) continue;
      const message = await this.options.data.get<SavedMessage>(newest);
      const at = message?.state === "open" ? message.content.written : 0;
      if (playing && at > (found?.at ?? 0)) found = { id: playing, at };
    }
    return found?.id;
  }

  // What the page shows

  /** Whom the person plays: the one they picked, or else whom they played last. */
  private playedIn(scene: Draft): string | undefined {
    const { personas, idea } = this;
    const mine = personas.filter(({ id }) => id !== idea?.id);
    const { plays } = scene;
    if (plays && (plays === idea?.id || personas.some(({ id }) => id === plays))) return plays;
    if (!mine.length) return idea && !idea.coming ? idea.id : undefined;
    return mine.length === 1 ? mine[0]!.id : mine.find(({ id }) => id === this.last)?.id;
  }

  /** Somebody as they are with all that is drafted. */
  private pieceOf(draft: Draft): Piece {
    const start = (draft.exists && this.there.get(draft.id)) || (draft.start as Piece);
    return draft.fields.reduce<Piece>((now, one) => {
      if (one.state || one.voicing || one.off) return now;
      try {
        return keep(now, { ...one, before: standing(now, one) ?? "" }) as Piece;
      } catch {
        // Such as an age that is no number. Keeping it says so.
        return now;
      }
    }, start);
  }
  /** Somebody was taken out, or nothing of them is wanted. */
  private isOut(scene: Draft, draft: Draft): boolean {
    return draft.exists ? scene.arrived.has(draft.id) && draft.joined?.id !== scene.id : isThrownAway(draft);
  }

  /** The address of a picked face, or of the picture that they have. */
  private faceOf(draft: Draft, piece: Piece): string | undefined {
    return this.own.get(draft.id)?.url ?? (this.files && numberedFace(draft.painted)) ?? this.options.pictures.get(piece.picture);
  }

  private partsOf(draft: Draft, called: string): Part[] {
    const isScene = draft.collection === "scene";
    const covers = (title: string, reader: string | undefined) => isSecret(title) || (isScene && reader === "narrator");
    const part = (id: string, name: string, text: string, more: Partial<Part> = {}): Part => {
      const read = forPerson(text, called);
      return { id, name, text: read, ...(read === text ? {} : { source: text }), ...more };
    };
    // Of somebody who is kept it shows what stands there, and what Keeper wants to change since.
    const open = draft.fields.filter(({ state }) => !draft.exists || !state);
    const kept = (draft.exists && this.there.get(draft.id)?.sections) || [];
    const there = kept.flatMap(({ id, title, text, reader }) =>
      text.trim() && !open.some(({ target }) => target === id) ? [part(id, title, text, { reader: readerNames[reader], ...(covers(title, reader) ? { isCovered: true } : {}) })] : [],
    );
    const drafted = open.flatMap((one) => {
      const { id, what, title, text, reader, state } = one;
      if (one.voicing || one.off || what === "cast" || what === "moods") return [];
      return [
        part(id, labelOf(one), state === "gone" ? "" : text, {
          ...(reader ? { reader: readerNames[reader] } : {}),
          ...(["name", "line", "age", "nicknames", "says", "speaks_up", "importance", "tags"].includes(what) ? { isShort: true } : {}),
          ...(["name", "line", "age"].includes(what) ? { isAbove: true } : {}),
          ...(what === "section" && covers(title, reader) ? { isCovered: true } : {}),
        }),
      ];
    });
    return [...there, ...drafted];
  }

  /** The same as on today's cards, and what belongs to one press there. */
  private notesOf(draft: Draft): Note[] {
    const { talk } = this.options;
    const undecided = draft.fields.filter(({ state }) => !state);
    const all: Note[] = [];
    const news = undecided.filter(({ voicing }) => !voicing);
    if (draft.exists && news.length) all.push({ id: "new", text: `${NAME} wants to change ${listed.format(news.map((one) => `“${labelOf(one)}”`))}. It is kept with the next press.` });
    if (draft.madeUp && draft.collection !== "scene") all.push({ id: "madeUp", text: `${NAME} made up: ${draft.madeUp}` });
    for (const { id, text } of notesOn(draft, { asked: talk.asked, hasNamesake: talk.hasNamesake(draft), hasOnlyOwn: talk.hasOnlyOwn })) {
      if (id === "again") {
        for (const one of undecided) if (one.again !== undefined) all.push({ id: `again ${one.id}`, text: `${NAME} wrote “${labelOf(one)}” again. Your own words stay.`, act: `Take ${NAME}’s words` });
      } else if (id === "left") {
        const loose = worthSaying(draft, talk.asked).some(({ locked }) => !locked);
        all.push({ id, text, ...(loose && !talk.busy ? { act: "Change it there too" } : {}) });
      } else if (id === "doubtful") {
        const ages = undecided.filter((one) => needsLook(draft, one));
        for (const one of ages) all.push({ id: `look ${one.id}`, text, press: `${one.text} is right` });
        if (!ages.length) all.push({ id, text });
      } else if (id === "namesake" && draft.collection === "scene") {
        // It stands below how the story begins, and "one" would sound as if it meant that.
        all.push({ id, text: text.replace("have one with", "have a scene with") });
      } else all.push({ id, text, ...(id === "secret" || id === "secretly" || id.startsWith("wider ") ? { hasDot: true } : {}) });
    }
    for (const [id, { of, text, press }] of this.agreed) if (of === draft.id) all.push({ id: `look ${id}`, text, press, isDone: true });
    for (const one of undecided) {
      if (one.voicing) all.push({ id: `voice ${one.id}`, text: `${NAME} picked a voice for reading aloud, and cannot hear it. Listen to it on their page.` });
      if (one.what === "note") all.push({ id: "note", text: `Every AI that writes in the story reads “${labelOf(one)}”. It costs about ${estimateTokens(one.text)} tokens with each reply.` });
    }
    return all;
  }

  private personOf(draft: Draft, called: string, world: string, taken: readonly string[]): Person {
    const piece = this.pieceOf(draft);
    const face = this.faceOf(draft, piece);
    return {
      id: draft.id,
      stage: "done",
      name: forPerson(piece.name || draft.title, called),
      age: piece.age,
      accent: this.options.talk.accentOf(draft.start) ?? "purple",
      line: forPerson(piece.summary, called),
      ...(face ? { face } : {}),
      offered: this.files ? this.facesFor(draft.id, piece, world, taken) : [],
      parts: this.partsOf(draft, called),
      notes: this.notesOf(draft),
      ...(draft.exists ? { page: address.change(draft.id) } : {}),
      ...(this.own.has(draft.id) ? { isOwnPicture: true } : {}),
    };
  }

  /** Rather some that nobody else is offered. Never one that somebody else wears. */
  private facesFor(id: string, piece: Piece, world: string, taken: readonly string[]): string[] {
    const { drafts } = this.options.talk;
    const somebody = { age: piece.age, looks: looksOf(piece), world, id };
    const worn = [
      ...drafts.all.flatMap((one) => (one.id !== id && one.collection !== "scene" && !isThrownAway(one) && numberedFace(one.painted)) || []),
      ...[...this.given].flatMap(([other, { face }]) => (other === id ? [] : face)),
    ];
    const own = fittingFaces(somebody, 3, [...taken, ...worn]);
    return own.length < 3 ? [...own, ...fittingFaces(somebody, 3, [...own, ...worn])].slice(0, 3) : own;
  }

  readonly story: NewStory | undefined = $derived.by(() => {
    const { shown: scene, still } = this;
    if (still && still.of === scene) return still.story;
    // Faces and whom one plays are there from its first moment, or it would begin with a
    // question that answers itself.
    return scene && this.isReady && this.hasRead ? this.storyOf(scene) : undefined;
  });

  /** The place that was picked, or else one that the name and the line clearly speak of. That
   * one is found again each time, and stored nowhere before the scene has it as its picture. */
  private placeOf(scene: Draft): (typeof places)[number] | undefined {
    if (scene.painted) return places.find(({ id }) => id === scene.painted);
    const { picture, summary } = scene.start as Scene;
    return picture || this.own.has(scene.id) ? undefined : placeFor(scene.title, this.lineOf(scene, summary));
  }
  private lineOf = (scene: Draft, without: string): string => scene.fields.find(({ what, state }) => what === "line" && state !== "gone")?.text ?? without;

  /** The face picked for whoever the person plays. Theirs is never replaced from here. */
  private givenIn(scene: Draft): (Given & { id: string }) | undefined {
    const mine = this.personas.find(({ id }) => id === this.playedIn(scene) && id !== this.idea?.id);
    const given = mine && !mine.picture ? this.given.get(mine.id) : undefined;
    return mine && given?.scene === scene.id ? { id: mine.id, ...given } : undefined;
  }

  private storyOf(scene: Draft): NewStory {
    const { talk, pictures } = this.options;
    const { idea, personas } = this;
    const content = scene.start as Scene;
    const isWriting = talk.busy;
    const plays = this.playedIn(scene);
    const mine = personas.find(({ id }) => (plays && plays !== idea?.id ? id === plays : id === this.last && id !== idea?.id)) ?? personas.find(({ id }) => id !== idea?.id);
    const called = (plays && plays === idea?.id ? idea.title : personas.find(({ id }) => id === plays)?.name) || "";

    const texts = scene.fields.flatMap(({ state, text, what }) => (state !== "gone" && what !== "cast" ? [text] : []));
    const world = [scene.title, ...texts].join("\n");
    // Whoever is played comes first, or their faces would change under the finger with everybody
    // who is written.
    const isBare = !!mine && !mine.picture && mine.id === plays;
    const offered = isBare && this.files ? this.facesFor(mine.id, mine, world, []) : [];
    const taken: string[] = [...offered];
    const people: Person[] = [];
    const out: { id: string; name: string }[] = [];
    const pieces: Piece[] = [];
    let now = "";
    for (const { name, draft } of this.newPeople(scene)) {
      if (!draft) {
        if (!isWriting) continue;
        people.push({ id: `awaited ${name}`, stage: now ? "later" : "now", name, age: null, accent: "purple", line: "", offered: [], parts: [], notes: [] });
        now ||= name;
      } else if (this.isOut(scene, draft)) {
        // After a reload nothing is left of what was thrown away, as with a card.
        if (draft.fields.length) out.push({ id: draft.id, name: draft.title || draft.nameForAi });
      } else {
        const one = this.personOf(draft, called, world, taken);
        taken.push(...one.offered);
        people.push(one);
        pieces.push(this.pieceOf(draft));
      }
    }
    const news = new Set(this.newPeople(scene).flatMap(({ draft }) => draft?.id ?? []));
    const own = [...new Set([...scene.cast, ...scene.fields.flatMap(({ state, people: those = [] }) => (state === "gone" ? [] : those))])].filter((id) => !news.has(id));
    for (const id of own) {
      const piece = this.there.get(id);
      if (!piece) continue;
      const face = pictures.get(piece.picture);
      people.push({ id, stage: "done", name: piece.name, age: piece.age, accent: piece.accent ?? "gray", line: piece.summary, ...(face ? { face } : {}), offered: [], parts: [], notes: [], isYours: true });
      pieces.push(piece);
    }
    for (const [id, one] of this.apart) if (one.scene === scene.id) out.push({ id, name: one.name });

    const events = this.events(scene);
    const wanted = events.filter((one) => !isThrownAway(one));
    const list = wanted.map((one): Happening => {
      const { id, text } = this.eventText(one);
      const read = forPerson(text, called);
      return { id, when: talk.drafts.waitsFor(one) === "event" ? "Some time after that" : `After about ${STARTS_AFTER} messages`, text: read, ...(read === text ? {} : { source: text }) };
    });
    const eventStage: Stage = events.length || !isWriting ? "done" : now ? "later" : "now";

    const opening = scene.fields.find(({ what, state }) => what === "opening" && state !== "gone");
    const played = plays && plays === idea?.id ? this.pieceOf(idea) : personas.find(({ id }) => id === plays);
    if (played) pieces.push(played);
    const stopped = isWriting || talk.problem === STOPPED ? "" : talk.problem;
    const problem = this.problem || stopped;
    const mineFace = mine && (isBare ? this.files && this.givenIn(scene)?.face : pictures.get(mine.picture));
    const cover = this.own.get(scene.id)?.url ?? this.placeOf(scene)?.src ?? pictures.get(content.picture);
    const madeUp = scene.madeUp || (scene.exists ? undefined : "");
    return {
      scene: {
        stage: "done",
        name: forPerson(scene.title, called),
        place: forPerson(this.lineOf(scene, content.summary), called),
        ...(cover ? { picture: cover } : {}),
        ...(scene.exists ? { page: address.change(scene.id) } : {}),
        parts: this.partsOf(scene, called),
        notes: this.sceneNotes(scene, wanted),
      },
      opening: { stage: opening || !scene.coming ? "done" : "later", text: opening ? forPerson(opening.text, called) : "", ...(madeUp === undefined ? {} : { madeUp }) },
      people,
      out,
      you: {
        ...(plays ? { as: plays === idea?.id ? "idea" as const : "mine" as const } : {}),
        ...(mine ? { mine: { id: mine.id, name: mine.name, age: mine.age, accent: mine.accent ?? "gray", ...(mineFace ? { face: mineFace } : {}), ...(isBare ? { offered } : {}) } } : {}),
        ...(idea ? { idea: this.personOf(idea, called, world, taken) } : {}),
        personas,
      },
      events: { stage: eventStage, list, isOut: events.length > 0 && !wanted.length },
      level: content.level,
      pieces,
      ...(isWriting ? { writing: { now: now || "what comes", isStopping: false } } : {}),
      ...(this.busy ? { busy: this.busy } : {}),
      ...(problem ? { problem } : {}),
      isKept: this.isKept(scene),
    };
  }

  /** What stands beside the scene: of itself, of its events, and what has a card of its own. */
  private sceneNotes(scene: Draft, events: readonly Draft[]): Note[] {
    const all = this.notesOf(scene);
    for (const event of events) {
      for (const one of this.notesOf(event)) {
        // It would tell what comes.
        if (one.id !== "madeUp" && !all.some(({ text }) => text === one.text)) all.push({ ...one, id: `${event.id} ${one.id}` });
      }
    }
    const map = this.options.talk.mapFor(scene);
    if (map) all.push({ id: "map", text: map.isTicked ? "Its map comes along." : "Nothing on its map is ticked yet, so the story would begin without it.", ...(this.busy ? {} : { act: "Look at it" }) });
    const lore = this.options.talk.drafts.all.filter((one) => one.forScene === scene.id && one.kind !== "event" && !one.exists && !isThrownAway(one));
    if (lore.length) {
      all.push({ id: "lore", text: `${listed.format(lore.map(({ title }) => `“${title}”`))} ${lore.length > 1 ? "have cards of their own" : "has a card of its own"} in ${NAME}’s window. Keep ${lore.length > 1 ? "them" : "it"} there if you want ${lore.length > 1 ? "them" : "it"} in the story.` });
    }
    return all;
  }

  private eventText(event: Draft): { id: string; text: string } {
    const field = event.fields.find(({ what }) => what === "section");
    const kept = this.there.get(event.id)?.sections[0];
    return { id: field?.id ?? kept?.id ?? event.id, text: (event.exists ? kept?.text : undefined) ?? field?.text ?? "" };
  }

  // Keeping and beginning

  /** All that belongs to it and is wanted, the scene first. */
  private wantedOf(scene: Draft): Draft[] {
    const { idea } = this;
    const people = this.newPeople(scene).flatMap(({ draft }) => (draft && !this.isOut(scene, draft) ? draft : []));
    return [
      scene,
      ...people,
      ...this.events(scene).filter((one) => !isThrownAway(one)),
      ...(idea && this.playedIn(scene) === idea.id ? [idea] : []),
    ];
  }
  /** A voice that cannot be had now is no reason not to begin. */
  private isOpen = ({ exists, fields }: Draft): boolean => !exists || fields.some(({ state, voicing }) => !state && !voicing);
  private hasPick = ({ id, painted }: Draft): boolean => painted !== undefined || this.own.has(id);
  private isKept(scene: Draft): boolean {
    return !this.givenIn(scene) && this.wantedOf(scene).every((one) => !this.isOpen(one) && !this.hasPick(one));
  }

  /** Whom something has to be pressed for first. */
  private awaitsPress = (scene: Draft): Draft | undefined =>
    this.wantedOf(scene).find((draft) => draft.fields.some((one) => !one.state && needsLook(draft, one)));

  async keep(): Promise<void> {
    await this.once("keep", (scene) => this.keepAll(scene).then(() => undefined));
  }
  async begin(): Promise<void> {
    await this.once("begin", async (scene) => {
      const persona = this.playedIn(scene);
      if (!persona) return "Say who you are first.";
      if (!(await this.keepAll(scene))) return undefined;
      return this.beginStory(scene, persona);
    });
  }
  /** One press at a time. `act` gives what went wrong, in words. */
  private async once(what: "begin" | "keep", act: (scene: Draft) => Promise<string | undefined>): Promise<void> {
    const { shown: scene } = this;
    if (!scene || this.busy || this.options.talk.busy || this.closed) return;
    const first = this.awaitsPress(scene);
    if (first) return void (this.problem = `Look at ${first.title} first.`);
    this.problem = "";
    const { story } = this;
    this.still = story && { of: scene, story: { ...story, busy: what } };
    this.busy = what;
    try {
      const problem = await act(scene);
      if (problem) this.problem = problem;
    } catch {
      this.problem = `It could not be saved. What was kept stays. Press “${what === "begin" ? "Begin" : "Only keep it"}” again to go on from there.`;
    } finally {
      // Again if another look began meanwhile, because only the newest one counts.
      for (let round = 0, mine = -1; round < 5 && mine !== this.looks && !this.closed; round++) {
        mine = this.looks + 1;
        await this.look().catch(() => undefined);
      }
      this.busy = undefined;
      this.still = undefined;
    }
  }

  /** False if something is missing, and then `problem` says what. */
  private async keepAll(scene: Draft): Promise<boolean> {
    const { drafts } = this.options.talk;
    const fail = (name: string, why: string) => {
      this.problem = `“${name}” could not be kept. ${why} What was kept stays, and the next press goes on from there.`;
      return false;
    };
    await drafts.settled();
    // Everybody who stands on the page now. Whatever happens on the way, they are in it at the end.
    const people = this.storyOf(scene).people.map(({ id, name }) => ({ id, name }));
    for (const draft of this.wantedOf(scene)) {
      let why = "";
      await drafts.keepNew(draft);
      for (const { id } of draft.fields) {
        await drafts.keep(draft, id);
        why ||= draft.problem;
      }
      if (this.isOpen(draft)) return fail(draft.title, why || "Try again.");
      // So that a reload from here on finds them kept.
      await this.options.talk.keep();
    }
    if (this.wantedOf(scene).some(({ id, kind }) => kind === "character" && !scene.arrived.has(id))) await drafts.gather(scene);
    // Only what is saved counts.
    for (const one of await this.missingIn(scene, people)) if (await this.options.data.get(one.id)) await drafts.bringBack(scene, one);
    const missing = await this.missingIn(scene, people);
    if (missing.length) {
      this.problem = `${listed.format(missing.map(({ name }) => `“${name}”`))} could not be put into the scene. ${scene.problem || "Try again."} What was kept stays, and the next press goes on from there.`;
      return false;
    }
    if (!(await this.dressAll(scene))) return false;
    // Before a story begins, which takes a copy of it along.
    const card = this.options.talk.mapFor(scene);
    // With nothing ticked it waits on its card, and is not lost.
    if (!card?.isTicked) return true;
    await card.keep();
    if (card.map.isKept) return true;
    this.problem = `${card.map.problem || "The map could not be saved."} What was kept stays, and the next press goes on from there.`;
    return false;
  }

  private async missingIn<T extends { id: string }>(scene: Draft, people: readonly T[]): Promise<T[]> {
    const item = await this.options.data.get(scene.id);
    const cast = item?.state === "open" ? openScene(item.content).cast.map(({ piece }) => piece) : [];
    return people.filter(({ id }) => !cast.includes(id));
  }

  /** Gives them the pictures that were picked. */
  private async dressAll(scene: Draft): Promise<boolean> {
    const without: string[] = [];
    for (const draft of this.wantedOf(scene)) {
      const isFound = !this.hasPick(draft);
      if (isFound && !(draft === scene && this.placeOf(scene))) continue;
      const isDone = await this.dress(draft).then(() => true, () => false);
      // One that nobody picked is no reason not to begin.
      if (!isDone && !isFound && !this.excused.has(draft.id)) {
        without.push(draft.title);
        this.excused.add(draft.id);
      }
    }
    const given = this.givenIn(scene);
    if (given && !(await this.give(given.id).then(() => true, () => false)) && !this.excused.has(given.id)) {
      without.push(this.personas.find(({ id }) => id === given.id)!.name);
      this.excused.add(given.id);
    }
    if (!without.length) return true;
    this.problem = `The picture of ${listed.format(without)} could not be saved, because that needs a connection. Everything else is kept. The next press tries it once more, and goes on without it if it has to.`;
    return false;
  }
  private async dress(draft: Draft): Promise<void> {
    const { data, talk, pictures } = this.options;
    const { painted } = draft;
    const own = this.own.get(draft.id);
    const bytes = own?.bytes ?? (await this.bytesOf(draft.collection === "scene" ? this.placeOf(draft)?.src : numberedFace(painted), draft));
    if (!bytes) return void (draft.painted = undefined);
    const picture = await data.savePicture(draft.id, bytes);
    const old = await talk.drafts.wear(draft, picture);
    if (draft.problem) throw new Error("Not saved");
    pictures.want(picture);
    // It is shown from here until the saved one is there.
    if (own && this.own.get(draft.id) === own) this.own.delete(draft.id);
    // It was picked here and nothing else has it.
    if (old) await data.removePicture(old).catch(() => undefined);
  }
  /** Whoever the person plays is no draft: only the picture is added, to what is saved of them at
   * that moment. */
  private async give(id: string): Promise<void> {
    const { data, pictures } = this.options;
    const now = async () => {
      const item = await data.get(id);
      const [piece] = item?.collection === "persona" ? readable([item], openPiece) : [];
      return piece;
    };
    const given = this.given.get(id);
    const before = await now();
    if (!given || !before || before.picture) return void this.given.delete(id);
    const bytes = await this.bytesOf(given.face, { collection: "persona" });
    if (!bytes) return void this.given.delete(id);
    const picture = given.picture ?? (await data.savePicture(id, bytes));
    this.given.set(id, { ...given, picture });
    // The upload takes a while.
    const piece = await now();
    if (piece && !piece.picture) {
      await data.save({ id, collection: "persona", content: { ...piece, picture } });
      pictures.want(picture);
    } else if (piece?.picture !== picture) await data.removePicture(picture).catch(() => undefined);
    this.given.delete(id);
  }
  private async bytesOf(src: string | undefined, { collection }: Pick<Draft, "collection">): Promise<Uint8Array | undefined> {
    if (!src) return undefined;
    if (collection === "scene") return evenly(await fetchAll(places.map((one) => one.src)), src);
    this.files ??= await fetchAll(faces);
    return evenly(this.files, src);
  }

  /** The story, as the page where a scene begins makes it. */
  private async beginStory(draft: Draft, plays: string): Promise<string | undefined> {
    const { data, models, asks } = this.options;
    const isHere = () => this.shown === draft && !this.closed;
    const goOn = (id: string) => {
      if (isHere()) this.options.onbegun(id);
    };
    // Begun on another device, or saved before a fault that came after.
    const others = await data.list<SavedRoleplay>("chat");
    const there = others.find((one) => one.state === "open" && one.content.scene === draft.id);
    if (there) return void goOn(there.id);

    const found = await data.get(draft.id);
    const you = (await this.piecesOf([plays]))[0];
    if (found?.state !== "open") return "The scene is not there any more.";
    if (!you) return "Whoever you play is not there any more. Say who you are.";
    const scene = openScene(found.content);
    const cast = await this.piecesOf(scene.cast.map(({ piece }) => piece));
    const without = this.storyOf(draft).people.filter(({ id }) => !cast.some((one) => one.id === id));
    if (without.length) return `${listed.format(without.map(({ name }) => `“${name}”`))} would be missing in the story. Nothing has begun yet. Press “Begin” again.`;
    const opening = scene.openings.find(({ text }) => text.trim());
    const made = beginFrom(scene, you, opening, new Map(cast.map((one) => [one.id, one])), await models.directorForNew());
    // Whoever has left meanwhile has everything in Yours, and begins it when they want.
    if (!isHere()) return undefined;
    const readers = await asks.ask(() => whoReads(made.roleplay, models));
    if (!readers || !isHere()) return undefined;
    const id = this.ids.get(draft.id) ?? made.roleplay.id;
    this.ids.set(draft.id, id);
    made.roleplay = { ...made.roleplay, id, readers };
    await saveBegun(data, scene, made);
    if (saysAges(scene.level, [...cast, you])) askedOther.add(made.roleplay);
    goOn(id);
    return undefined;
  }
  private async piecesOf(ids: readonly string[]): Promise<Piece[]> {
    const items = await Promise.all(ids.map((id) => this.options.data.get(id)));
    return readable(items.flatMap((one) => one ?? []), openPiece);
  }

  // What is pressed there. Nothing else may call these.

  private draftOf(id: string): Draft | undefined {
    const { shown: scene, idea } = this;
    if (!scene) return undefined;
    if (id === "scene" || id === scene.id) return scene;
    return [...this.newPeople(scene).map(({ draft }) => draft), ...this.events(scene), idea].find((one) => one?.id === id);
  }
  /** Not while Keeper can still take it back, or while it is being kept. */
  private forChange(id: string): Draft | undefined {
    const draft = this.draftOf(id);
    return !draft || draft.coming || this.busy ? undefined : draft;
  }
  /** For the one who is played and has no picture. */
  private pickMine(id: string, face: string | undefined): void {
    const { shown: scene } = this;
    if (!scene || this.busy || this.playedIn(scene) !== id || !this.personas.some((one) => one.id === id && !one.picture)) return;
    this.excused.delete(id);
    if (face && faces.includes(face)) this.given.set(id, { scene: scene.id, face });
    else this.given.delete(id);
  }
  private dropOwn(id: string): void {
    const own = this.own.get(id);
    if (own) URL.revokeObjectURL(own.url);
    this.own.delete(id);
  }
  /** Somebody who is kept gets it at once. */
  private async wearNow(draft: Draft): Promise<void> {
    if (!draft.exists || !this.hasPick(draft)) return;
    await this.dress(draft).catch(() => (this.problem = "The picture could not be saved. It needs a connection."));
  }
  private async takeFile(draft: Draft, file: File): Promise<void> {
    this.problem = "";
    try {
      const bytes = await redraw(file);
      if (this.closed) return;
      this.dropOwn(draft.id);
      draft.painted = undefined;
      this.own.set(draft.id, { bytes, url: URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>])) });
      await this.wearNow(draft);
    } catch (error) {
      if (!(error instanceof NotAPicture)) throw error;
      this.problem = "This browser cannot open that picture. Try a JPEG, PNG or WebP.";
    }
  }
  private pick(draft: Draft, painted: string | undefined): void {
    this.dropOwn(draft.id);
    this.excused.delete(draft.id);
    draft.painted = painted;
    if (draft.exists) void (painted ? this.wearNow(draft) : this.undress(draft));
  }
  private async undress(draft: Draft): Promise<void> {
    const { picture } = this.there.get(draft.id) ?? {};
    if (!picture) return;
    await this.options.talk.drafts.wear(draft, null);
    if (!draft.problem) await this.options.data.removePicture(picture).catch(() => undefined);
  }

  /** Whether a reload would lose a picture. */
  get holdsPicture(): boolean {
    return this.own.size > 0;
  }

  readonly presses: Presses = {
    onface: (id, face) => {
      if (!this.draftOf(id)) return this.pickMine(id, face);
      const draft = this.forChange(id);
      if (draft && draft.collection !== "scene") this.pick(draft, face && faceNumber(face));
    },
    onfile: (id, file) => {
      const draft = this.forChange(id);
      if (draft) void this.takeFile(draft, file);
    },
    onpicture: (src) => {
      const { shown: scene } = this;
      if (!scene || !this.forChange(scene.id)) return;
      this.pick(scene, places.find((one) => one.src === src)?.id);
    },
    onchange: (of, part, text) => {
      const { shown: scene } = this;
      const { drafts } = this.options.talk;
      const draft = of === "events" ? scene && this.events(scene).find((one) => this.eventText(one).id === part) : this.draftOf(of);
      const field = draft?.fields.find(({ id }) => id === part);
      if (!draft || !field || draft.coming || (draft.exists && field.state) || this.busy) return;
      this.problem = "";
      if (text.trim()) {
        if (field.state) void drafts.undo(draft, part);
        drafts.change(draft, part, text);
      } else if (field.what !== "name") drafts.throwAway(draft, part);
    },
    onagree: (of, note) => {
      const draft = this.forChange(of);
      const field = draft?.fields.find(({ id }) => note === `look ${id}`);
      const said = draft && this.notesOf(draft).find(({ id }) => id === note);
      if (!draft || !field || !said?.press || said.isDone || !isDoubtful(draft, field)) return;
      this.agreed.set(field.id, { of: draft.id, text: said.text, press: said.press });
      this.options.talk.drafts.agree(draft, field.id);
      this.problem = "";
    },
    onact: (of, note) => {
      const { talk } = this.options;
      if (note === "map") {
        const card = this.shown && talk.mapFor(this.shown);
        if (!card || this.busy) return;
        this.hide();
        card.isWanted = true;
        return;
      }
      // What an event says stands beside the scene.
      const event = this.shown && this.events(this.shown).find(({ id }) => id !== of && note.startsWith(`${id} `));
      if (event) return this.presses.onact(event.id, note.slice(event.id.length + 1));
      const draft = this.forChange(of);
      if (!draft) return;
      const field = draft.fields.find(({ id }) => note === `again ${id}`);
      if (field) talk.drafts.throwAway(draft, field.id);
      else if (note === "left" && !talk.busy) void talk.send(`${stands(worthSaying(draft, talk.asked).filter(({ locked }) => !locked))} Change it there too.`, draft.ref);
    },
    onout: (id) => {
      const { shown: scene } = this;
      const { drafts } = this.options.talk;
      const draft = this.forChange(id);
      if (!scene || scene.coming || this.busy) return;
      this.problem = "";
      if (draft?.exists) void drafts.takeOut(draft);
      else if (draft) for (const one of draft.fields) drafts.throwAway(draft, one.id);
      else {
        const piece = this.there.get(id);
        if (!piece) return;
        this.apart.set(id, { scene: scene.id, name: piece.name });
        void drafts.leaveOut(scene, id);
      }
    },
    onback: (id) => {
      const { shown: scene } = this;
      const { drafts } = this.options.talk;
      const draft = this.forChange(id);
      if (!scene || this.busy) return;
      if (draft?.exists) void drafts.putInto(draft, { id: scene.id, name: scene.title, what: "scene" });
      else if (draft) for (const one of draft.fields) void drafts.undo(draft, one.id);
      else {
        const one = this.apart.get(id);
        if (!one) return;
        this.apart.delete(id);
        void drafts.bringBack(scene, { id, name: one.name });
      }
    },
    onas: (as) => {
      const { shown: scene } = this;
      const id = as === "idea" ? this.idea?.id : this.story?.you.mine?.id;
      if (scene && id) scene.plays = id;
    },
    onpersona: (id) => {
      const { shown: scene } = this;
      if (scene && this.personas.some((one) => one.id === id)) scene.plays = id;
    },
    onpersonaadd: async (persona) => {
      const { shown: scene } = this;
      await this.options.data.save({ id: persona.id, collection: "persona", parent: null, content: persona });
      if (!this.personas.some(({ id }) => id === persona.id)) this.personas = [...this.personas, persona];
      if (scene) scene.plays = persona.id;
    },
    onlook: () => {
      const { shown: scene } = this;
      if (scene) for (const event of this.events(scene)) event.wasSeen = true;
    },
    onevents: (isOut) => {
      const { shown: scene } = this;
      const { drafts } = this.options.talk;
      if (!scene || scene.coming || this.busy) return;
      const events = this.events(scene);
      void (isOut ? drafts.leaveOutEvents(scene, events) : drafts.bringEvents(scene, events));
    },
    onlevel: (level: LibraryLevel | null) => {
      const { shown: scene } = this;
      if (scene && !this.busy) void this.options.talk.drafts.setLevel(scene, level);
    },
    onage: async (id, age) => {
      const draft = this.forChange(id);
      if (draft && !draft.exists) return this.options.talk.drafts.setAge(draft, age);
      if (!draft && this.draftOf(id)) return;
      await saveAge(this.options.data, id, age);
      await this.look();
    },
    onstop: () => this.options.talk.stop(),
    onkeep: () => void this.keep(),
    onbegin: () => void this.begin(),
    onclose: () => this.hide(),
  };
}

