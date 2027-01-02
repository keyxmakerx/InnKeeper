/** What somebody wears in a story, saved as an outfit. No AI has a part in it. */
import type { Piece } from "../../protocol/Piece";
import { longestName } from "../../ui/ledger";
import { MOST_PIECES } from "../characters/starting";
import { Story } from "../chat/story.svelte";
import type { Data } from "../data";
import { NotApplied } from "./apply";
import { asStored, besideNow, type BesideField, clothesText, withBeside } from "./beside";

export interface Worn {
  id: string;
  /** What they are called in the story. */
  name: string;
  /** A name for the outfit, to begin with. */
  outfit: string;
  clothes: string;
  story: { id: string; name: string };
}

/** What the person made of it. */
export interface OutfitWish {
  /** Of the outfit, so that it can be taken out again. */
  id: string;
  name: string;
  clothes: string;
  /** With the character, for all stories. Otherwise only in this one. */
  everywhere: boolean;
}

/** They wear it there, so the place says which outfit it is. */
export const nameFor = (place: string): string => {
  const name = place.trim();
  return name && [...name].length <= longestName ? name : "Everyday";
};
export const wearing = (clothes: readonly { name: string; state: string }[]): string => clothesText(clothes.slice(0, MOST_PIECES));

const fieldOf = ({ id, name }: OutfitWish): BesideField => ({ what: "outfit", id, title: name.trim() });

/** An outfit leaves with no publication and no share, so one from a private story sets no
 * `drafted_from_private`: whoever publishes would be warned of what is not in there. If outfits
 * ever leave with something, that mark has to come along. `Things.mayGoTo` goes by it too, once
 * no story uses somebody: an outfit alone then asks no question, as the person read it and chose
 * every story. Keeper reads them later, so they
 * are marked if others may have written some of it. */
export async function saveOutfit(data: Data, worn: Worn, wish: OutfitWish, byOthers: boolean): Promise<void> {
  const field = fieldOf(wish);
  if (!field.title) throw new NotApplied("outfit_without_name");
  await change(data, worn, wish.everywhere, (now) => {
    if (now.voice?.ledger.outfits.some(({ id }) => id === wish.id)) return now;
    if (besideNow(now, field)) throw new NotApplied("has_outfit");
    const next = withBeside(now, field, wish.clothes);
    // An empty text would take one out.
    if (!next || !wish.clothes.trim()) throw new NotApplied("not_as_outfit");
    return { ...next, ...(byOthers ? { drafted_from_outside: true } : {}) };
  });
}

/** Takes it out again, unless it was changed since. */
export async function takeOutfit(data: Data, worn: Worn, wish: OutfitWish): Promise<void> {
  const field = fieldOf(wish);
  await change(data, worn, wish.everywhere, (now) => {
    const there = now.voice?.ledger.outfits.find(({ id }) => id === wish.id);
    if (!there) return now;
    if (there.name !== field.title || clothesText(there.pieces) !== asStored(field, wish.clothes)) throw new NotApplied("changed");
    return withBeside(now, field, "") ?? now;
  });
}

async function change(data: Data, { id, story: { id: of } }: Worn, everywhere: boolean, how: (now: Piece) => Piece): Promise<void> {
  const story = new Story(data, of);
  try {
    await story.open();
    if (story.state !== "open" || story.unsure || story.pieceHere(id)?.id !== id) throw new NotApplied("gone");
    await story.changeOutfits(id, how, everywhere);
  } finally {
    story.close();
  }
}
