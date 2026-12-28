import { startsOf } from "../../engine/ledger";
import type { Outfit } from "../../protocol/Outfit";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Voice } from "../../protocol/Voice";
import { same } from "../characters/story/merge";

/** `LEDGER_LIMITS.starts` in inn-protocol. */
const MOST_STARTS = 2000;

/**
 * The roleplay with the page of the Ledger that each of these brings along. It is
 * a copy, so changing the character later does not change the story. Somebody of
 * whom something is there already brings nothing. What the assistant drafted from
 * something private or from outside brings its mark too.
 */
export function withStarts(now: SavedRoleplay, joining: Iterable<Piece>): SavedRoleplay {
  const known = new Set(now.ledger.starts.map(({ whose }) => whose));
  let { drafted_from_private, drafted_from_outside } = now;
  const brought = [...joining].flatMap(({ id, voice, ...piece }) => {
    // A piece from before there were such pages has none.
    const own = voice?.ledger && !known.has(id) ? startsOf(id, voice.ledger) : [];
    if (own.length > 0) {
      drafted_from_private ||= piece.drafted_from_private;
      drafted_from_outside ||= piece.drafted_from_outside;
    }
    return own;
  });
  if (brought.length === 0) return now;
  const starts = [...now.ledger.starts, ...brought].slice(0, MOST_STARTS);
  return { ...now, ledger: { ...now.ledger, starts }, drafted_from_private, drafted_from_outside };
}

/**
 * The roleplay with what this character now begins with, in place of what they began with
 * `before`. If something else stands there, it was changed in the story, and stays.
 */
export function withOtherStarts(now: SavedRoleplay, before: Piece, after: Piece): SavedRoleplay {
  const from = (piece: Piece) => (piece.voice?.ledger ? startsOf(piece.id, piece.voice.ledger) : []);
  const isTheirs = ({ whose }: { whose: string }) => whose === before.id;
  const { starts } = now.ledger;
  if (same(from(before), from(after)) || !same(from(before), starts.filter(isTheirs))) return now;
  const others = starts.filter((one) => !isTheirs(one));
  return withStarts({ ...now, ledger: { ...now.ledger, starts: others } }, [after]);
}

/** What the engine takes for a piece without a voice, such as a new persona. */
const usualVoice: Voice = {
  called: "",
  openings: [],
  examples: "",
  talkativeness: 50,
  wordiness: "usual",
  playable: false,
  books: [],
  ledger: { lines: [], outfits: [] },
};

/** The character with this outfit, in place of the one with the same id. */
export function withOutfit(piece: Piece, outfit: Outfit): Piece {
  const voice = piece.voice ?? usualVoice;
  const ledger = voice.ledger ?? usualVoice.ledger;
  const at = ledger.outfits.findIndex(({ id }) => id === outfit.id);
  const outfits = at < 0 ? [...ledger.outfits, outfit] : ledger.outfits.with(at, outfit);
  return { ...piece, voice: { ...voice, ledger: { ...ledger, outfits } } };
}
