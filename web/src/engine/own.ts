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
import type { Leaving } from "./types/Leaving";
import type { OwnBefore } from "./types/OwnBefore";
import type { OwnEdit } from "./types/OwnEdit";
import type { OwnWrites } from "./types/OwnWrites";
import type { PiecesHere } from "./types/PiecesHere";
import type { Same } from "./types/Same";
import type { TreeStep } from "./types/TreeStep";
import type { WithOwn } from "./types/WithOwn";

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
