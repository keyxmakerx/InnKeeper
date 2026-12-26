import type { Speaker } from "../../src/ui/cast";
import type { Garment, LedgerLine, LedgerPage } from "../../src/ui/ledger";

/** What everyone in the made-up inn is doing and wearing. */
const about: Record<string, { doing: string; feeling?: string; wears: string[]; more?: LedgerLine[] }> = {
  wren: { doing: "Adding up the bar bill", feeling: "Amused, and pretending not to be", wears: ["Green wool dress", "Linen apron", "Red shawl: over the chair", "Boots"] },
  ivo: { doing: "Turning a glass on the bar", feeling: "Curious about the stranger", wears: ["White shirt", "Black waistcoat", "Long coat: off", "Silver ring", "Thin knife: up his sleeve"] },
  ottoline: { doing: "Counting her buttons", feeling: "Patient", wears: ["Purple gown", "Lace gloves: torn", "Travelling cloak: open"], more: [{ id: "carries", name: "Carries", text: "A tin of forty-one buttons" }] },
  tam: { doing: "Drying off by the fire", wears: ["Brown cloak: soaked", "Work shirt", "Riding boots: off"], more: [{ id: "hand", name: "Left hand", text: "Cut, wrapped in a cloth" }] },
  sefa: { doing: "Writing everything down", wears: ["Blue robe", "Ink-stained cuffs"] },
  halden: { doing: "Filling his pipe", wears: ["Mail shirt", "Fur collar: open"] },
  brannoc: { doing: "Glaring at the staircase", wears: ["Leather apron", "Rolled-up shirt"] },
  rook: { doing: "Watching the door", feeling: "Sure that someone was followed", wears: ["Captain’s coat", "Hat: off"] },
  ilse: { doing: "Listening at the wall", wears: ["Hooded jacket", "Soft shoes"] },
  grum: { doing: "Eating", wears: ["Patched vest: torn"] },
  corin: { doing: "Sharpening nothing in particular", wears: ["Brown cloak", "Sword belt"] },
  maren: { doing: "Tuning her lute", wears: ["Velvet jacket", "Scarf"] },
  pell: { doing: "Bringing in the horses", wears: ["Oilskin coat: buttoned to the chin", "Straw hat"] },
};
const pieces = (wears: string[]): Garment[] =>
  wears.map((one, index) => {
    const [name, state = "worn"] = one.split(": ");
    return { id: `piece-${index}`, name: name!, state, ...(name === "Thin knife" ? { secret: true } : {}) };
  });

const gone: [string, string][] = [["14 messages ago", "The stable"], ["1 day ago in the story", "The bridge"]];

export function pages(here: readonly Speaker[], away: readonly Speaker[], place: string): LedgerPage[] {
  const page = (who: Speaker): LedgerPage => {
    const { doing, feeling, wears, more = [] } = about[who.id] ?? { doing: "Waiting out the storm", wears: ["Travelling clothes"] };
    return {
      who,
      place,
      lines: [
        { id: "doing", name: "Doing", text: doing, fixed: true },
        ...(feeling ? [{ id: "feeling", name: "Feeling", text: feeling, secret: "always" as const }] : []),
        { id: "worn", name: "Clothing", pieces: pieces(wears) },
        ...more,
      ],
    };
  };
  return [
    {
      who: { id: "you", name: "You", accent: "gold" },
      place,
      lines: [
        { id: "doing", name: "Doing", text: "Standing in the doorway", fixed: true },
        { id: "worn", name: "Clothing", pieces: pieces(["Winter coat: snowy", "Grey jumper", "Walking boots"]) },
        { id: "health", name: "Health", now: 14, most: 20 },
        { id: "magic", name: "Magic", now: 6, most: 10 },
      ],
    },
    ...here.map(page),
    ...away.map((who, index) => ({ ...page(who), seen: gone[index % 2]![0], place: gone[index % 2]![1] })),
  ];
}

/** What an AI might take from a round. */
export const changes: { who: string; line: LedgerLine; news: string }[] = [
  { who: "ivo", line: { id: "worn", name: "Clothing", pieces: pieces(about.ivo!.wears).map((one) => (one.name === "White shirt" ? { ...one, state: "open at the collar", fresh: "changed" } : one)) }, news: "Ivo’s shirt is open at the collar" },
  { who: "wren", line: { id: "key", name: "Carries", text: "The key to the one room left", fresh: "new" }, news: "New for Wren: Carries" },
  { who: "wren", line: { id: "doing", name: "Doing", text: "Holding the ledger out to you", fixed: true, fresh: "changed", was: about.wren!.doing }, news: "Wren holds the ledger out to you" },
  { who: "you", line: { id: "health", name: "Health", now: 16, most: 20, fresh: "changed", was: "14" }, news: "Your health went up by 2" },
];
