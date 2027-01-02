import type { MapPlace } from "../../protocol/MapPlace";
import type { Talk } from "./talk.svelte";

/** What became of the lines that an AI wrote. */
export interface Proposed {
  /** How many changes the person now sees as a draft. */
  shown: number;
  /** What could not be read or done, in words for the AI. Nothing hidden is ever named. */
  problems: string[];
  /** All that could be read stands on the map already. */
  isThere?: boolean;
}

/**
 * The map that is open. It holds only what the persona knows, also while the person
 * looks at hidden places, and no AI has a way to save: only the person's press does that.
 */
export interface OpenMap {
  /** The record that the map lies below: a story of the person's own, or a scene. */
  readonly of: string;
  readonly canChange: boolean;
  /** Something that the person changed in this story does not open, so nobody knows
   * what must not be told. No AI hears of the map until it does. */
  readonly unsure: boolean;
  /** An AI thought of some of the names, perhaps from something that it had read. */
  readonly isDrafted?: boolean;
  /** The map in words. */
  tell(): string;
  /** Only the names on it, for a plan of the whole place. */
  tellPlaces(): string;
  /** The places of which the persona knows more than the name. `id` is that of the piece,
   * and `isHere` whether it is on the map that is looked at. */
  written(): readonly { id: string; name: string; isHere: boolean }[];
  /** Draws a draft in place of the last one. `careful`: the AI read text by others, so
   * the person ticks each change instead of keeping all. `byOthers`: some of what it read may
   * be by somebody else, this map too, so what is kept of it marks the story or scene. */
  propose(lines: string, asked: string, careful: boolean, byOthers: boolean): Proposed;
  /** Places on the maps of which the persona knows a name and nobody wrote more, those that
   * matter most first. None while the person can't change the map. */
  undescribed(): readonly { place: MapPlace; name: string }[];
  /** The person's own press: nobody asks any more for a description of these places, which are
   * only names, or somebody does again. Whether that is saved. */
  leavePlain(places: MapPlace[], isPlain: boolean): Promise<boolean>;
}

/** What to say for the whole place at once, on a button. */
export const DRAW_PLACE = "Draw this place";

/** Where the page of a map and the assistant meet. */
class OnMap {
  map = $state.raw<OpenMap>();
  /** The person can write to the assistant on the map, so it must be there. */
  asking = $state(false);
  talk = $state.raw<Talk>();
}
export const onMap = new OnMap();
