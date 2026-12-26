/**
 * Automatic memory of one open roleplay, with types. Load the WebAssembly
 * module first. Nothing here sends or stores anything.
 *
 * A round: `due`, `ask`, send the request, `answer`, then store the records that
 * changed. Check with `readers` that the service may read this roleplay before
 * sending.
 */
import { MemoryKeeper } from "../wasm/inn_wasm";
import { EngineError, answer, run } from "./call";
import type { ChosenMemory } from "./types/ChosenMemory";
import type { Comparable } from "./types/Comparable";
import type { Likeness } from "./types/Likeness";
import type { MapMemory } from "./types/MapMemory";
import type { MemoryAction } from "./types/MemoryAction";
import type { AnotherLook } from "./types/AnotherLook";
import type { MemoryAsked } from "./types/MemoryAsked";
import type { MemoryMessage } from "./types/MemoryMessage";
import type { MemoryOutcome } from "./types/MemoryOutcome";
import type { MemoryPiece } from "./types/MemoryPiece";
import type { MemoryQuestion } from "./types/MemoryQuestion";
import type { MemoryReader } from "./types/MemoryReader";
import type { MemorySettings } from "./types/MemorySettings";
import type { MemoryTouched } from "./types/MemoryTouched";
import type { Passage } from "./types/Passage";
import type { Remembering } from "./types/Remembering";
import type { ShownMemory } from "./types/ShownMemory";
import type { SkippedRound } from "./types/SkippedRound";

const json = JSON.stringify;
const newId = () => crypto.randomUUID();

export class RoleplayMemory {
  readonly #core = new MemoryKeeper();

