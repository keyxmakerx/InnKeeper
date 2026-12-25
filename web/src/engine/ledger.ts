/**
 * The Ledger of one open roleplay: what is true of each character right now.
 * Load the WebAssembly module first. Nothing here sends or stores anything.
 *
 * After a round: `due`, `ask`, send the request, `answer`, store the notes, and
 * again until nothing is due. Check with `readers` that the user has allowed the
 * service to read this roleplay before sending.
 */
import type { LedgerChange } from "../protocol/LedgerChange";
import type { LedgerLine } from "../protocol/LedgerLine";
import type { LedgerSettings } from "../protocol/LedgerSettings";
import type { LedgerStart } from "../protocol/LedgerStart";
import type { LedgerValue } from "../protocol/LedgerValue";
import type { SavedMessage } from "../protocol/SavedMessage";
import type { Worn } from "../protocol/Worn";
import { LedgerKeeper } from "../wasm/inn_wasm";
import { answer, run } from "./call";
import type { LedgerDue } from "./types/LedgerDue";
import type { LedgerMap } from "./types/LedgerMap";
import type { LedgerMessage } from "./types/LedgerMessage";
import type { LedgerPage } from "./types/LedgerPage";
import type { LedgerPerson } from "./types/LedgerPerson";
import type { LedgerReader } from "./types/LedgerReader";
import type { LedgerRequest } from "./types/LedgerRequest";
import type { Mood } from "./types/Mood";
import type { Noted } from "./types/Noted";

const json = JSON.stringify;

/** What the Ledger needs of a stored message. */
export function forLedger(message: SavedMessage): LedgerMessage {
  const { from } = message;
  let speaker: string | null = null;
  if (typeof from !== "string") speaker = "persona" in from ? from.persona : from.character;
  return {
    id: message.id,
    revision: message.revision,
    speaker,
    text: message.text,
    by_ai: typeof from === "string" || !("persona" in from),
    hidden: message.hidden,
    out_of_character: message.out_of_character !== null || from === "outside",
    present: message.present,
    stamp: message.stamp?.stamp ?? null,
    notes: message.ledger,
  };
}

/**
 * What a character or persona brings into a story. Add it to `starts` of the
 * roleplay's Ledger when they join the cast, unless something of theirs is there.
 */
export function startsOf(whose: string, { lines }: LedgerStart): LedgerChange[] {
  return lines.map(({ line, now, secret }) => ({ whose, line, now, secret, by_hand: true }));
}

export class RoleplayLedger {
  readonly #core: LedgerKeeper;

  constructor(settings: LedgerSettings) {
    this.#core = run(() => new LedgerKeeper(json(settings)));
  }

  setSettings(settings: LedgerSettings): void {
    run(() => this.#core.setSettings(json(settings)));
  }

  /**
   * With it, `tell` says how far somebody is on the way, the same as the map does.
   * Null for a story without a map. Call it again when a map or a place changes.
   */
  setMap(map: LedgerMap | null): void {
    run(() => this.#core.setMap(json(map)));
  }

  /**
   * Sets the messages of the current branch from place `from` on. After a new
   * message, hand over only that one. After an edit or a switch of branch, all
   * from there. Notes that `answer` and `write` return are known here already.
   */
  setChat(from: number, messages: LedgerMessage[]): void {
    run(() => this.#core.setChat(from, json(messages)));
  }

  /** What `reader` knows of someone. For the user's own screen, "narrator". */
  page(whose: string, reader: LedgerReader): LedgerPage {
    return answer(() => this.#core.page(json(whose), json(reader)));
  }

  /**
   * What to store as `seen` in the settings when the user closes the Ledger, so
   * that `page` marks what changes from then on.
   */
  seenNow(): string | null {
    return answer(() => this.#core.seenNow());
  }

  /**
   * The messages to read now, or null if fewer than `atLeast` wait. `from` is 0, or after a
   * failed answer the end of what it covered.
   */
  due(from: number, atLeast: number): LedgerDue | null {
    return answer(() => this.#core.due(from, atLeast));
  }

  /** Whether somebody came or left, or the place changed, in what waits. Then do not
   * wait for more messages. */
  hasMoved(from: number): boolean {
    return run(() => this.#core.hasMoved(from));
  }

  /**
   * Writes the request, with at most `tokens` in it. `people` are all characters
   * and personas of the roleplay. Null if there is nothing to ask.
   */
  ask(due: LedgerDue, people: LedgerPerson[], tokens: number): LedgerRequest | null {
    return answer(() => this.#core.ask(json(due), json(people), tokens));
  }

  /**
   * Reads the answer to the last request. Store each of the notes in its message.
   * Throws an `EngineError` if the answer is unusable. Then nothing has changed.
   */
  answer(text: string): Noted[] {
    return answer(() => this.#core.answer(text));
  }

  /**
   * The user writes a line, or ends it with null. A number, such as health, is
   * `{ now, most }`: after that the AI only says how much more or less. Store each of the notes in its
   * message, in one batch. Empty if there is no message yet to hold them. Without `secret` the line stays as secret as it
   * is. False opens a secret one to those who are there, so pass it only when the
   * user says so. To remove or lock a line,
   * change the settings.
   */
  write(whose: string, line: LedgerLine, now: LedgerValue | null, secret?: boolean): Noted[] {
    return answer(() => this.#core.write(json(whose), json(line), json(now), secret));
  }

  /**
   * The user puts an outfit on somebody. What else they wear comes off, except
   * what is secret. Store the notes as after `write`.
   */
  wear(whose: string, outfit: readonly Worn[]): Noted[] {
    return answer(() => this.#core.wear(json(whose), json(outfit)));
  }

  /**
   * The lines for a prompt, one for each person, just before the newest message.
   * A tenth of the prompt is enough for `tokens`. `leftOut` is what the function of
   * that name gives: nothing that was noted in those messages is told.
   */
  tell(
    reader: LedgerReader,
    stage: string[],
    people: LedgerPerson[],
    leftOut: string[],
    tokens: number,
  ): string[] {
    return answer(() =>
      this.#core.tell(json(reader), json(stage), json(people), json(leftOut), tokens),
    );
  }

  /**
   * How `people` feel, for `moods` of a scene. One that is some messages old is not in it.
   * `leftOut` as for `tell`.
   */
  moods(people: string[], leftOut: string[]): Mood[] {
    return answer(() => this.#core.moods(json(people), json(leftOut)));
  }

  /** Lets go of the decrypted text. Call it on locking and on leaving. */
  close(): void {
    this.#core.free();
  }
}
