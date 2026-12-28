import { untrack } from "svelte";
import type { Accent } from "../../protocol/Accent";
import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
import type { ChatMessage } from "../../protocol/ChatMessage";
import type { FinishReason } from "../../protocol/FinishReason";
import type { ModelRef } from "../../protocol/ModelRef";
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
import type { Field } from "./apply";
import { ALL_THERE, Desk, type Found, type Link, type Question } from "./desk";
import { type Draft, Drafts } from "./drafts.svelte";
import { type Topic, topicsFor } from "./help";
import { shorten, sizeOf, spoken } from "./history";
import { instructions, mapInstructions, mapRequest, planInstructions, planRequest, wantsPlan } from "./instructions";
import { Clearing } from "./clearing.svelte";
import { apartFrom, loreApart } from "./joining";
import { forgetKept, heldBy, type KeptTalk, lately, readKept } from "./kept";
import { AGES, placeOf } from "./links";
import { NAME } from "./name";
import { DRAW_PLACE, onMap, type Proposed } from "./onmap.svelte";
import { isToolAnswer, readChanges, readDrafts, withoutCodes } from "./plain";
import { Published } from "./published";
import { find } from "./search";
import { type Thing, Things } from "./things";
import { Voicings } from "./voicing.svelte";
import type { Waiting } from "./waiting";
import { inBrackets, isPlainYes, offersToClear, wantsCleared, withoutLines } from "./words";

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
  /** Short answers to press. */
  answers: readonly string[];
}

const EMPTY = { found: [], published: [], links: [], drafts: [], clearings: [], answers: [] };

/** From the top of a bubble to its end. */
const PARTS = ["text", "found", "published", "drafts", "clearings", "links"] as const;

