import type { Garment, Outfit } from "../../../src/ui/ledger";

const made = (name: string, ...pieces: string[]): Outfit => ({
  id: name,
  name,
  pieces: pieces.map((one, index): Garment => {
    const [piece, state = "worn"] = one.split(": ");
    return { id: `${name}-${index}`, name: piece!, state, ...(piece === "Small knife" ? { secret: true } : {}) };
  }),
});

export const outfits: Record<string, Outfit[]> = {
  wren: [
    made("Behind the bar", "Green wool dress", "Linen apron", "Red shawl", "Boots"),
    made("Midwinter feast", "Wine-red velvet dress", "Gold belt", "Lamb’s wool cloak: open", "Dancing shoes"),
    made("On the road", "Riding coat", "Grey trousers", "High boots", "Small knife"),
  ],
  ivo: [made("As always", "White shirt", "Black waistcoat", "Silver ring"), made("Out in the snow", "White shirt", "Black waistcoat", "Long coat", "Leather gloves")],
};
