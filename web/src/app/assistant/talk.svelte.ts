import { untrack } from "svelte";
import type { Accent } from "../../protocol/Accent";
import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
import type { ChatMessage } from "../../protocol/ChatMessage";
import type { FinishReason } from "../../protocol/FinishReason";
import type { ModelRef } from "../../protocol/ModelRef";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { ToolCall } from "../../protocol/ToolCall";
import { accepts, AiError, type Chat, contextOf, explain, lasts, readerOf, stream } from "../ai";
import { type Choice, type Models, sameModel } from "../ai/mine.svelte";
import { Aloud } from "../aloud/aloud.svelte";
import { TRY } from "../aloud/try";
import type { Data } from "../data";
import { type LibraryApi, LibraryError } from "../library/api";
import { explain as explainLibrary } from "../library/words";
import { address, type Screen } from "../shell/address";
import { describe } from "../together/services";
import { ASKED } from "../together/words";
import { type Field, NotApplied } from "./apply";
import { ALL_THERE, Desk, type Found, type Gap, type Link, type Question } from "./desk";
import { type Draft, Drafts, isThrownAway, wordsFor } from "./drafts.svelte";
import { type Topic, topicsFor } from "./help";
import { shorten, sizeOf, spoken } from "./history";
import { EVENT_TITLES, HAPPENS, instructions, mapInstructions, mapRequest, planInstructions, planRequest, wantsPlan } from "./instructions";
import { homesOf, withWhom } from "../characters/homes";
import { Clearing } from "./clearing.svelte";
import { apartFrom, loreApart } from "./joining";
import { forgetKept, isGone, type KeptTalk, lately, readKept } from "./kept";
import { surpriseName } from "../chat/encounters";
import { inTurnFor } from "../chat/one-by-one";
import { AGES, placeForLevel, placeOf } from "./links";
import type { Missing, Part } from "./missing";
import type { Idea } from "./more";
import { NAME } from "./name";
import { DRAW_PLACE, onMap, type Proposed } from "./onmap.svelte";
import { isToolAnswer, readChanges, readDrafts, withoutCodes, withoutHalf } from "./plain";
import { Published } from "./published";
import { find } from "./search";
import { type Thing, Things } from "./things";
import { Voicings } from "./voicing.svelte";
import type { Waiting } from "./waiting";
import { isTakenOut } from "./closely";
import { isEmptied } from "./ownwords";
import { asksToMake, claimsDraft, drawsWhole, inBrackets, isNobody, isPlainYes, offersToClear, saysDraft, wantsCleared, wantsNew, wantsTelling, withoutLines } from "./words";
import { LINE } from "./whole";
import { type OutfitWish, saveOutfit, takeOutfit, type Worn } from "./worn";
import { labelsFor, meantBy, wantsMap } from "./formap";
import { isOnMap, pageOf, Sights } from "./sights.svelte";
import { isForNarrator } from "./tied";
import { MapCard, OTHERS_PLAY } from "./mapcard.svelte";
import { agesOf } from "./played";

/** One bubble on the screen. An answer is one or more: whatever comes later stands below
 * what is there, or it would push away what the person is about to press. */
export interface Said {
  id: number;
  from: "person" | "assistant";
  text: string;
  found: readonly Found[];
  /** From the library. */
  published: readonly CatalogueEntry[];
  links: readonly Link[];
  /** Each draft stands where it was last written. */
  drafts: readonly Draft[];
  /** What the person may want to delete. */
  clearings: readonly Clearing[];
  /** Drawn here for a scene or story. They go when the page is loaded anew. */
  maps: readonly MapCard[];
  /** Short answers to press. */
  answers: readonly string[];
}

const EMPTY = { found: [], published: [], links: [], drafts: [], clearings: [], maps: [], answers: [] };

/** From the top of a bubble to its end. */
const PARTS = ["text", "found", "published", "drafts", "clearings", "maps", "links"] as const;