/** Requests for one thing the person wrote. */
const MOST_STEPS = 8;
const MOST_CALLS = 6;
/** All requests and answers for it together, in tokens. Then the person is asked. */
const MOST_TOKENS = 60_000;
/** What the conversation may take up, however much the model reads. */
const MOST_ROOM = 16_000;
const MOST_REPLY = 4_000;
/** Asked for once more, in the same words. */
const AGAIN = JSON.stringify({ problem: "You did exactly that already. Answer the person now." });
/** Small models go on asking, and forget what they heard. */
const WRITE_NOW = ", no draft yet: if they want something made, write it now with what you know";
/** It stands last, because small models lose it before the words. */
const DRAFT_FIRST = "\n[Write the draft now and make up what is missing, the name too. Ask nothing before it. For a scene, draft each of its people as a character as well. Everybody gets an age that fits their words: a young son is a child. If the words leave open whether somebody is a child, ask that beside the draft.]";
/** Small models ask how, instead of doing it. */
const CHANGE_NOW = "\n[If this changes a draft, draft that now with its ref, only what is different. Ask nothing first.]";
const ON_SCREEN = "It is on the screen.";
/** In place of the end of an answer. What was drafted by then stands in `Desk.kept`. */
const BROKE_OFF = "[This answer broke off here. What was drafted by then is on the screen.]";
const WAITS = `Everybody in this story has to agree first. ${ASKED}`;
/** What a model leaves unanswered must still be answered. */
const NOT_RUN = JSON.stringify({ problem: "Not done. That was too much at once." });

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
  /** Why the last answer did not come, in words. */
  problem = $state("");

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

  // For the screen, which shows more than the AI is told.
  placeOf = (thing: Pick<Thing, "id" | "collection">): string => placeOf(thing, this.options.has);
  /** Where a draft went: the page of the story, if it counts only there. */
  draftPlace = (draft: Draft): string =>
    draft.only && this.options.has("write") ? address.write(draft.only.id, draft.id) : this.placeOf(draft);
  get data(): Data {
    return this.options.data;
  }
  placeOfId(id: string): string | undefined {
    const thing = this.things.get(id);
    return thing && placeOf(thing, this.options.has);
  }
  beginPlace = (draft: Draft): string | undefined =>
    draft.collection === "scene" && this.options.has("begin") ? address.begin(draft.id) : undefined;
  kindOf = (thing: Thing): string => this.things.kindOf(thing);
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
    );
    this.desk = this.newDesk();
    this.unsubscribe = data.subscribe((changes) => {
      if (data.problem === "closed") return this.close();
      // The messages of a story say nothing about who is in it.
      if (changes.some(({ collection }) => collection !== "message")) this.changes++;
      const look = Promise.all([
        this.lookAt(changes.map(({ id }) => id)),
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
    const items = await Promise.all(heldBy(talk).map((one) => data.get(one)));
    if (items.some((one) => !one)) {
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

  /** All of it, as text. Undefined if it must not be kept. */
  private toKeep(): string | undefined {
    const desk = this.desk.toKeep();
    if (!desk) return undefined;
    const talk: Omit<KeptTalk, "at"> = {
      about: "keeper",
      form: 1,
      said: lately(this.said, MOST_KEPT, ({ text }) => text).map(({ from, text, drafts }) => ({ from, text, drafts: drafts.map(({ ref }) => ref) })),
      messages: lately(this.messages, MOST_KEPT, ({ content }) => content),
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

  async keep(): Promise<void> {
    clearTimeout(this.timer);
    const { data } = this.options;
    const run = async () => {
      if (this.closed || this.busy || !this.said.length || this.notKept) return;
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
      // They started over meanwhile.
      if (desk !== this.desk) return;
      if (!this.notKept && this.said.length) {
        this.notKept = "deleted";
        this.saving = this.saving.then(() => forgetKept(this.options.data)).catch(() => undefined);
      }
      desk.forget(id);
      const without = this.drafts.forget(id);
      if (without) this.said = this.said.map((one) => ({ ...one, drafts: one.drafts.filter((draft) => draft !== without) }));
    }
  }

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
        if (this.answers.some(({ drafts }) => drafts.includes(draft)) || this.isInSight(draft)) return;
        const without = ({ drafts }: Said) => drafts.filter((one) => one !== draft);
        this.said = this.said.map((one) => ({ ...one, drafts: without(one) }));
        this.show("drafts", [draft]);
      },
      showClearing: async (things, careful) => {
        const card = await Clearing.of(data, things, careful);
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
    this.said = [];
    this.messages = [];
    this.problem = "";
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
    await this.send(`You may read “${thing.name}” now.`, ref);
  }

  /** The person pressed an answer. The AI wrote it, so what they refused stays refused. */
  async press(answer: string): Promise<void> {
    await this.send(answer, undefined, true);
  }

  /** Gives back what `exchange` does. `ref` is something that the text is about. `given` is what
   * a page wrote into the box. */
  send(text: string, ref?: string, pressed = false, given = ""): Promise<string | undefined> {
    return this.exchange(text, pressed, given, async (words, choice, desk, signal) => {
      const where = await desk.where(this.options.screen());
      const about = ref ? `, the message is about ref ${ref}` : "";
      // Its rules are long, so an AI without tools gets them only from the map.
      const map = this.plain && onMap.map?.canChange ? ", the person can ask for changes of it in the line “Say what to change” on the map, not here" : "";
      const kept = await desk.kept(choice.ref.service);
      const asked: ChatMessage = {
        role: "user",
        content: `[${where}${kept && `, ${kept}`}${about}${map}${this.onlyAsks() ? WRITE_NOW : ""}]\n${words}${desk.awaitsDraft ? DRAFT_FIRST : this.mayChange(words) ? CHANGE_NOW : ""}`,
      };
      const answered = await this.answerTo([...this.messages, asked], choice, desk, signal);
      // Only what was said stays. Each later request would carry the rest again, and small
      // models would do again what stood under it. `kept` says what became of the drafts.
      const answer = spoken(answered.slice(this.messages.length + 1)).filter(({ role }) => role === "assistant").map(({ content }) => content);
      return [
        ...this.messages,
        { role: "user", content: `[${where}${about}]\n${words}` },
        { role: "assistant", content: answer.join("\n\n") || ON_SCREEN },
      ];
    });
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
      const map = await desk.mapInWords(service);
      signal.throwIfAborted();
      if (map === undefined) throw refused();
      const reply = Math.min(MOST_REPLY, Math.floor(contextOf(choice) / 4));
      const planning = (): ChatMessage[] => [
        { role: "system", content: planInstructions() },
        { role: "user", content: planRequest(map.places, words, map.scene) },
      ];
      let isPlan = words === DRAW_PLACE;
      let messages: ChatMessage[] = isPlan
        ? planning()
        : [
            { role: "system", content: mapInstructions() },
            { role: "user", content: mapRequest(map.map, words, map.scene) },
          ];
      const asked: ChatMessage = { role: "user", content: words };
      for (let isLast = false; ; ) {
        const one = await this.oneReply(choice, { messages, params: { max_tokens: reply }, background: "form", context: choice.context_tokens }, signal);
        const { text, reason } = one;
        if (!text.trim()) throw new NotAnswered(one.thought && reason === "length" ? ONLY_THOUGHT : NO_WORDS);
        const isTurning = !isPlan && wantsPlan(text);
        const { said, changes } = readChanges(text);
        const { shown, problems, isThere }: Proposed = isTurning ? { shown: 0, problems: [] } : desk.proposeOnMap(changes ?? text);
        const isQuestion = !isTurning && !isPlan && changes === undefined && !shown;
        const isDone = isPlan && !!isThere && !shown;
        if (shown || isQuestion || isDone) {
          const found = isDone ? ALL_THERE : "Look at the map.";
          const answer = isQuestion ? text : [said, found].filter(Boolean).join("\n\n");
          this.update(() => ({ text: answer }));
          if (reason === "length") this.problem = "The AI stopped before it was done.";
          return [...this.messages, asked, { role: "assistant", content: answer }];
        }
        if (isLast && !isTurning) throw new NotAnswered(NOT_READ);
        // The answer can take a minute, and somebody may have joined the story meanwhile.
        const mayGoOn = await desk.mayContinue(service);
        signal.throwIfAborted();
        if (!mayGoOn || desk.unsure) throw refused();
        this.update(() => ({ text: "" }));
        if (isTurning) {
          isPlan = true;
          messages = planning();
          continue;
        }
        isLast = true;
        const again = isPlan ? "Write the whole plan again, and nothing else." : "Write all changes again, between MAP and END.";
        messages.push({ role: "assistant", content: text }, { role: "user", content: `None of it could be done. ${problems.join(" ")} ${again}` });
      }
    });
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
      this.waiting = { since: Date.now(), thinks: false };
      await this.loaded;
      if (this.closed) return;
    }
    const stopper = new AbortController();
    this.stopper = stopper;
    this.busy = true;
    this.running = choice;
    this.problem = "";
    this.waiting ??= { since: Date.now(), thinks: false };
    const offered = this.answers.some((one) => offersToClear(one.text));
    this.add("person", words);
    this.add("assistant", "");
    const { desk } = this;
    const own = withoutLines(words, given);
    if (!pressed) desk.begin(words, own);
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
      // The next request must not begin with half an exchange, and still has to know what
      // was asked for. What was read stays among the desk's sources either way.
      const came = this.answers.flatMap(({ text }) => text || []);
      this.messages = [...this.messages, { role: "user", content: words }, { role: "assistant", content: [...came, BROKE_OFF].join("\n\n") }];
    } finally {
      if (this.stopper === stopper) {
        this.stopper = undefined;
        this.busy = false;
        for (const draft of this.drafts.all) draft.writing = false;
        this.waiting = null;
        this.running = undefined;
        this.said = this.said.filter(
          (one) => one.from === "person" || PARTS.some((part) => one[part].length > 0),
        );
      }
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
    /** Calls with what they gave back. */
    const done = new Set<string>();
    let drafted = false;
    /** What the AI has been told to finish, or left out before. */
    let known = [...desk.missing, ...desk.ageless];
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
        before += spent;
        const goesOn = await this.askToGoOn(before);
        signal.throwIfAborted();
        if (!goesOn) {
          if (!this.hasShown()) throw new NotAnswered(STOPPED);
          return [...now, { role: "assistant", content: ON_SCREEN }];
        }
        [spent, steps] = [0, 0];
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
      const { text, calls, reason } = one;
      spent += sizeOf([{ role: "assistant", content: text, tool_calls: calls }]);
      if (!calls.length) {
        if (isToolAnswer(text)) {
          this.update((one) => ({ text: one.text.replace(text.trim(), "").trim() }));
          if (this.hasShown()) return [...now, { role: "assistant", content: ON_SCREEN }];
        }
        // Small models stop after the scene, and ask who its people are.
        const [people, ages] = [desk.missing, desk.ageless].map((all) => all.filter((one) => !known.includes(one))) as [string[], string[]];
        if (drafted && !this.plain && (people.length || ages.length)) {
          known = [...desk.missing, ...desk.ageless];
          // It asked for what it can make up itself.
          if (people.length) this.update((one) => ({ text: one.text.replace(text.trim(), "").trim() }));
          now.push({ role: "assistant", content: text || ON_SCREEN }, { role: "user", content: finishWith(people, ages) });
          continue;
        }
        // A draft can be the whole answer.
        if (!text.trim() && this.hasShown()) return [...now, { role: "assistant", content: ON_SCREEN }];
        if (!text.trim() && one.thought && reason === "length") throw new NotAnswered(ONLY_THOUGHT);
        if (!text.trim() || isToolAnswer(text)) throw new NotAnswered(NO_WORDS);
        // Some that have tools write a draft in their answer all the same.
        if (this.plain || !drafted) await this.takeDrafts(text, desk, service);
        signal.throwIfAborted();
        this.update((one) => (this.answers.some(({ drafts }) => drafts.length) ? { text: withoutCodes(one.text) } : {}));
        if (reason === "length") this.problem = "The AI stopped before it was done.";
        return [...now, { role: "assistant", content: text }];
      }
      if (steps >= MOST_STEPS) throw new NotAnswered(TOO_LONG);
      now.push({ role: "assistant", content: text, tool_calls: calls });
      let isNew = false;
      let isDrafted = true;
      for (const [at, call] of calls.entries()) {
        const content = at < MOST_CALLS ? await desk.run(call, service) : NOT_RUN;
        signal.throwIfAborted();
        const what = JSON.stringify([call.name, call.arguments, content]);
        // What it has read may have been left out since, to make room.
        const isAgain = done.has(what) && call.name !== "read";
        if (!isAgain) isNew = true;
        done.add(what);
        drafted ||= call.name === "draft";
        // Answers to press belong to a question.
        isDrafted &&= call.name === "offer" ? !!text.trim() && calls.length > 1 : desk.isWhole(call, content);
        now.push({ role: "tool", content: isAgain ? AGAIN : content, tool_call_id: call.id });
      }
      // Another request would bring one more sentence, and cost as much as the drafts.
      if (isDrafted && !desk.wantsMore() && desk.ageless.every((one) => known.includes(one))) return text.trim() ? now : [...now, { role: "assistant", content: ON_SCREEN }];
      circles = isNew ? 0 : circles + 1;
      if (circles === 2) {
        if (!this.hasShown()) throw new NotAnswered(TOO_LONG);
        // What it has shown by then is the answer.
        return [...now, { role: "assistant", content: ON_SCREEN }];
      }
    }
  }

  /** The last two answers were questions, and nothing is drafted. */
  private onlyAsks(): boolean {
    const last = this.messages.filter(({ role, content }) => role === "assistant" && content).slice(-2);
    return !this.drafts.all.length && last.length === 2 && last.every(({ content }) => content.trim().endsWith("?"));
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

  private request(messages: readonly ChatMessage[], { target, context_tokens }: Choice): Chat {
    const context = contextOf({ target, context_tokens });
    const reply = Math.min(MOST_REPLY, Math.floor(context / 4));
    const system: ChatMessage = { role: "system", content: instructions(this.plain, this.topics()) };
    const tools = this.plain ? [] : [...this.desk.tools];
    const taken = sizeOf([system]) + sizeOfTools({ tools });
    const room = Math.min(MOST_ROOM, Math.floor(context * 0.9) - reply - taken);
    const said = this.plain ? spoken(messages) : messages;
    return {
      messages: [system, ...shorten(said, room)],
      params: { max_tokens: reply },
      // Somebody waits, and each step would begin with thoughts of its own.
      background: "form",
      context: context - sizeOfTools({ tools }),
      ...(this.plain ? {} : { tools }),
    };
  }

  private async oneReply(choice: Choice, chat: Chat, signal: AbortSignal): Promise<Reply> {
    const reply: Reply = { text: "", calls: [], reason: "other", thought: false };
    let before: string | undefined;
    // `mayContinue` has just asked for everything that the conversation holds.
    const readers = [readerOf(choice.target)];
    for await (const event of stream(choice.target, chat, readers, signal)) {
      signal.throwIfAborted();
      if (event.type === "delta") {
        reply.text += event.text;
        if (!reply.text.trim()) continue;
        this.waitAnew();
        if (before === undefined) {
          this.goBelow("text");
          before = this.said.at(-1)?.text ?? "";
        }
        this.update(() => ({ text: [before, reply.text.trimStart()].filter(Boolean).join("\n\n") }));
      } else if (event.type === "reasoning") {
        reply.thought = true;
        if (this.waiting && !this.waiting.thinks) this.waiting = { ...this.waiting, thinks: true };
      } else if (event.type === "tool_call") {
        const { type: _, ...call } = event;
        reply.calls.push(call);
      } else if (event.type === "done") reply.reason = event.reason;
    }
    return reply;
  }

  /** The person has just seen or done something. */
  private waitAnew(): void {
    if (this.waiting) this.waiting = { since: Date.now(), thinks: false };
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
  private show<P extends "found" | "published" | "drafts" | "clearings" | "links">(part: P, more: readonly Said[P][number][]): void {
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

/** `ages` are the refs of those who still need one. */
function finishWith(people: readonly string[], ages: readonly string[]): string {
  const who = people.length && `Draft ${people.map(inBrackets).join(", ")} now, each as a character under that name, with an age. Whoever has no real name yet gets one.`;
  const age = ages.length && `Draft an age for ${ages.join(", ")}, each with its ref and a number that fits the rest.`;
  return `[${[who, age].filter(Boolean).join(" ")} Make up the rest and ask nothing.]`;
}

const sizeOfTools = ({ tools }: Pick<Chat, "tools">): number =>
  tools?.length ? sizeOf([{ role: "system", content: JSON.stringify(tools) }]) : 0;

interface Reply {
  text: string;
  calls: ToolCall[];
  reason: FinishReason;
  /** It sent thoughts, which the person does not see. */
  thought: boolean;
}

/** The person did that, so nobody has to be told. */
export const STOPPED = "Stopped.";
const NOT_OPEN =
  "Something that you changed in this story does not open. Look at the note in the story first.";
const NO_WORDS = "No words came back. Try again, or pick another AI.";
const ONLY_THOUGHT = "The AI thought for so long that no room was left for its answer. Ask for a smaller part, or pick another AI.";
const NOT_READ = "The AI did not answer in a way that can be drawn. Say it differently, or pick another AI.";
const TOO_LONG = `${NAME} stopped, because this took too many steps. Ask for a smaller part of it.`;

/** Ends an answer. The message is for the screen. */
class NotAnswered extends Error {}