  /**
   * Takes in stored records, at the start and when another device or tab saved
   * one. The order does not matter. Gives the places of those that cannot be
   * read. Tell the user, do not store or delete those, and hand their ids to
   * `setUnreadable`.
   */
  put(records: string[]): number[] {
    const unreadable: number[] = [];
    records.forEach((record, at) => {
      try {
        run(() => this.#core.put(record));
      } catch (error) {
        if (!(error instanceof EngineError)) throw error;
        unreadable.push(at);
      }
    });
    return unreadable;
  }

  /**
   * This stored record is damaged or cannot be read. `isNote` is false if it may be a
   * round. Until it can be read, no character is told the memory it belongs to, and that
   * memory can only be deleted.
   */
  setUnreadable(id: string, isNote: boolean): void {
    this.#core.setUnreadable(id, isNote);
  }

  /** Takes out records that another device or tab deleted. */
  takeOut(ids: string[]): void {
    for (const id of ids) this.#core.takeOut(id);
  }

  /** What to encrypt and store under this id. Do not read into it. */
  record(id: string): string | undefined {
    return run(() => this.#core.record(id));
  }

  /**
   * Sets the messages of the current branch from place `from` on. After a new
   * message, hand over only that one. After switching branch, all from the fork.
   * Someone missing from `present` never learns what a message says.
   * `personas` are the ids of all of the roleplay's. While they are at several
   * places, each place is read by itself.
   */
  setChat(from: number, messages: MemoryMessage[], personas: string[]): void {
    run(() => this.#core.setChat(from, json(messages), json(personas)));
  }

  /**
   * The messages to read now, from the first place up to but without the
   * second. `leftOut` is how many of the oldest no longer fit in the prompt.
   */
  due(settings: MemorySettings, leftOut: number): [from: number, to: number] | null {
    return answer(() => this.#core.due(json(settings), leftOut));
  }

  /**
   * Writes the request. `tries` is how many answers were unusable so far. Null
   * when there were too many: `skip` the last request, and tell the user. If `request.send` is
   * false there is nothing to send, so answer with "" at once.
   */
  ask(
    id: string,
    [from, to]: [from: number, to: number],
    pieces: MemoryPiece[],
    tokens: number,
    tries: number,
  ): MemoryAsked | null {
    return answer(() => this.#core.ask(id, from, to, json(pieces), tokens, tries));
  }

  /**
   * What to ask along with the next round, the most important first, in place of what
   * waited before. It never causes a request. The answers come with `answer`. One in free
   * words can repeat what only a part of those present heard: show it to the user only.
   */
  setQuestions(questions: MemoryQuestion[]): void {
    run(() => this.#core.setQuestions(json(questions)));
  }

  /**
   * The same for joining the oldest summaries. Null when there is nothing to
   * join. `stage` are the ids of the characters taking part now, and `memories`
   * is the room for memories in a character's prompt: what someone knows is
   * joined for them when it no longer fits. Each call asks for one summary, so
   * ask again after the answer. `apart` is what `leftOutOfEach` gives: what
   * two groups know is never joined.
   */
  askToCondense(
    id: string,
    stage: string[],
    apart: string[][],
    memories: number,
    tokens: number,
  ): MemoryAsked | null {
    return answer(() =>
      this.#core.askToCondense(id, json(stage), json(apart), memories, tokens),
    );
  }

  /**
   * Reads the AI's answer to the request with this id. Store the record with the
   * same id afterwards. Throws an `EngineError` if it is
   * unusable. Then nothing has changed.
   */
  answer(id: string, text: string, pieces: MemoryPiece[]): MemoryOutcome {
    this.#core.setTime(Date.now());
    return answer(() => this.#core.answer(id, text, json(pieces), newId));
  }

  /**
   * Goes past messages that no model would read, so that later ones are read.
   * It works only after the last try. Do not use it when the service could not
   * be reached. Store the record it names. `by` stands for the model.
   */
  skip(id: string, by: string): MemoryTouched {
    this.#core.setTime(Date.now());
    return answer(() => this.#core.skip(id, by));
  }

  /**
   * Rounds that are worth reading once more, the oldest first. With `by`, those that were
   * skipped and that this model has not tried yet: read them without asking. With null
   * also those whose memories may be out of date. These are for the user to ask for,
   * because what they deleted or undid there can come back.
   */
  worthAnotherLook(by: string | null): AnotherLook[] {
    return answer(() => this.#core.worthAnotherLook(by));
  }

  /**
   * Asks about one of those, as if nobody had read it. `id` is that of the new round.
   * After a good answer do `read_again` to the old one, so that the new one takes its
   * place, and say with `looked` which model it was. After a bad one do only that, to
   * the old one.
   */
  askAgain(id: string, old: string, pieces: MemoryPiece[], tokens: number): MemoryAsked | null {
    return answer(() => this.#core.askAgain(id, old, json(pieces), tokens));
  }

  /** Store the record it names. */
  looked(id: string, by: string): MemoryTouched {
    return answer(() => this.#core.looked(id, by));
  }

  /** What was skipped on this branch. */
  skipped(): SkippedRound[] {
    return answer(() => this.#core.skipped());
  }

  /** For `memories` of the prompt, most important first. */
  choose(wanted: Remembering, tokens: number): ChosenMemory[] {
    return answer(() => this.#core.choose(json(wanted), tokens));
  }

  /**
   * Old messages that fit the moment, word for word, oldest first. `alike` says
   * how close `comparable` texts are to what `asks` gives. It may be empty, and
   * may name what this reader must not see: the engine leaves that out.
   */
  recall(wanted: Remembering, alike: Likeness[], tokens: number): Passage[] {
    return answer(() => this.#core.recall(json(wanted), json(alike), tokens));
  }

  /** What `recall` would look for now. `leftOut` as in `Remembering`. */
  asks(reader: MemoryReader, leftOut: string[]): string[] {
    return answer(() => this.#core.asks(json(reader), json(leftOut)));
  }

  /**
   * What can be compared by meaning, newest last, from every group. Never put this
   * into a prompt.
   */
  comparable(): Comparable[] {
    return answer(() => this.#core.comparable());
  }

  /** Everything remembered on this branch, for the screen. */
  shown(): ShownMemory[] {
    return answer(() => this.#core.shown());
  }

  /** What somebody knows by heart, for the map as they know it. */
  knownTo(who: string): MapMemory[] {
    return answer(() => this.#core.knownTo(who));
  }

  /** Does what the user asks. Store and delete the records it names. */
  act(action: MemoryAction): MemoryTouched {
    this.#core.setTime(Date.now());
    return answer(() => this.#core.act(json(action), newId));
  }

  /** Lets go of the decrypted text. Call it on locking and on leaving. */
  close(): void {
    this.#core.free();
  }
}