/** Requests for one thing the person wrote. */
const MOST_STEPS = 8;
/** And so many more, each for a step that drafted something. A scene with four people needs them. */
const MORE_STEPS = 4;
const MOST_CALLS = 6;
/** So many missing parts make somebody who cannot be played. */
const BARE = 2;
/** All requests and answers for it together, in tokens. Then the person is asked. */
const MOST_TOKENS = 62_000;
/** What the conversation may take up, however much the model reads. */
const MOST_ROOM = 16_000;
/** Room for a scene and four whole people in one answer. */
const MOST_REPLY = 6_000;
/** Asked for once more, in the same words. */
const AGAIN = JSON.stringify({ problem: "You did exactly that already. Answer the person now." });
/** Small models go on asking, and forget what they heard. */
const WRITE_NOW = ", no draft yet: if they want something made, write it now with what you know";
/** It stands last, because small models lose it before the words. */
const DRAFT_FIRST = "\n[Write the draft now and make up what is missing, the name too. Ask nothing before it. For a scene, draft each of its people as a character as well. Everybody gets an age that fits their words: a young son is a child. Every character also gets wears: all the clothes they have on, also if Appearance names some. If the words leave open whether somebody is a child, ask that beside the draft.]";
/** “Make me a baker” says nothing of the person. */
const FOR_ME = /^\W*(?:\p{L}+ ){1,3}me\b|\bI(?:['’]d| would)? (?:want|like|need)\b/iu;
const WHO_I_AM = "\n[“I”, “me” and “my” are {{user}}. Their Profile begins with who they are to {{user}}, and the rest keeps what the words say about the two.]";
/** Small models ask how, instead of doing it. */
const CHANGE_NOW = "\n[If this changes a draft, draft that now with its ref, only what is different. Ask nothing first.]";
const ADD_NOW = "\n[Draft only what is new, with the ref. The app puts it beside what is there, so do not write that again. Ask nothing.]";
const FILL = "Fill in what is missing.";
const FILL_NOW = "\n[Under each page above stands what is missing there. Draft each page with its ref, and only those parts, all in one call for each. They fit what stands there and contradict none of it. Give an age only if the page says one, or ask for it in one sentence. Ask nothing else.]";
const DRESS_NOW = "\n[What somebody wears now goes into the Ledger with the correct tool: for each piece one line, such as wears red coat, and now says its state, such as worn. Name the usual four or five pieces, as their page and the story have them. What they took off is no longer theirs to wear. Do that for all of them in one call, and look nothing up.]";
const WHO_NOW = "\n[That is who {{user}} is. Draft the opening again with the ref so that it fits, and for a scene its Situation too. Change nothing else, and ask nothing.]";
const TIE_NOW = "\n[Ties to people: one or two for each. First to somebody under “Who is there”, by ref, if both pages allow that they know each other, or else family or a friend by a name of their own. Where they live: one tie that says lives here, to one of the places above by ref if it fits, or else to a short name such as Rope Lane. Both as they were before the story, nothing secret, nothing that a page rules out.]";
/** More of them would cost more than the change. */
const MOST_WRITTEN = 2;
/** Tools after which nothing of a draft shows. */
const ONLY_READS = ["search", "read", "library", "explain", "open", "ages"];
/** Scenes to pick from on buttons. */
const MOST_TO_PICK = 6;
/** “The card is on the screen”, “I can't delete that”, “Let me look”. */
const SAYS_CARD = /\bcard\b|\b(?:can['’]?t|cannot|can not|unable|let me|I['’]ll|I will)\b/iu;
const NO_CLEARING = "[No card for deleting shows: words alone make none. Call clear_out now with what they want gone. If there is nothing like that, say so in one sentence.]";
const NOT_SHOWN = "[Nothing shows: words alone make no card. Call the tool for it now, with all of the text. If there is nothing to draft or change, say so in one sentence.]";
const PLACE_NOW = "\n[Each place needs both its line, which says in a few words what it is, and one section “Description”: in two to four sentences what everybody sees, hears or smells there, as it always is. Nothing secret, and not what happens there now. Draft a place without a page with the kind place and exactly its name. Describe all of them in this answer, one call for each, and look nothing up.]";
const NOTHING_TO_FILL = "Nothing was asked, because the AI may not read it or nothing is missing any more.";
const NO_CARD = "Nothing was drafted. Ask once more, or pick another AI.";
const ON_SCREEN = "It is on the screen.";
/** In place of the end of an answer. What was drafted by then stands in `Desk.kept`. */
const BROKE_OFF = "[This answer broke off here. What was drafted by then is on the screen.]";
const WAITS = `Everybody in this story has to agree first. ${ASKED}`;
/** What was whole by then is done, and the rest never came. */
const CUT_OFF = "[Your answer was too long and broke off here. Whatever you wrote after this is lost. Go on with that, one draft in each answer from now on.]";
/** All others were whole. */
const NOT_READABLE = "[One more of your tool calls could not be read, so nothing came of it. Do that one again.]";
/** After a press on the button for it. */
const GO_ON = "Go on";
const REST_ONLY = "[Your last answer broke off. What is drafted stays as it is. Draft only what is still missing.]";
/** What a model leaves unanswered must still be answered. */
const MOST_ASKED = 300;
const NOT_RUN = JSON.stringify({ problem: "Not done. That was too much at once." });

/** As many as a story keeps of whom nobody asks what they wear. */
const MOST_LEFT = 100;
interface Left {
  id: string;
  parts: readonly Part[];
}

export interface TalkOptions {
  data: Data;
  models: Models;
  has: (screen: Screen["name"]) => boolean;
  /** The page that is open now. */
  screen: () => Screen;
  /** The session with our server ended. */
  onsignedout: () => void;
  library?: Pick<LibraryApi, "catalogue">;
  /** How the voices are asked. */
  speech?: Pick<ConstructorParameters<typeof Aloud>[0], "list" | "askTry">;
}

/** So that a few presses in a row are saved once. */
const SAVE_AFTER = 300;
/** Of what was said, the end stays. What the AI gets again is less than that. */
const MOST_KEPT = 100_000;

/** A conversation with the assistant. One encrypted record keeps it (`kept.ts`) until the
 * person starts over, or until something is deleted that it holds. */
export class Talk {
  said = $state.raw<readonly Said[]>([]);
  /** Drafts to read while the AI writes the rest. They take their place in `said` once the
   * answer has ended, and go if the AI refuses it. */
  coming = $state.raw<readonly Draft[]>([]);
  /** Something waits for the person's yes or no. */
  question = $state.raw<(Question & { choice: Choice }) | null>(null);
  /** About how many tokens the answer took so far, while it waits for the person to
   * say whether it goes on. */
  taken = $state<number | null>(null);
  busy = $state(false);
  /** Only while an answer is on its way. */
  waiting = $state.raw<Waiting | null>(null);
  /** They said yes to deleting, and nothing can come of it before they type what should go. */
  needsWords = $state(false);
  /** How often something was saved, here or elsewhere. Whoever shows what stands in the
   * records looks again. */
  changes = $state(0);
  /** The same for messages, which hold what the Ledger says. */
  tellings = $state(0);
  /** Why the last answer did not come, in words. */
  problem = $state("");
  /** The answer broke off, and what was finished by then is here. */
  hasRest = $state(false);
  /** They want the rest of it now. */
  private goesOn = false;

  /** Whether the person sees this draft now. The screen knows. */
  isInSight: (draft: Draft) => boolean = () => false;

  /** The model that turned out to take no tools. */
  private withoutTools = $state.raw<ModelRef | null>(null);

  private messages: readonly ChatMessage[] = [];
  private readonly things: Things;
  private readonly published: Published;
  readonly drafts: Drafts;
  private readonly aloud: Aloud;
  readonly voicings: Voicings;
  private desk: Desk;
  private stopper: AbortController | undefined;
  private answer: ((yes: boolean) => void) | undefined;
  private lastId = 0;
  /** Its record. */
  private kept: { id?: string; at: number; what: string } = { at: 0, what: "" };
  /** Why it is gone when the page closes. */
  notKept = $state<"" | "deleted" | "shared">("");
  private saving: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The one from before is here, if there is one. */
  isLoaded = $state(false);
  readonly loaded: Promise<void>;
  private closed = false;
  private readonly unsubscribe: () => void;

  /** With whom the answer began that is being written. */
  private running = $state.raw<Choice>();
  /** Who gets what is written. Another pick, also one on another page, counts from the next answer on. */
  readonly choice: Choice | undefined = $derived.by(() => {
    if (this.running) return this.running;
    const { models } = this.options;
    const ref = models.wantedFor("keeper") ?? models.default;
    return ref ? models.find(ref) : undefined;
  });
  /** This model can only talk. */
  readonly plain: boolean = $derived(
    this.withoutTools !== null &&
      this.choice !== undefined &&
      sameModel(this.withoutTools, this.choice.ref),
  );

  /** The saved AI services have been read. */
  get isReady(): boolean {
    return this.options.models.ready;
  }

  /** Nobody else wrote any of what this conversation holds, though a map can make its drafts
   * careful. */
  get hasOnlyOwn(): boolean {
    return this.desk.hasOnlyOwn;
  }
  // For the screen, which shows more than the AI is told.
  placeOf = (thing: Pick<Thing, "id" | "collection">): string => placeOf(thing, this.options.has);
  /** Where a draft went: the page of the story, if it counts only there. */
  draftPlace = (draft: Draft): string =>
    draft.only && this.options.has("write") ? address.write(draft.only.id, draft.id) : (placeForLevel(draft) ?? this.placeOf(draft));
  get data(): Data {
    return this.options.data;
  }
  placeOfId(id: string): string | undefined {
    const thing = this.things.get(id);
    return thing && placeOf(thing, this.options.has);
  }
  /** Whoever is in a story or scene already begins there. */
  beginPlace = (draft: Draft): string | undefined => {
    if (draft.collection === "scene") return this.options.has("begin") ? address.begin(draft.id) : undefined;
    return draft.kind === "character" && !draft.joined && this.canBegin ? address.newStory(draft.id) : undefined;
  };
  get canBegin(): boolean {
    return this.options.has("new");
  }
  kindOf = (thing: Thing): string => this.things.kindOf(thing);
  /** Who is in a scene, for the person and never for an AI. */
  whoIn(scene: Thing): string {
    if (scene.collection !== "scene") return "";
    const people = scene.content.cast.flatMap(({ piece }) => {
      const thing = this.things.get(piece);
      return (thing && this.things.isSpoiler(thing) ? "somebody hidden" : thing?.name) || [];
    });
    return withWhom({ what: "scene", people, ...(scene.content.made && { made: scene.content.made }) });
  }
  nameOfThing = (id: string): string | undefined => this.things.get(id)?.name;
  accentOf = (content: Thing["content"]): Accent | undefined => this.things.accentOf(content);
  /** The story whose page is open. */
  openStory = (): Thing | undefined => {
    const screen = this.options.screen();
    return "story" in screen && screen.story ? this.things.get(screen.story) : undefined;
  };
  /** Those in an open story or scene without an age. No AI is asked for that. */
  async lackAges(screen = this.options.screen()): Promise<{ id: string; name: string }[]> {
    await this.drafts.settled();
    return this.desk.lackAges(screen);
  }
  async wordsForAges(ids: readonly string[]): Promise<string> {
    const names = (await this.lackAges()).flatMap(({ id, name }) => (ids.includes(id) && name ? [inBrackets(name)] : []));
    return names.length ? `${AGES.text} of ${new Intl.ListFormat("en").format(names)}` : AGES.text;
  }
  /** Whoever the person plays, as far as it is clear. */
  get played(): string | undefined {
    const open = this.openStory();
    const mine = open?.collection === "chat" ? open.content.playing : undefined;
    const all = this.things.of("persona").filter((one) => !this.things.isSpoiler(one));
    return (mine ? all.find(({ id }) => id === mine) : all.length === 1 ? all[0] : undefined)?.name || undefined;
  }
  /** Whether the person already has one with the name of something new. Not a
   * word about one that would spoil a story for them. */
  hasNamesake = ({ isNew, exists, collection, title }: Draft): boolean => {
    const name = title.trim().toLocaleLowerCase();
    return (
      isNew &&
      !exists &&
      this.things
        .list()
        .some(
          (one) =>
            one.collection === collection &&
            one.name.trim().toLocaleLowerCase() === name &&
            !this.things.isSpoiler(one),
        )
    );
  };
  /** How many stories use a lorebook, beside this one. */
  storiesWith = (book: string, but: string): number => this.things.storiesWith(book).filter(({ id }) => id !== but).length;
  /** The scene that new lore goes with, and how many stories began from it already. */
  sceneFor({ forScene }: Draft): { name: string; begun: number; isKept: boolean } | undefined {
    if (!forScene) return undefined;
    const draft = this.drafts.all.find(({ id }) => id === forScene);
    if (draft && !draft.exists) return isThrownAway(draft) ? undefined : { name: draft.title, begun: 0, isKept: false };
    const thing = this.things.get(forScene);
    // A moment after it was kept, `things` may not have it yet.
    const name = draft?.title ?? thing?.name;
    return name === undefined ? undefined : { name, isKept: true, begun: this.things.of("chat").filter(({ content }) => content.scene === forScene).length };
  }
  /** Says one made-up sentence as somebody would sound, or stops. Only on a press. */
  hear({ id, voicing }: Field): void {
    if (!voicing || !this.canHear({ voicing })) return;
    if (this.isHeard(id)) this.aloud.stop();
    else this.aloud.try(id, voicing.sound);
  }
  /** Another service would not know that voice. */
  canHear = ({ voicing }: Pick<Field, "voicing">): boolean => !!voicing && this.voicings.reads(voicing);
  isHeard = (id: string): boolean => this.aloud.now === `${TRY} ${id}`;
  get soundProblem(): string | undefined {
    return this.aloud.problem;
  }
  /** What the person asked for in this conversation. */
  get asked(): string {
    return this.said.flatMap(({ from, text }) => (from === "person" ? [text] : [])).join("\n");
  }
  /** The person's lorebooks, by name. */
  books = (): Thing[] => find(this.things.of("lorebook"), () => "", "");

  constructor(private readonly options: TalkOptions) {
    const { data } = options;
    this.sights = new Sights(data);
    this.things = new Things(data, (service) => describe(options.models, service));
    this.published = new Published(data, options.library);
    // It reads no story, so it has nobody in it.
    const nothing = { id: "", readers: [], people: [], find: () => undefined };
    this.aloud = untrack(() => new Aloud({ records: data, models: () => options.models, tale: () => nothing, ...options.speech }));
    this.voicings = new Voicings(this.aloud);
    this.drafts = new Drafts(
      data,
      this.voicings,
      async ({ told }, story) => {
        await this.things.ready();
        return apartFrom(this.things, story, told);
      },
      async (draft) => {
        await this.things.ready();
        draft.staysOut(loreApart(this.things, draft));
      },
      async (book) => {
        await this.things.ready();
        return this.things.usersOf(book);
      },
      (id) => this.things.surpriseNumber(id),
      (draft, to) => agesOf(this.things, this.drafts, draft, to),
    );
    this.drafts.hasOwnCard = this.hasOwnCard;
    this.desk = this.newDesk();
    this.unsubscribe = data.subscribe((changes) => {
      if (data.problem === "closed") return this.close();
      // The messages of a story say nothing about who is in it.
      if (changes.some(({ collection }) => collection !== "message")) this.changes++;
      else this.tellings++;
      const look = Promise.all([
        this.lookAt(changes.map(({ id }) => id)),
        changes.some(({ collection }) => collection === "settings") ? this.lookAtLevels(changes.map(({ id }) => id)) : undefined,
        changes.some(({ collection }) => collection === "settings") ? this.lookAtMenus(changes.map(({ id }) => id)) : undefined,
        changes.some(({ collection }) => collection === "settings") ? this.lookForKept() : undefined,
      ]);
      // The store can close on the way.
      look.catch((error: unknown) => {
        if (!this.closed) throw error;
      });
    });
    this.loaded = this.lookForKept()
      // One that cannot be read now stays where it is.
      .catch(() => undefined)
      .then(() => void (this.isLoaded = true));
  }

  // The record

  /** Not while the first question waits for just this. */
  private get isAtWork(): boolean {
    return this.busy && this.isLoaded;
  }

  /** What another device or an earlier page left, if it is newer than what is here.
   * `isWhole`: this device has everything that the server has. */
  private async lookForKept(isWhole = false): Promise<void> {
    await this.saving;
    const { data } = this.options;
    const [newest] = await readKept(data);
    if (this.closed) return;
    if (!newest) {
      // Somebody started over elsewhere, or deleted what it was about. It is not written down
      // again, also if an answer is on its way.
      if (!this.kept.id || this.notKept) return;
      if (this.isAtWork) this.notKept = "deleted";
      else this.clear();
      return;
    }
    if (this.isAtWork) return;
    const { id, talk } = newest;
    if (talk.at <= this.kept.at || talk.form !== 1) return;
    if (await isGone(data, talk)) {
      if (isWhole) return void (await data.remove(id));
      // On a new device it may only be on its way. Offline nobody knows, so it stays unseen.
      const isHere = await data.sync().then(() => true, () => false);
      return isHere && !this.closed ? this.lookForKept(true) : undefined;
    }
    if (this.closed || this.isAtWork) return;
    this.clear();
    const { desk } = this;
    await desk.restore(talk.desk);
    if (desk !== this.desk || this.closed || this.isAtWork) return;
    // Others may have come into a story since.
    if (!desk.toKeep()) {
      this.clear();
      return void (await data.remove(id));
    }
    await this.drafts.restore(talk.drafts, talk.made);
    this.messages = talk.messages;
    this.said = talk.said.map(({ from, text, drafts }) => ({
      ...EMPTY,
      id: ++this.lastId,
      from,
      text,
      // Of one that is decided there is nothing left to show.
      drafts: drafts.flatMap((ref) => this.drafts.byRef(ref) ?? []).filter(({ fields }) => fields.length),
    }));
    this.kept = { id, at: talk.at, what: this.toKeep() ?? "" };
  }

  /** All of it, as text. Undefined if it must not be kept. While an answer is on its way, it
   * is kept as one that broke off. */
  private toKeep(): string | undefined {
    const desk = this.desk.toKeep();
    if (!desk) return undefined;
    const talk: Omit<KeptTalk, "at"> = {
      about: "keeper",
      form: 1,
      said: lately(this.said.filter(({ from, text, drafts }) => from === "person" || text || drafts.length || !this.busy), MOST_KEPT, ({ text }) => text).map(({ from, text, drafts }) => ({ from, text, drafts: drafts.map(({ ref }) => ref) })),
      messages: lately(this.busy ? this.brokenOff() : this.messages, MOST_KEPT, ({ content }) => content),
      drafts: this.drafts.all.map((one) => one.toKeep()),
      made: this.drafts.made,
      desk,
    };
    return JSON.stringify(talk);
  }

  /** Call it after each change. It reads all that is kept, so an effect can. */
  keepSoon(): void {
    const { busy, said, notKept } = this;
    const what = busy || !said.length || notKept ? undefined : this.toKeep();
    clearTimeout(this.timer);
    if (busy || !said.length || notKept || what === this.kept.what || this.closed) return;
    this.timer = setTimeout(() => void this.keep(), SAVE_AFTER);
  }

  /** The page goes out of sight, and may not come back. */
  async away(): Promise<void> {
    if (this.isAtWork && this.answers.some(({ drafts }) => drafts.length)) await this.keep(true);
  }

  /** `isAway`: also while an answer is on its way. */
  async keep(isAway = false): Promise<void> {
    clearTimeout(this.timer);
    const { data } = this.options;
    const run = async () => {
      if (this.closed || (this.busy && !isAway) || !this.said.length || this.notKept) return;
      const { desk } = this;
      if (this.kept.id && !(await data.get(this.kept.id))) return void (this.notKept = "deleted");
      await this.things.ready();
      const what = this.toKeep();
      if (what === undefined) {
        this.notKept = "shared";
        return forgetKept(data);
      }
      if (what === this.kept.what) return;
      const at = Math.max(Date.now(), this.kept.at + 1);
      // It can be written and only the answer get lost. Then it is no newer one from elsewhere,
      // which would take the place of all that is open here.
      this.kept = { ...this.kept, at };
      const id = await data.save({ ...(this.kept.id && { id: this.kept.id }), collection: "settings", content: { ...JSON.parse(what), at } });
      // They started over meanwhile.
      if (desk !== this.desk) return data.remove(id);
      this.kept = { id, at, what };
      await forgetKept(data, id);
    };
    // One that is not saved now is saved with the next change.
    this.saving = this.saving.then(run).catch(() => undefined);
    await this.saving;
  }

  /** After something was saved or deleted, here or on another page. */
  private async lookAt(changed: readonly string[]): Promise<void> {
    await this.drafts.look(changed);
    const { desk } = this;
    for (const id of desk.knownOf(changed)) {
      if (await this.options.data.get(id)) continue;
      if (!this.letGo(desk, id)) return;
    }
  }

  /** The person emptied a text that this holds something of. */
  private async lookAtLevels(changed: readonly string[]): Promise<void> {
    const { desk } = this;
    if (!desk.levels.length || !changed.includes(await this.options.data.idFor("levels"))) return;
    for (const id of desk.levels) if ((await isEmptied(this.options.data, [id])) && !this.letGo(desk, id)) return;
  }

  /** The same for a field or a theme that they took out of a menu. */
  private async lookAtMenus(changed: readonly string[]): Promise<void> {
    const { desk } = this;
    const held = desk.menus;
    if (!held.length || !changed.includes(await this.options.data.idFor("close")) || !(await isTakenOut(this.options.data, held)) || desk !== this.desk) return;
    // The card stays, so that what it took off can come back.
    this.letKeptGo();
  }

  /** It is deleted, so the conversation is no longer kept. False if they started over meanwhile. */
  private letGo(desk: Desk, id: string): boolean {
    if (desk !== this.desk) return false;
    this.letKeptGo();
    desk.forget(id);
    const without = this.drafts.forget(id);
    if (without) this.said = this.said.map((one) => ({ ...one, drafts: one.drafts.filter((draft) => draft !== without) }));
    return true;
  }

  private letKeptGo(): void {
    if (this.notKept || !this.said.length) return;
    this.notKept = "deleted";
    this.saving = this.saving.then(() => forgetKept(this.options.data)).catch(() => undefined);
  }

  private hasOwnCard = (draft: Draft): boolean => this.said.some(({ drafts }) => drafts.includes(draft));

  private newDesk(): Desk {
    // One that was let go may still be at work, and must not reach the next.
    const isNow = () => desk === this.desk;
    const { data } = this.options;
    const desk: Desk = new Desk({
      things: this.things,
      drafts: this.drafts,
      voicings: this.voicings,
      published: this.published,
      has: this.options.has,
      ask: async (question) => isNow() && this.askPerson(question),
      sees: (text) => this.sees(text),
      showFound: (found) =>
        isNow() && this.show("found", this.unseen("found", found, ({ thing }) => thing.id)),
      showPublished: (found) =>
        isNow() && this.show("published", this.unseen("published", found, ({ id }) => id)),
      showLink: (link) =>
        isNow() && this.show("links", this.unseen("links", [link], ({ href }) => href)),
      showDraft: (draft) => {
        // One that the person looks at is not taken away from under their hand.
        if (!isNow()) return;
        draft.writing = true;
        const wasRead = this.coming.includes(draft);
        this.coming = this.coming.filter((one) => one !== draft);
        if (this.answers.some(({ drafts }) => drafts.includes(draft)) || (!wasRead && this.isInSight(draft))) return;
        const without = ({ drafts }: Said) => drafts.filter((one) => one !== draft);
        this.said = this.said.map((one) => ({ ...one, drafts: without(one) }));
        this.show("drafts", [draft]);
      },
      homes: () => homesOf(data),
      showClearing: async (things, careful, isGroup, stays) => {
        const card = await Clearing.of(data, things, careful, isGroup, stays);
        if (!card || !isNow()) return undefined;
        this.show("clearings", [card]);
        return card;
      },
      showAnswers: (answers) => isNow() && this.update(() => ({ answers })),
      map: () => (isNow() ? onMap.map : undefined),
      asked: () => this.said.findLast(({ from }) => from === "person")?.text ?? "",
    });
    return desk;
  }

  /** Lets go of everything. Also call it when the app's frame goes away. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.unsubscribe();
    this.clear();
    this.things.close();
    this.aloud.close();
    this.published.close();
    this.sights.letGo();
  }

  /** Forgets the conversation, on every device, and with it what was read and allowed for it. */
  startOver(): void {
    this.clear();
    this.saving = this.saving.then(() => forgetKept(this.options.data)).catch(() => undefined);
  }

  private clear(): void {
    clearTimeout(this.timer);
    this.kept = { at: this.kept.at, what: "" };
    this.notKept = "";
    this.needsWords = false;
    this.stop();
    this.aloud.stop();
    this.stopper = undefined;
    this.busy = false;
    this.waiting = null;
    this.running = undefined;
    this.whichMap = undefined;
    for (const { maps } of this.said) for (const { map } of maps) map.close();
    this.said = [];
    this.coming = [];
    this.messages = [];
    this.before = [];
    this.problem = "";
    this.hasRest = false;
    this.isFull = false;
    this.left = undefined;
    this.drafts.clear();
    this.desk = this.newDesk();
  }

  stop(): void {
    this.stopper?.abort();
    this.reply(false);
  }

  /** From now on, also after the page was closed. */
  use(ref: ModelRef): void {
    if (!this.busy) this.options.models.setKeeper(ref);
  }

  /** The person's answer to `question`. Nothing else may call it with true. */
  reply(yes: boolean): void {
    const answer = this.answer;
    this.answer = undefined;
    this.question = null;
    this.taken = null;
    if (answer) this.waitAnew();
    answer?.(yes);
  }

  /** The person lets the assistant read something that a search kept back. */
  async handOver(thing: Thing): Promise<void> {
    const { choice, desk } = this;
    if (!choice || this.busy || this.closed) return;
    this.busy = true;
    this.running = choice;
    const ref = await desk.handOver(thing.id, readerOf(choice.target)).finally(() => {
      if (desk !== this.desk) return;
      this.busy = false;
      this.running = undefined;
    });
    if (desk !== this.desk || this.closed) return;
    if (!ref) return void (this.problem = "It is not there any more.");
    if (ref === "waits") return void (this.problem = WAITS);
    this.said = this.said.map((one) => ({
      ...one,
      found: one.found.map((it) => (it.thing.id === thing.id ? { ...it, keptBack: false } : it)),
    }));
    // Without its number, which would tell how many others there are.
    const name = this.drafts.isCovered(thing) ? surpriseName(undefined) : thing.name;
    await this.send(`You may read “${name}” now.`, ref);
  }

  /** The person pressed an answer. The AI wrote it, so what they refused stays refused. */
  async press(answer: string): Promise<void> {
    await this.send(answer, undefined, true);
  }

  /** Something to add that the app suggests. Like an answer to press, it lets the AI into
   * nothing new. `answer` is what the person says to an idea that asks them something. */
  async addMore({ text, section, asksWho = false, refs: own }: Idea, all: string, answer = ""): Promise<void> {
    if (this.busy) return;
    const refs = own ?? all;
    this.desk.adds = { ...(section ? { section } : {}), ...(asksWho ? { isWho: true } : {}) };
    try {
      await this.send(asksWho ? `${text}: ${answer.trim()}` : `${text}.`, refs, true);
    } finally {
      this.desk.adds = undefined;
    }
  }

  /** Who has empty parts on the open page. No AI is asked for that. */
  async lacking(screen = this.options.screen()): Promise<Missing[]> {
    await this.drafts.settled();
    return this.closed ? [] : this.desk.lacking(screen);
  }
  /** Who wears something in the open story that is no outfit yet. No AI is asked for that either. */
  async outfitless(screen = this.options.screen()): Promise<Worn[]> {
    await this.drafts.settled();
    return this.closed ? [] : this.desk.outfitless(screen);
  }
  /** The person pressed “Save”. Gives why it was not saved. */
  async saveOutfit(worn: Worn, wish: OutfitWish): Promise<string> {
    await this.things.ready();
    const story = this.things.get(worn.story.id);
    if (story?.collection !== "chat") return wordsFor(new NotApplied("gone"));
    // The outfit can be named after a place. This says no if others wrote anything in the story.
    const isOwn = await this.things.hasOwnMap(story.id).catch(() => false);
    return saveOutfit(this.options.data, worn, wish, !isOwn).then(() => "", wordsFor);
  }
  undoOutfit(worn: Worn, wish: OutfitWish): Promise<string> {
    return takeOutfit(this.options.data, worn, wish).then(() => "", wordsFor);
  }
  /** They do not want to be asked about these clothes in this story, or after all they do. */
  async leaveClothes(ids: readonly string[], story: string, isLeft: boolean): Promise<readonly string[] | undefined> {
    const changed = await this.markEmpty(ids.map((id) => ({ id, parts: ["clothes"] })), story, isLeft);
    return changed?.map(({ id }) => id);
  }
  /** The map of what is open, for the places on it. */
  readonly sights: Sights;
  /** Looks at the map that belongs to this page, if it has one. */
  async lookAround(screen = this.options.screen()): Promise<void> {
    await this.things.ready();
    if (this.closed) return;
    await this.sights.look(this.desk.mapOf(screen));
    if (this.closed) this.sights.letGo();
  }
  /** Places that nobody described, as the line names them. What waits on a card, or was thrown
   * away there, is not offered again. */
  get undescribed(): Missing[] {
    const { all } = this.drafts;
    return this.sights.lacking.filter(({ id }) => !all.some((one) => one.place === id || `piece:${one.id}` === id));
  }
  /** The person pressed “Leave empty” in this conversation. */
  isFull = $state(false);
  /** What the last press on it added, to take back while that page is open. */
  left = $state.raw<{ page: string; story: string | undefined; added: readonly Left[] }>();

  /** The person wants those parts drafted. */
  async fillIn(all: readonly Missing[]): Promise<void> {
    if (this.busy) return;
    const { desk } = this;
    const { map } = this.sights;
    desk.adds = { only: new Map(all.map(({ id, gaps }) => [id, gaps.map(({ part }) => part)])), ...(map ? { map } : {}) };
    try {
      await this.send(FILL, undefined, true);
    } finally {
      desk.adds = undefined;
    }
  }

  /** They stay empty on purpose. What a page lacks stands on the original, so it counts in
   * every story, and clothes only count in the open one. */
  async leaveEmpty(all: readonly Missing[], page = ""): Promise<void> {
    const story = this.openStory()?.id;
    const added = await this.markEmpty(all.map(({ id, gaps }) => ({ id, parts: gaps.map(({ part }) => part) })), story, true);
    if (!added) return;
    this.isFull = true;
    this.left = { page, story, added };
  }
  /** Takes back only what that press added. */
  async undoEmpty(): Promise<void> {
    const { left } = this;
    if (!left || !(await this.markEmpty(left.added, left.story, false)) || this.left !== left) return;
    this.left = undefined;
    this.isFull = false;
  }
  /** Returns what it changed. If that was not saved it says why and returns nothing. */
  private markEmpty(all: readonly Left[], story: string | undefined, isEmpty: boolean): Promise<Left[] | undefined> {
    const mark = () => this.markNow(all, story, isEmpty);
    // A message that is being saved changes the same record.
    return story ? inTurnFor(this.options.data, story, mark) : mark();
  }
  private async markNow(all: readonly Left[], story: string | undefined, isEmpty: boolean): Promise<Left[] | undefined> {
    const { data } = this.options;
    this.problem = "";
    const changed = new Map<string, Part[]>();
    const change = <T>(before: readonly T[], those: readonly T[]) =>
      isEmpty ? those.filter((one) => !before.includes(one)) : those.filter((one) => before.includes(one));
    const after = <T>(before: readonly T[], those: readonly T[]) => (isEmpty ? [...before, ...those] : before.filter((one) => !those.includes(one)));
    try {
      const drafts: Parameters<Data["saveAll"]>[0] = [];
      const plain = all.flatMap(({ id }) => (isOnMap(id) && !pageOf(id) ? [id] : []));
      for (const { id: of, parts } of all) {
        const id = isOnMap(of) ? pageOf(of) : of;
        const item = id ? await data.get<Piece>(id) : undefined;
        // Of somebody who is only in the story any more there is nothing to write on.
        if (item?.state !== "open" || (item.collection !== "character" && item.collection !== "lore")) continue;
        const { left_empty = [], ...rest } = item.content;
        // Of a place the whole page is meant.
        const those = change(left_empty, parts.flatMap((part) => (part === "clothes" ? [] : part === "place" ? ["profile" as const] : [part])));
        if (!those.length || !id) continue;
        changed.set(of, id === of ? those : ["place"]);
        const now = after(left_empty, those);
        // An older version can't open somebody with the word, so an empty list is not stored.
        drafts.push({ id, collection: item.collection, parent: item.parent, content: now.length ? { ...rest, left_empty: now } : rest });
      }
      const naked = all.flatMap(({ id, parts }) => (parts.includes("clothes") ? [id] : []));
      const place = naked.length && story ? await data.get<SavedRoleplay>(story) : undefined;
      if (place?.state === "open" && place.collection === "chat") {
        const { clothes_left = [], ...rest } = place.content;
        const those = change(clothes_left, naked);
        for (const id of those) changed.set(id, [...(changed.get(id) ?? []), "clothes"]);
        const now = after(clothes_left, those).slice(-MOST_LEFT);
        if (those.length) drafts.push({ id: place.id, collection: "chat", parent: place.parent, content: now.length ? { ...rest, clothes_left: now } : rest });
      }
      // The map saves by itself, one change after another.
      const { map } = this.sights;
      if (plain.length && map && (await map.leavePlain(plain, isEmpty))) for (const id of plain) changed.set(id, ["place"]);
      else if (plain.length) throw new Error("the map is not saved");
      // All of them or none.
      if (drafts.length) {
        await data.saveAll(drafts).catch(async (error: unknown) => {
          if (plain.length) await map?.leavePlain(plain, !isEmpty);
          throw error;
        });
      }
      return this.closed ? undefined : [...changed].map(([id, parts]) => ({ id, parts }));
    } catch (error) {
      if (!this.closed) this.problem = wordsFor(error);
      return undefined;
    }
  }

  /** The rest of an answer that broke off. */
  async goOn(): Promise<void> {
    if (this.busy || !this.hasRest) return;
    this.goesOn = true;
    try {
      await this.send(GO_ON, undefined, true);
    } finally {
      this.goesOn = false;
    }
  }

  /** Gives back what `exchange` does. `ref` is something that the text is about. `given` is what
   * a page wrote into the box. */
  send(text: string, ref?: string, pressed = false, given = ""): Promise<string | undefined> {
    const { whichMap } = this;
    const chosen = whichMap?.labels.get(text.trim());
    // On the page of a map the changes go onto that one.
    const isForMap = !given && !this.goesOn && !this.desk.adds && !ref && !onMap.map && wantsMap(text);
    const { words: before = "", isPressed: wasPressed = false } = this.whichMap ?? {};
    this.whichMap = undefined;
    if (chosen) return this.afterButton(whichMap, () => this.exchange(text, pressed, given, (_, choice, desk, signal) => this.drawFor(before, undefined, choice, desk, signal, wasPressed, chosen)));
    if (isForMap && !wantsNew(text)) return this.exchange(text, pressed, given, (words, choice, desk, signal) => this.drawFor(words, words, choice, desk, signal, pressed));
    return this.exchange(text, pressed, given, async (words, choice, desk, signal) => {
      const old = new Set(this.drafts.all);
      desk.drawsAfter = isForMap;
      const messages = await this.converse(words, ref, choice, desk, signal).finally(() => (desk.drawsAfter = false));
      const scene = isForMap && !desk.waits ? this.drafts.all.findLast((one) => one.kind === "scene" && !old.has(one)) : undefined;
      if (!scene) return messages;
      // What was written stays, whatever becomes of the map.
      this.messages = messages;
      await this.drawFor(words, words, choice, desk, signal, pressed, scene.id).catch((error: unknown) => {
        if (!(error instanceof NotAnswered)) throw error;
        this.problem = `The scene is there, but not its map. ${error.message}`;
      });
      return messages;
    });
  }

  private async converse(words: string, ref: string | undefined, choice: Choice, desk: Desk, signal: AbortSignal): Promise<readonly ChatMessage[]> {
    const where = await desk.where(this.options.screen());
    const about = ref ? `, the message is about ref ${ref}` : "";
    // Its rules are long, so an AI without tools gets them only from the map.
    const map = this.plain && onMap.map?.canChange ? ", the person can ask for changes of it in the line “Say what to change” on the map, not here" : "";
    const kept = await desk.kept(choice.ref.service);
    const isChange = !desk.awaitsDraft && !this.goesOn && !desk.adds?.only && this.mayChange(words);
    const written = this.writtenOf(ref?.split(", ") ?? (isChange ? this.lastDrafted : []));
    const pages = desk.adds?.only ? await desk.readToFill(readerOf(choice.target)) : [];
    signal.throwIfAborted();
    if (desk.adds?.only && !pages.length) throw new NotAnswered(desk.waits ? WAITS : NOTHING_TO_FILL);
    const how = () => {
      if (this.goesOn) return `\n${REST_ONLY}\n${finishWith(desk.gaps, false, desk.asked, "")}`;
      if (desk.awaitsDraft) return `${DRAFT_FIRST}${/\b(?:my|me|I)\b/.test(words.replace(FOR_ME, "")) ? WHO_I_AM : ""}`;
      if (desk.adds) return desk.adds.isWho ? WHO_NOW : desk.adds.only ? `${desk.isPlacing ? "" : FILL_NOW}${desk.isTying ? TIE_NOW : ""}${desk.isDressing ? DRESS_NOW : ""}${desk.isPlacing ? PLACE_NOW : ""}` : ADD_NOW;
      return isChange ? CHANGE_NOW : "";
    };
    const asked: ChatMessage = {
      role: "user",
      content: `[${where}${kept && `, ${kept}`}${about}${map}${this.onlyAsks() ? WRITE_NOW : ""}]\n${written && `[${written}]\n`}${pages.map((one) => `[${one}]\n`).join("")}${words}${how()}`,
    };
    const answered = await this.answerTo([...this.messages, asked], choice, desk, signal);
    if (desk.leftOut && (!this.problem || this.problem === NO_CARD)) this.problem = desk.leftOut;
    // Only what was said stays. Each later request would carry the rest again, and small
    // models would do again what stood under it. `kept` says what became of the drafts.
    const answer = spoken(answered.slice(this.messages.length + 1)).filter(({ role }) => role === "assistant").map(({ content }) => content);
    return [
      ...this.messages,
      { role: "user", content: `[${where}${about}]\n${words}` },
      { role: "assistant", content: answer.join("\n\n") || ON_SCREEN },
    ];
  }

  /** The name on a button is told to no AI, also if nothing came of the press. */
  private isOnButton = false;
  private async afterButton(which: Talk["whichMap"], run: () => Promise<string | undefined>): Promise<string | undefined> {
    this.isOnButton = true;
    try {
      const back = await run();
      // It stands in the box again, for another AI.
      if (back !== undefined) this.whichMap = which;
      return back;
    } finally {
      this.isOnButton = false;
    }
  }

  /** The map that was drawn for a new scene and is not kept yet. */
  mapFor(scene: Draft): MapCard | undefined {
    return this.said.flatMap(({ maps }) => maps).findLast(({ map }) => map.of === scene.id && map.draft);
  }

  /** The person was asked for which one the map is, and what they had asked for. */
  private whichMap: { words: string; labels: ReadonlyMap<string, string>; isPressed: boolean } | undefined;

  /**
   * Draws a map for a scene or story from any page, on a card of its own. The app finds out
   * which one is meant, so no AI hears of the others. `said` is what the person
   * just wrote, unless it is a name that stood on a button.
   */
  private async drawFor(words: string, said: string | undefined, choice: Choice, desk: Desk, signal: AbortSignal, isPressed: boolean, id?: string): Promise<readonly ChatMessage[]> {
    await desk.where(this.options.screen());
    const all = await desk.placesForMap();
    signal.throwIfAborted();
    const those = id ? all.filter((one) => one.id === id) : meantBy(words, all);
    // The conversation hears nothing of the map, or of what the person has.
    const answered = said === undefined ? this.messages : [...this.messages, { role: "user", content: said } as ChatMessage, { role: "assistant", content: ON_SCREEN } as ChatMessage];
    const [place] = those;
    if (!place || those.length > 1) {
      const some = [...(those.length ? those : all.filter(({ isOpen, drafted }) => isOpen || drafted))].slice(0, MOST_TO_PICK);
      const labels = labelsFor(some);
      this.whichMap = { words, labels, isPressed };
      const more = those.length > some.length ? " There are more than fit here, so you can also write more of its name." : "";
      this.update(() => ({ text: place ? `Which one is the map for?${more}` : "Which scene or story is the map for? Write “a map for” and its name, or open it first.", answers: [...labels.keys()] }));
      return answered;
    }
    const there = this.said.flatMap(({ maps }) => maps).findLast(({ map }) => map.of === place.id);
    const card = there ?? (await MapCard.open(this.options.data, this.drafts, place, async () => {
      await this.things.ready();
      return desk.isPlayedByOthers(place.id);
    }));
    const isStale = () => signal.aborted || this.closed;
    if (!card || isStale()) {
      if (!there) card?.map.close();
      signal.throwIfAborted();
      throw new NotAnswered(card ? STOPPED : "It does not open, so there can be no map of it.");
    }
    try {
      const { map } = card;
      if (desk.isPlayedByOthers(map.of)) throw new NotAnswered(OTHERS_PLAY);
      if (there) await map.renew();
      if (map.unsure) throw new NotAnswered(NOT_OPEN);
      if (!map.canChange) throw new NotAnswered(place.what === "story" ? "The map of this story cannot be changed here. It may be turned off in its settings." : "This map cannot be changed now.");
      const may = async () => {
        const told = await desk.forCard(map, words, readerOf(choice.target), isPressed);
        signal.throwIfAborted();
        if (!told) throw new NotAnswered(desk.waits ? WAITS : card.waits ? "Another AI wrote this scene. Keep the scene first, then ask for its map." : `${choice.service} may not read this map.`);
        return told;
      };
      const { scene, careful, byOthers } = await may();
      const { found, isCut } = await this.drawWith({
        words,
        // Nothing is there yet, so all of it is drawn.
        whole: !map.isBegun && !map.draft,
        told: { map: map.tell(), places: map.tellPlaces(), scene },
        propose: (changes) => map.propose(changes, words, careful, byOthers),
        goOn: async () => void (await may()),
        choice,
        signal,
      });
      // Its card moves to where it was asked for, and never stands there twice.
      if (map.draft) {
        this.said = this.said.map((one) => ({ ...one, maps: one.maps.filter((other) => other !== card) }));
        this.show("maps", [card]);
      } else this.update(() => ({ text: found }));
      if (isCut) this.problem = "The AI stopped before it was done.";
      return answered;
    } finally {
      if (!this.said.some(({ maps }) => maps.includes(card))) card.map.close();
    }
  }

  /**
   * The person said on the open map what to change. One short request without the
   * conversation or tools, so that it costs little. The answer becomes a draft there.
   */
  askMap(text: string): Promise<string | undefined> {
    return this.exchange(text, false, "", async (words, choice, desk, signal) => {
      const service = readerOf(choice.target);
      const refused = () => {
        if (desk.unsure) return new NotAnswered(NOT_OPEN);
        return new NotAnswered(desk.waits ? WAITS : `${choice.service} may not read this map.`);
      };
      const map = await desk.mapInWords(service, words);
      signal.throwIfAborted();
      if (map === undefined) throw refused();
      const asked: ChatMessage = { role: "user", content: words };
      const { found, isCut } = await this.drawWith({
        words,
        whole: words === DRAW_PLACE,
        told: map,
        propose: (changes) => desk.proposeOnMap(changes),
        goOn: async () => {
          const mayGoOn = await desk.mayContinue(service);
          signal.throwIfAborted();
          if (!mayGoOn || desk.unsure) throw refused();
        },
        choice,
        signal,
      });
      this.update(() => ({ text: found }));
      if (isCut) this.problem = "The AI stopped before it was done.";
      return [...this.messages, asked, { role: "assistant", content: found }];
    });
  }

  /** Asks the AI for a map, or for changes of one, until something could be drawn. */
  private async drawWith({ words, whole, told: map, propose, goOn, choice, signal }: Drawing): Promise<{ found: string; isCut: boolean }> {
    const reply = Math.min(MOST_REPLY, Math.floor(contextOf(choice) / 4));
    const planning = (): ChatMessage[] => [
      { role: "system", content: planInstructions() },
      { role: "user", content: planRequest(map.places, words, map.scene) },
    ];
    let isPlan = whole || drawsWhole(words);
    let messages: ChatMessage[] = isPlan
      ? planning()
      : [
          { role: "system", content: mapInstructions() },
          { role: "user", content: mapRequest(map.map, words, map.scene) },
        ];
    for (let isLast = false; ; ) {
      const one = await this.oneReply(choice, { messages, params: { max_tokens: reply }, background: "form", context: choice.context_tokens }, signal, true);
      const { text, reason } = one;
      // Half of the changes would leave a map that nobody asked for.
      if (one.broke) throw one.broke.why;
      if (!text.trim()) throw new NotAnswered(one.thought && reason === "length" ? ONLY_THOUGHT : NO_WORDS);
      const isTurning = !isPlan && wantsPlan(text);
      const { said, changes } = readChanges(text);
      const { shown, problems, isThere }: Proposed = isTurning ? { shown: 0, problems: [] } : propose(changes ?? text);
      const isQuestion = !isTurning && !isPlan && changes === undefined && !shown;
      const isDone = isPlan && !!isThere && !shown;
      if (shown || isQuestion || isDone) {
        const found = isDone ? ALL_THERE : "Look at the map.";
        const answer = isQuestion ? text : [said, found].filter(Boolean).join("\n\n");
        return { found: answer, isCut: reason === "length" };
      }
      if (isLast && !isTurning) throw new NotAnswered(NOT_READ);
      // The answer can take a minute, and somebody may have joined the story meanwhile.
      await goOn();
      if (isTurning) {
        isPlan = true;
        messages = planning();
        continue;
      }
      isLast = true;
      const again = isPlan ? "Write the whole plan again, and nothing else." : "Write all changes again, between MAP and END.";
      messages.push({ role: "assistant", content: text }, { role: "user", content: `None of it could be done. ${problems.join(" ")} ${again}` });
    }
  }

  /** Asks. Gives the text back if its AI cannot work for now, so that another one can be
   * picked for it. */
  private async exchange(
    text: string,
    pressed: boolean,
    given: string,
    answer: (words: string, choice: Choice, desk: Desk, signal: AbortSignal) => Promise<readonly ChatMessage[]>,
  ): Promise<string | undefined> {
    const { choice } = this;
    const words = text.trim();
    if (!words || !choice || this.busy || this.closed) return;
    if (!this.isLoaded) {
      // What came before has to be there first, or this would take its place.
      this.busy = true;
      this.running = choice;
      this.waiting = { since: Date.now(), thinks: false, cards: 0 };
      await this.loaded;
      if (this.closed) return;
    }
    const stopper = new AbortController();
    this.stopper = stopper;
    this.busy = true;
    this.running = choice;
    this.problem = "";
    this.hasRest = false;
    this.left = undefined;
    this.waiting ??= { since: Date.now(), thinks: false, cards: 0 };
    const offered = this.answers.some((one) => offersToClear(one.text));
    this.add("person", words);
    this.add("assistant", "");
    const { desk } = this;
    const own = withoutLines(words, given);
    if (pressed) desk.press(words);
    else desk.begin(words, own);
    // Without tools there is no card at all.
    this.needsWords = offered && !this.plain && !desk.mayClear && (isPlainYes(own) || (pressed && wantsCleared(words)));
    try {
      const messages = await answer(words, choice, desk, stopper.signal);
      stopper.signal.throwIfAborted();
      this.messages = messages;
      if (desk.waits) this.problem ||= WAITS;
    } catch (error) {
      if (this.stopper !== stopper) return;
      if (stopper.signal.aborted) this.problem = STOPPED;
      else if (error instanceof NotAnswered) this.problem = error.message;
      else if (error instanceof AiError) {
        this.problem = explain(error);
        if (error.problem === "signed_out") this.options.onsignedout();
        if (lasts(error) && !this.hasShown()) {
          this.said = this.said.slice(0, -this.answers.length - 1);
          return words;
        }
      } else if (error instanceof LibraryError) {
        // It is thrown this far only if the session ended.
        this.problem = explainLibrary(error);
        this.options.onsignedout();
      } else throw error;
      // What the app suggested to add is there to press again, and only then nothing is replaced.
      this.hasRest = !desk.adds && !(error instanceof NotAnswered) && this.answers.some(({ drafts }) => drafts.length);
      this.messages = this.brokenOff();
    } finally {
      if (this.stopper === stopper) {
        this.stopper = undefined;
        this.busy = false;
        for (const draft of this.drafts.all) draft.writing = false;
        this.waiting = null;
        this.coming = [];
        this.running = undefined;
        this.said = this.said.filter(
          (one) => one.from === "person" || PARTS.some((part) => one[part].length > 0),
        );
      }
    }
  }

  /** The conversation with what is there of the last answer. The next request must not begin
   * with half an exchange, and still has to know what was asked for. What was read stays among
   * the desk's sources either way. */
  private brokenOff(): ChatMessage[] {
    if (this.isOnButton) return [...this.messages];
    const words = this.said.findLast(({ from }) => from === "person")?.text ?? "";
    const came = this.answers.flatMap(({ text }) => text || []);
    return [...this.messages, { role: "user", content: words }, { role: "assistant", content: [...came, BROKE_OFF].join("\n\n") }];
  }

  /** Shows what was whole in an answer that broke off. Only drafts: whatever else the AI
   * wanted was for the rest of its answer. */
  private async keepWhole({ text, calls }: Pick<Reply, "text" | "calls">, desk: Desk, service: ServiceRef): Promise<void> {
    desk.isOver = true;
    try {
      for (const call of calls) {
        // They started over meanwhile.
        if (desk !== this.desk || this.closed) return;
        if (call.name === "draft") await desk.run(call, service);
      }
      if (desk === this.desk) this.coming = [];
      const whole = calls.length ? undefined : withoutHalf(text);
      if (whole === undefined || desk !== this.desk || this.closed) return;
      this.update((one) => ({ text: one.text.replace(text.trim(), () => whole.trim()) }));
      await this.takeDrafts(whole, desk, service);
    } finally {
      desk.isOver = false;
    }
  }

  /** Goes on until the AI has said what it wants to. Returns the conversation. */
  private async answerTo(
    messages: readonly ChatMessage[],
    choice: Choice,
    desk: Desk,
    signal: AbortSignal,
  ): Promise<ChatMessage[]> {
    const service = readerOf(choice.target);
    const now = [...messages];
    if (!this.plain && !(await accepts(choice.target)).tools) this.withoutTools = choice.ref;
    /** Since the question, or since the person let it go on. */
    let spent = 0;
    let before = 0;
    let steps = 0;
    let more = 0;
    /** Calls with what they gave back. */
    const done = new Set<string>();
    let drafted = false;
    const keysOf = (gaps: readonly Gap[]) => gaps.map(({ key }) => key);
    /** Left out before. The person may want it so. */
    const old = this.goesOn ? [] : keysOf(desk.gaps);
    /** How often the AI was told to finish it. */
    const told = new Map<string, number>();
    /** Answers that ran out of room. */
    let cuts = 0;
    /** One of them broke off in the middle of a draft. */
    let wasHalf = false;
    /** It called something that puts a card or buttons there, or hears why not. */
    let tried = false;
    /** It was told once of the parts that it wanted to write without their text. */
    let saidBlind = false;
    /** It was told that there is no card for deleting. */
    let saidNoCard = false;
    /** What it wrote before it was told that nothing shows. */
    let spoken: string | undefined;
    const comesLast = ({ what }: Gap) => what === "events" || what === "known" || what === "outfit" || what === "ties";
    const isMissing = ({ what }: Gap) => what === "who" || what === "cast";
    /** What it may still be told to finish. Once, but small models draft one of the people of a
     * scene and stop, ask back who they are, or say that all is done. */
    const toFinish = (): Gap[] => {
      const gaps = desk.gaps.filter(({ key }) => !old.includes(key));
      /** They sometimes write other things instead, and somebody is left with nearly nothing. */
      const isBare = ({ what, name }: Gap) => what === "part" && gaps.filter((one) => one.what === "part" && one.name === name).length >= BARE;
      const open = gaps.filter((one) => (told.get(one.key) ?? 0) < (isMissing(one) || isBare(one) || one.what === "events" ? 2 : 1));
      // First the people. Together with them, a small model does only one of the two, and one
      // that does not even write them is asked no more.
      const people = open.filter((one) => !comesLast(one));
      if (people.length || gaps.some(isMissing)) return people;
      // Unless the person asked for it, that is worth no request of its own.
      return desk.speaksOfTies || open.some(({ what }) => what !== "ties") ? open : [];
    };
    /** Only what was asked for once already is still missing, beside whole people. */
    let isLeftOver = false;
    /** Steps that brought nothing new. */
    let circles = 0;
    for (;;) {
      const may = await desk.mayContinue(service);
      signal.throwIfAborted();
      if (!may) {
        throw new NotAnswered(
          desk.waits ? WAITS : `${choice.service} may not read what this conversation is about. Pick the AI you used before, or start over.`,
        );
      }
      const chat = this.request(now, choice);
      const next = sizeOf(chat.messages) + sizeOfTools(chat);
      if (steps && spent + next > MOST_TOKENS) {
        // Events or ties that did not come when they were asked for are not worth a question.
        if (isLeftOver) return now.slice(0, -1);
        before += spent;
        const goesOn = await this.askToGoOn(before);
        signal.throwIfAborted();
        if (!goesOn) {
          if (!this.hasShown()) throw new NotAnswered(STOPPED);
          return [...now, { role: "assistant", content: ON_SCREEN }];
        }
        [spent, steps, more] = [0, 0, 0];
        // What it may read can have changed while it waited.
        continue;
      }
      spent += next;
      steps++;
      let one: Reply;
      try {
        one = await this.oneReply(choice, chat, signal);
      } catch (error) {
        const refused = error instanceof AiError && error.problem === "no_tools";
        if (!refused || this.plain) throw error;
        this.withoutTools = choice.ref;
        continue;
      }
      const { text, calls, reason, broke } = one;
      if (broke) {
        await this.keepWhole({ text, calls: calls.slice(0, MOST_CALLS) }, desk, service);
        throw broke.why;
      }
      spent += sizeOf([{ role: "assistant", content: text, tool_calls: calls }]);
      const isCut = reason === "length";
      const missing = isCut ? CUT_OFF : reason === "other" ? NOT_READABLE : "";
      // It was told once to write one at a time, and a second one without an end costs as much.
      const isEndless = isCut && !!one.isHalf && wasHalf;
      if (isEndless && !calls.length) {
        if (!this.hasShown()) throw new NotAnswered(ENDLESS);
        this.problem = ENDLESS;
        return [...now, { role: "assistant", content: text || ON_SCREEN }];
      }
      wasHalf ||= isCut && !!one.isHalf;
      // What it was writing is lost, and a shorter answer fits.
      if (isCut && !calls.length && !this.plain && (one.isHalf || (!cuts && (text.trim() ? drafted || desk.awaitsDraft : !one.thought)))) {
        cuts++;
        now.push({ role: "assistant", content: text || ON_SCREEN }, { role: "user", content: CUT_OFF });
        continue;
      }
      if (!calls.length) {
        if (isToolAnswer(text)) {
          this.update((one) => ({ text: one.text.replace(text.trim(), "").trim() }));
          // Small models write one of those instead of filling in what is missing.
          if (this.hasShown() && !(drafted && toFinish().length)) return [...now, { role: "assistant", content: ON_SCREEN }];
        }
        // Small models stop after the scene, and ask who its people are.
        const all = drafted && !this.plain ? toFinish() : [];
        // All at once would not fit again.
        const gaps = cuts ? all.filter(({ what, name }) => what === all[0]!.what && name === all[0]!.name) : all;
        if (gaps.length) {
          const isAgain = gaps.some(({ key }) => told.has(key));
          isLeftOver = isAgain && gaps.every(comesLast);
          for (const { key } of gaps) told.set(key, (told.get(key) ?? 0) + 1);
          // It asked for what it can make up itself.
          if (gaps.some(({ what }) => what !== "age")) this.update((one) => ({ text: one.text.replace(text.trim(), "").trim() }));
          now.push({ role: "assistant", content: text || ON_SCREEN }, { role: "user", content: finishWith(gaps, isAgain, desk.asked, cuts ? this.writtenOf(gaps.map(({ name }) => name)) : "") });
          continue;
        }
        if (!this.plain && !saidBlind && desk.leftBlind) {
          saidBlind = true;
          // If it then only says that it drafted something, it hears that nothing shows.
          tried = this.answers.some(({ drafts, maps, clearings }) => drafts.length || maps.length || clearings.length);
          this.update((one) => ({ text: one.text.replace(text.trim(), () => "").trim() }));
          now.push({ role: "assistant", content: text || ON_SCREEN }, { role: "user", content: `[Still as it was: ${desk.leftBlind}. If their wish changes it, draft it now with its text before you, and keep everything else in it. If not, leave it, and say in one sentence what you drafted.]` });
          continue;
        }
        // A draft can be the whole answer.
        if (!text.trim() && this.hasShown()) return [...now, { role: "assistant", content: ON_SCREEN }];
        if (!text.trim() && one.thought && reason === "length") throw new NotAnswered(ONLY_THOUGHT);
        if (!text.trim() || isToolAnswer(text)) throw new NotAnswered(NO_WORDS);
        // Some that have tools write a draft in their answer all the same.
        const shown = this.answers.flatMap(({ drafts }) => drafts).length;
        if (this.plain || !drafted) await this.takeDrafts(text, desk, service);
        tried ||= this.answers.flatMap(({ drafts }) => drafts).length > shown;
        signal.throwIfAborted();
        // Others only say that they draft something, and the person looks for a card in vain.
        if (!this.plain && !isCut && !tried && this.wantsDraft(text, desk)) {
          if (spoken !== undefined) this.problem = NO_CARD;
          else {
            spoken = text.trim();
            this.update((one) => ({ text: one.text.replace(text.trim(), () => "").trim() }));
            now.push({ role: "assistant", content: text }, { role: "user", content: NOT_SHOWN });
            continue;
          }
        }
        if (!this.plain && !isCut && !tried && !saidNoCard && desk.lacksCard && SAYS_CARD.test(text) && !text.trim().endsWith("?")) {
          saidNoCard = true;
          this.update((one) => ({ text: one.text.replace(text.trim(), () => "").trim() }));
          now.push({ role: "assistant", content: text }, { role: "user", content: NO_CLEARING });
          continue;
        }
        // It may only have spoken of cards, and what it wrote then was the answer.
        if (spoken && !tried && !this.problem) this.update((one) => ({ text: `${spoken}\n\n${one.text}`.trim() }));
        this.update((one) => (this.answers.some(({ drafts }) => drafts.length) ? { text: withoutCodes(one.text) } : {}));
        if (reason === "length") this.problem = "The AI stopped before it was done.";
        return [...now, { role: "assistant", content: text }];
      }
      if (steps >= MOST_STEPS + more) throw new NotAnswered(TOO_LONG);
      if (calls.some(({ name }) => name === "draft")) more = Math.min(more + 1, MORE_STEPS);
      isLeftOver = false;
      now.push({ role: "assistant", content: text, tool_calls: calls });
      let isNew = false;
      let isDrafted = true;
      for (const [at, call] of calls.entries()) {
        const content = at < MOST_CALLS ? await desk.run(call, service) : NOT_RUN;
        if (signal.aborted) await this.keepWhole({ text: "", calls: calls.slice(at + 1, MOST_CALLS) }, desk, service);
        signal.throwIfAborted();
        const what = JSON.stringify([call.name, call.arguments, content]);
        // What it has read may have been left out since, to make room.
        const isAgain = done.has(what) && call.name !== "read";
        if (!isAgain) isNew = true;
        done.add(what);
        drafted ||= call.name === "draft";
        tried ||= !ONLY_READS.includes(call.name) && !(call.name === "close_menu" && !desk.hasDraftedClose);
        // Answers to press belong to a question.
        isDrafted &&= call.name === "offer" ? !!text.trim() && calls.length > 1 : desk.isWhole(call, content);
        now.push({ role: "tool", content: (isAgain ? AGAIN : content) + (missing && at === calls.length - 1 ? `\n${missing}` : ""), tool_call_id: call.id });
      }
      // What did not become a card after all.
      this.coming = [];
      if (isCut) cuts++;
      if (isEndless) {
        this.problem = ENDLESS;
        return [...now, { role: "assistant", content: ON_SCREEN }];
      }
      // Another request would bring one more sentence, and cost as much as the drafts.
      if (isDrafted && !missing && !desk.wantsMore()) {
        const gaps = toFinish();
        if (!gaps.length) return text.trim() ? now : [...now, { role: "assistant", content: ON_SCREEN }];
        // The tools say nothing of those, so they are asked about at once.
        if (gaps.every(comesLast)) {
          for (const { key } of gaps) told.set(key, (told.get(key) ?? 0) + 1);
          now.push({ role: "assistant", content: ON_SCREEN }, { role: "user", content: finishWith(gaps, false, desk.asked, "") });
          continue;
        }
      }
      circles = isNew ? 0 : circles + 1;
      if (circles === 2) {
        if (!this.hasShown()) throw new NotAnswered(TOO_LONG);
        // What it has shown by then is the answer.
        return [...now, { role: "assistant", content: ON_SCREEN }];
      }
    }
  }

  /** Whether the person waits for a card after this answer, which has none. */
  private wantsDraft(text: string, desk: Desk): boolean {
    const words = this.said.findLast(({ from }) => from === "person")?.text ?? "";
    // It may ask something first.
    if (text.trim().endsWith("?") && !claimsDraft(text)) return false;
    return desk.awaitsDraft || (!wantsTelling(words) && (!words.includes("?") || asksToMake(words)) && !desk.mayClear && saysDraft(text));
  }

  /** The last two answers were questions, and nothing is drafted. */
  private onlyAsks(): boolean {
    const last = this.messages.filter(({ role, content }) => role === "assistant" && content).slice(-2);
    return !this.drafts.all.length && last.length === 2 && last.every(({ content }) => content.trim().endsWith("?"));
  }

  /** Those of the last answer, the newest first. */
  private get lastDrafted(): string[] {
    const last = this.said.findLast(({ drafts }) => drafts.length)?.drafts ?? [];
    return last.filter((one) => one.fields.some(({ state }) => !state)).map(({ ref }) => ref).reverse();
  }

  private writtenOf(refs: readonly string[]): string {
    const { things, drafts } = this;
    const texts = refs.slice(0, MOST_WRITTEN).flatMap((ref) => {
      const draft = drafts.byRef(ref);
      const thing = draft?.exists ? things.get(draft.id) : undefined;
      // Somebody whom the person has hidden since is like nobody.
      return (thing && things.isSpoiler(thing) ? "" : drafts.written(ref, thing?.content)) || [];
    });
    return texts.join("\n\n");
  }

  /** Something is drafted, and the person did not ask a question. */
  private mayChange(words: string): boolean {
    return !words.includes("?") && this.drafts.all.some(({ fields }) => fields.some(({ state }) => !state));
  }

  private hasShown(): boolean {
    return this.answers.some((one) => PARTS.some((part) => one[part].length > 0));
  }

  /** The parts of a draft go into it, and what was said stays. */
  private async takeDrafts(text: string, desk: Desk, service: ServiceRef): Promise<void> {
    const asked = this.said.findLast(({ from }) => from === "person")?.text;
    const { said, drafts } = readDrafts(text, asked);
    let all = drafts.length > 0;
    for (const { kind, wanted } of drafts.slice(0, MOST_CALLS)) {
      all = (await desk.draftInWords(kind, wanted, service)) && all;
    }
    // One that could not be read stays on the screen as it was written.
    if (all && desk === this.desk) this.update(() => ({ text: said }));
  }

  /** Texts about the app for a model that cannot ask for them. */
  private topics(): readonly Topic[] {
    if (!this.plain) return [];
    return topicsFor(this.said.findLast(({ from }) => from === "person")?.text ?? "", this.options.screen().name);
  }

  /** What the AI had before it when it was asked last. */
  private before: readonly ChatMessage[] = [];
  /** By its beginning and its end, as a long text can come in several pages. */
  private sees(text: string): boolean {
    const plain = (one: string) => one.replace(/\\+[nrt"]/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
    const all = plain(this.before.map(({ content, tool_calls }) => content + (tool_calls ?? []).map((one) => one.arguments).join(" ")).join(" "));
    const wanted = plain(text);
    return all.includes(wanted.slice(0, 120)) && all.includes(wanted.slice(-120));
  }

  private request(messages: readonly ChatMessage[], { target, context_tokens }: Choice): Chat {
    const context = contextOf({ target, context_tokens });
    const reply = Math.min(MOST_REPLY, Math.floor(context / 4));
    const system: ChatMessage = { role: "system", content: instructions(this.plain, this.topics(), this.desk.givesNickname) };
    const tools = this.plain ? [] : [...this.desk.tools];
    const taken = sizeOf([system]) + sizeOfTools({ tools });
    const room = Math.min(MOST_ROOM, Math.floor(context * 0.9) - reply - taken);
    const said = shorten(this.plain ? spoken(messages) : messages, room);
    this.before = said;
    return {
      messages: [system, ...said],
      params: { max_tokens: reply },
      // Somebody waits, and each step would begin with thoughts of its own.
      background: "form",
      context: context - sizeOfTools({ tools }),
      ...(this.plain ? {} : { tools }),
    };
  }

  /** Throws only if nothing came, or if the AI refused: then nothing of it counts.
   * `draws`: it is an answer for the map, whose lines nobody should have to read. */
  private async oneReply(choice: Choice, chat: Chat, signal: AbortSignal, draws = false): Promise<Reply> {
    const reply: Reply = { text: "", calls: [], reason: "other", thought: false };
    let before: string | undefined;
    // `mayContinue` has just asked for everything that the conversation holds.
    const readers = [readerOf(choice.target)];
    try {
      for await (const event of stream(choice.target, chat, readers, signal)) {
        // Also after a stop, because it is whole.
        if (event.type === "tool_call") {
          const { type: _, ...call } = event;
          reply.calls.push(call);
          const cards = reply.calls.filter(({ name }) => name === "draft").length;
          const coming = signal.aborted || reply.calls.length > MOST_CALLS ? undefined : this.desk.comes(call, this.coming);
          if (coming) this.coming = [...this.coming, coming];
          if (this.waiting) this.waiting = { ...this.waiting, thinks: false, cards, isRead: cards > 0 && this.coming.length === cards };
          continue;
        }
        signal.throwIfAborted();
        if (event.type === "delta") {
          reply.text += event.text;
          if (!reply.text.trim()) continue;
          if (draws) {
            if (this.waiting && !this.waiting.draws) this.waiting = { ...this.waiting, thinks: false, draws };
            continue;
          }
          this.waitAnew();
          if (before === undefined) {
            this.goBelow("text");
            before = this.said.at(-1)?.text ?? "";
          }
          this.update(() => ({ text: [before, reply.text.trimStart()].filter(Boolean).join("\n\n") }));
        } else if (event.type === "reasoning") {
          reply.thought = true;
          if (this.waiting && !this.waiting.thinks) this.waiting = { ...this.waiting, thinks: true };
        } else if (event.type === "done") [reply.reason, reply.isHalf] = [event.reason, event.half_call ?? false];
      }
    } catch (why) {
      // It can have begun to refuse before the person pressed Stop.
      const isRefused = why instanceof AiError && why.problem === "refused";
      const isBroken = !isRefused && (signal.aborted || why instanceof AiError);
      if (!isBroken || !(reply.calls.length || reply.text.trim())) throw why;
      reply.broke = { why };
    }
    return reply;
  }

  /** The person has just seen or done something. */
  private waitAnew(): void {
    if (this.waiting) this.waiting = { since: Date.now(), thinks: false, cards: 0 };
  }

  private askPerson(question: Question): Promise<boolean> {
    const { choice, stopper } = this;
    if (!choice || !stopper || stopper.signal.aborted) return Promise.resolve(false);
    this.reply(false);
    return new Promise((resolve) => {
      this.answer = resolve;
      this.question = { ...question, choice };
    });
  }

  private askToGoOn(taken: number): Promise<boolean> {
    this.reply(false);
    return new Promise((resolve) => {
      this.answer = resolve;
      this.taken = taken;
    });
  }

  private add(from: Said["from"], text: string): void {
    this.said = [...this.said, { ...EMPTY, id: ++this.lastId, from, text }];
  }

  /** What was answered to the last thing that the person wrote. */
  private get answers(): readonly Said[] {
    return this.said.slice(this.said.findLastIndex(({ from }) => from === "person") + 1);
  }

  private unseen<P extends "found" | "published" | "links">(
    part: P,
    more: readonly Said[P][number][],
    keyOf: (one: Said[P][number]) => string,
  ): Said[P][number][] {
    const seen = new Set(this.answers.flatMap((one) => (one[part] as readonly Said[P][number][]).map(keyOf)));
    return more.filter((one) => !seen.has(keyOf(one)));
  }

  /** Puts something new under all that is there. */
  private show<P extends "found" | "published" | "drafts" | "clearings" | "maps" | "links">(part: P, more: readonly Said[P][number][]): void {
    if (!more.length) return;
    this.waitAnew();
    this.goBelow(part);
    this.update((one) => ({ [part]: [...one[part], ...more] }));
  }

  /** Begins another bubble if this part would not come last in the one that is there. */
  private goBelow(part: (typeof PARTS)[number]): void {
    const last = this.said.at(-1);
    if (last?.from !== "assistant") return;
    // What was found has two lists, and the first would push the second down.
    const after = PARTS.slice(PARTS.indexOf(part) + (part === "found" ? 0 : 1));
    if (!after.some((one) => last[one].length)) return;
    this.said = [...this.said.slice(0, -1), { ...last, answers: [] }];
    this.add("assistant", "");
    // They belong under the question, which comes after them.
    this.update(() => ({ answers: last.answers }));
  }

  /** Changes the answer that is being written. */
  private update(change: (now: Said) => Partial<Said>): void {
    const last = this.said.at(-1);
    if (last?.from !== "assistant") return;
    this.said = [...this.said.slice(0, -1), { ...last, ...change(last) }];
  }
}

/** With little room the question and the drafts are out of sight by then, so both are told again. */
function finishWith(gaps: readonly Gap[], isAgain: boolean, asked: string, written: string): string {
  const those = (what: Gap["what"]) => gaps.flatMap((one) => (one.what === what ? one.name : []));
  const [people, scenes, thin, ages] = [those("who"), those("cast"), [...new Set(those("part"))], those("age")];
  const parts = thin.map((ref) => `${gaps.find(({ name }) => name === ref)!.title}, ref ${ref} (${gaps.flatMap(({ name, part }) => (name === ref && part ? part : [])).join(", ")})`);
  const who = people.length && (people.every(isNobody) ? `Draft the ${people.length > 1 ? `${people.length} people` : "person"} of the scene now, each as a whole character with a real name that you think of.` : `Draft ${people.join(", ")} now, each as a whole character under that name. Whoever has no real name yet gets one.`);
  const cast = scenes.length && `Draft the people of ${scenes.join(", ")} now, each as a whole character with a real name, and then its cast with its ref.`;
  const names = those("name");
  const name = names.length && `Draft a real name for ${names.join(", ")}, each with its ref.`;
  const more = parts.length && `Draft what is missing with their refs: ${parts.join("; ")}. Each is a section of exactly that title, ${gaps.some(({ part }) => part === LINE) ? "but the line goes into line, one sentence on who they are that gives no secret away, " : ""}and example lines go into examples.`;
  const age = ages.length && `Draft an age for ${ages.join(", ")}, each with its ref and a number that fits the rest.`;
  const [events, known] = [gaps.filter(({ what }) => what === "events"), gaps.filter(({ what }) => what === "known")];
  const happens = events.length && `Draft ${events.map(({ name, title }) => `“${title}”, ref ${name},`).join(" and ")} again with only two sections, titled ${EVENT_TITLES}. ${HAPPENS} The text of each tells it in two or three sentences, with the thing itself in them and never only “something” or “a secret”.`;
  const stranger = known.length && `Only the narrator reads the events, and they bring in ${known.map(({ title }) => title).join(", ")}. If somebody in the scene knows them, draft that person's Profile again, whole, with that in it. If nobody does, draft nothing for it.`;
  const bare = gaps.filter(({ what }) => what === "outfit");
  const outfit = bare.length && `An outfit was asked for, and nobody has one under outfits yet. Whom it was meant for: ${bare.map(({ name, title }) => `${title}, ref ${name}`).join("; ")}. Draft only outfits with the ref of whoever fits.`;
  const apart = gaps.filter(({ what }) => what === "ties");
  const tied = apart.length && `Nobody says yet who the others are to them: ${apart.map(({ name, title }) => `${title}, ref ${name}`).join("; ")}. Draft only ties, with back, and one between two of them is enough. If they do not know each other, draft nothing for it.${isForNarrator(asked) ? " They want that only the narrator knows something. If that is who one of them is to another, this one tie gets knows narrator, and no other." : ""}`;
  const how = isAgain && (people.length || scenes.length) ? ' Call the draft tool with kind "character" for the first of them now, and then for the next.' : "";
  return `[The person asked: “${inBrackets([...asked].slice(0, MOST_ASKED).join(""))}”${written && `\n${written}`}\n${[who, name, cast, more, happens, stranger, outfit, tied, age].filter(Boolean).join(" ")} Make up the rest and ask nothing.${how}]`;
}

const sizeOfTools = ({ tools }: Pick<Chat, "tools">): number =>
  tools?.length ? sizeOf([{ role: "system", content: JSON.stringify(tools) }]) : 0;

interface Drawing {
  words: string;
  /** The whole place at once, and not changes of what is there. */
  whole: boolean;
  told: { map: string; places: string; scene: string };
  propose: (changes: string) => Proposed;
  /** Looks again whether the AI may be asked once more. Throws if not. */
  goOn: () => Promise<void>;
  choice: Choice;
  signal: AbortSignal;
}

interface Reply {
  text: string;
  calls: ToolCall[];
  reason: FinishReason;
  /** It sent thoughts, which the person does not see. */
  thought: boolean;
  /** It broke off in the middle of a tool call, which is not in `calls`. */
  isHalf?: boolean;
  /** It ended too early. What came whole by then is in it. */
  broke?: { why: unknown };
}

/** The person did that, so nobody has to be told. */
export const STOPPED = "Stopped.";
const NOT_OPEN =
  "Something that you changed in this story does not open. Look at the note in the story first.";
const NO_WORDS = "No words came back. Try again, or pick another AI.";
const ENDLESS = "The AI began a draft and did not come to its end, also when it was asked once more. Ask for a smaller part, or pick another AI.";
const ONLY_THOUGHT = "The AI thought for so long that no room was left for its answer. Ask for a smaller part, or pick another AI.";
const NOT_READ = "The AI did not answer in a way that can be drawn. Say it differently, or pick another AI.";
const TOO_LONG = `${NAME} stopped, because this took too many steps. Ask for a smaller part of it.`;

/** Ends an answer. The message is for the screen. */
class NotAnswered extends Error {}
