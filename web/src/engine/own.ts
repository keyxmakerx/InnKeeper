/**
 * What a story keeps of its own of a character, a persona or lore, while the
 * original stays as it is. Load the WebAssembly module first. Nothing here stores
 * anything: save and remove what `addOwn` returns, all of it together.
 *
 * Whoever needs the pieces of a story takes them from `piecesHere`, and never looks
 * for versions themselves.
 */
import type { OwnPiece } from "../protocol/OwnPiece";
import type { Piece } from "../protocol/Piece";
import type { SavedMessage } from "../protocol/SavedMessage";
import type { ShortForm } from "../protocol/ShortForm";
import * as core from "../wasm/inn_wasm";
import { answer, run } from "./call";
import type { BranchStep } from "./types/BranchStep";
import type { LoreCheck } from "./types/LoreCheck";
import type { LorePair } from "./types/LorePair";
import type { Leaving } from "./types/Leaving";
import type { NewFact } from "./types/NewFact";
import type { OwnBefore } from "./types/OwnBefore";
import type { OwnEdit } from "./types/OwnEdit";
import type { OwnWrites } from "./types/OwnWrites";
import type { PairAnswer } from "./types/PairAnswer";
import type { PiecesHere } from "./types/PiecesHere";
import type { Same } from "./types/Same";
import type { ShortQuestion } from "./types/ShortQuestion";
import type { StaysQuestion } from "./types/StaysQuestion";
import type { Story } from "./types/Story";
import type { TreeStep } from "./types/TreeStep";
import type { WithOwn } from "./types/WithOwn";
import type { Writing } from "./types/Writing";

const json = JSON.stringify;

/** Fills in what an older record leaves out. */
export const openOwn = (saved: unknown): OwnPiece => answer(() => core.openOwn(json(saved)));

/** What to encrypt. Throws if something is too long or does not go together. */
export const saveOwn = (own: OwnPiece): OwnPiece => answer(() => core.saveOwn(json(own)));

export const stepOf = ({ id, revision, hidden }: SavedMessage): BranchStep => ({
  id,
  revision,
  hidden,
});
export const treeStepOf = (message: SavedMessage): TreeStep => ({
  ...stepOf(message),
  after: message.after,
});

/** The pieces of a story at the end of a branch. */
export const piecesHere = (story: WithOwn): PiecesHere =>
  answer(() => core.piecesHere(json(story)));

/** The messages as if each piece had always been the one it is. Only to read. */
export const messagesHere = (messages: SavedMessage[], same: Same[]): SavedMessage[] =>
  same.length === 0 ? messages : answer(() => core.messagesHere(json(messages), json(same)));

/** Whether these versions may be written, all as one change, and what goes for them. */
export const addOwn = (before: OwnBefore, versions: OwnPiece[]): OwnWrites =>
  answer(() => core.addOwn(json(before), json(versions)));

/** Takes back what an AI did in one change, or accepts it or brings it back. */
export const settleChange = (before: OwnBefore, change: string, holds: boolean): OwnWrites =>
  answer(() => core.settleChange(json(before), json(change), holds));

/**
 * The version that a person's change goes into, for `addOwn`. Null if the piece is
 * another one here: then that one is what they see and change.
 */
export const editOwn = (branch: BranchStep[], own: OwnPiece[], edit: OwnEdit): OwnPiece | null =>
  answer(() => core.editOwn(json(branch), json(own), json(edit)));

/** What a story keeps of originals before they are deleted. `now` is in milliseconds. */
export const keepOriginals = (before: OwnBefore, leaving: Leaving[], now: number): OwnWrites =>
  answer(() => core.keepOriginals(json(before), json(leaving), now));

/** Compare it with a version's `original` to see that the original has changed. */
export const printOf = (piece: Piece): string => run(() => core.printOf(json(piece)));

/**
 * The short form of a text as it is now. `section` is null for a memory. With `off`,
 * the person wants the whole text sent.
 */
export const shortForm = (
  own: OwnPiece[],
  piece: string,
  section: string | null,
  text: string,
): ShortForm | null =>
  answer(() => core.shortForm(json(own), json(piece), json(section), text));

/** For a short form's `of`. */
export const printOfText = (text: string): string => core.printOfText(text);

/**
 * Which changes to lore do not stand any more, because the memory behind them is gone or
 * somebody is in the story who does not know it. `facts` is all that memory holds.
 */
export const checkLore = (story: Story, own: OwnPiece[], facts: NewFact[]): LoreCheck[] =>
  answer(() => core.checkLore(json(story), json(own), json(facts)));

/**
 * Every version there is, without the lines from a memory that may not be read here,
 * whoever wrote the version. The pieces of a story are worked out from these. `facts` is
 * all that memory holds.
 */
export const loreThatStands = (story: Story, own: OwnPiece[], facts: NewFact[]): OwnPiece[] =>
  answer(() => core.loreThatStands(json(story), json(own), json(facts)));

/**
 * Which lore to ask about, because memory has just written down something that is about
 * the same. `story` holds the lore from `piecesHere`. Nothing is asked if the story has
 * tidying switched off.
 */
export const askAboutLore = (story: Story, own: OwnPiece[], facts: NewFact[]): LorePair[] =>
  answer(() => core.askAboutLore(json(story), json(own), json(facts)));

/**
 * What the answers change in the lore, for `addOwn`, each a change of its own. Those with
 * the state "waits" need the person's yes.
 */
export const loreSince = (
  story: Story,
  own: OwnPiece[],
  asked: LorePair[],
  answers: (PairAnswer | null)[],
  writing: Writing,
): OwnPiece[] =>
  answer(() =>
    core.loreSince(json(story), json(own), json(asked), json(answers), json(writing)),
  );

/**
 * The longest text in use that has no short form yet, to be asked of a model that writes.
 * Null if there is none, or if the story has tidying switched off.
 */
export const askForShort = (story: Story, own: OwnPiece[]): ShortQuestion | null =>
  answer(() => core.askForShort(json(story), json(own)));

/**
 * The short form to write, for `addOwn`. Null if the answer lost something or is no
 * shorter: then do not ask for the same text again while the story is open. `id` and
 * `change` are new ones, and `now` is in milliseconds.
 */
export const readShort = (
  story: Story,
  asked: ShortQuestion,
  written: string,
  id: string,
  change: string,
  now: number,
): OwnPiece | null =>
  answer(() => core.readShort(json(story), json(asked), written, json(id), json(change), now));

/**
 * What to ask a model that writes about an event that came some time and is over: whether
 * something is different for good. `story` holds the pieces from `piecesHere`. Null if there
 * is nothing to ask, such as when the person said no in it or has tidying or memory off.
 */
export const askWhatStays = (story: Story, event: string): StaysQuestion | null =>
  answer(() => core.askWhatStays(json(story), json(event)));

/**
 * What the answer would change, for `addOwn`. Each is a change of its own and waits for the
 * person's yes. Empty if the messages have changed since they were asked about, and null if
 * the answer can't be read.
 */
export const readWhatStays = (
  story: Story,
  own: OwnPiece[],
  asked: StaysQuestion,
  said: string,
  now: number,
): OwnPiece[] | null =>
  answer(() => core.readWhatStays(json(story), json(own), json(asked), said, now, () => crypto.randomUUID()));

/** The yes to such a change, or to have it back: only what it adds goes into the piece as it
 * is `here` now. Null if the change is none of those, and then it is for `settleChange`. */
export const takeWhatStays = (
  before: OwnBefore,
  branch: BranchStep[],
  change: string,
  here: Piece,
): OwnWrites | null =>
  answer(() => core.takeWhatStays(json(before), json(branch), json(change), json(here)));
