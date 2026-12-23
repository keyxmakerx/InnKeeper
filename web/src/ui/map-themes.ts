/** The colours of a map. The same names for the drawn map and for three dimensions. */
export const paints = ["back", "land", "shore", "way", "wall", "roof", "leaf", "dark", "hill", "water", "trunk", "stone", "lamp"] as const;
export type Paint = Record<(typeof paints)[number], string>;
export const trees = ["leafy", "round", "palm", "pine", "cactus", "coral", "glass"] as const;
export type Tree = (typeof trees)[number];
export const buildings = ["house", "block", "flat", "dome"] as const;
export type Form = (typeof buildings)[number];

/** How a map looks. The map itself only says what there is, so changing this loses nothing. */
export type MapTheme = { name: string; day: Paint; night: Paint; tree: Tree; house: Form; stars?: boolean };
/** What a person changed about a theme. The dark colours follow the light ones. */
export type OwnTheme = { colours?: Partial<Paint>; tree?: Tree; house?: Form };

const paint = (words: string): Paint => Object.fromEntries(words.split(" ").map((colour, index) => [paints[index]!, `#${colour}`])) as Paint;
//                back   land   shore  way    wall   roof   leaf   dark   hill   water  trunk  stone  lamp
export const themes = {
  plain: { name: "Plain", tree: "leafy", house: "house",
    day: paint("ebe5e3 f3ead9 d6c7af 8d6f55 fffaf0 9a4a57 a9b98f 8fa477 d3c49c a9cbd1 7d6552 b5aaa3 ffd98c"),
    night: paint("1a1115 42313a 2c1f25 94785f 8b7468 7a2e40 4f6652 3f5546 5d4c47 345260 94705c 6d6066 f1cd86") },
  country: { name: "Countryside", tree: "leafy", house: "house",
    day: paint("e4ead6 cbdba6 9fb37c 9c7549 fff3dc b5523f 6f9a55 557f45 aebf80 7fb8ca 76553a aeb0a0 ffd98c"),
    night: paint("121a14 2f402e 1e2a1f 94805a 9a8871 80402f 416c40 315630 465a3c 2b5768 8a6748 676f66 f1cd86") },
  desert: { name: "Desert", tree: "palm", house: "flat",
    day: paint("f8e7cb f0d197 d3a565 a56a38 fbe9c9 cf8450 7f9a4c 5d8145 dd9f5c 55b5b2 96653a c39b72 ffd98c"),
    night: paint("1e1420 523b36 36252b b0865c a88462 8d4e36 566c40 425938 754b3c 23656e a67a5e 7d6253 ffc873") },
  city: { name: "Modern city", tree: "round", house: "block",
    day: paint("dde2e8 ccd2da a3acb8 59616d eef2f6 54687f 7fb07b 5f9665 b1b9c4 79a6d2 646a73 98a1ad ffcf70"),
    night: paint("0c1018 272e3b 181d28 d6b25c 4b5870 7189ab 316050 274d41 363e4d 2a5c96 808b9d 5a6474 ffd27a") },
  snow: { name: "Snow", tree: "pine", house: "house",
    day: paint("dfe8f0 fbfdff c3d3e0 8296a8 f0e4d5 8a4b48 6f9488 4c7568 dbe7f0 9cc6de 6a5447 a9b6c2 ffd98c"),
    night: paint("0f1722 4a5a6d 27323f a8b8c8 8c7d72 6e3536 3f6660 2f514e 5e7085 254a68 30282a 6f7d8c ffd68a") },
  sea: { name: "Under water", tree: "coral", house: "dome",
    day: paint("7fc0cc e6dbb4 a9b48f 4f8a8c f3efe0 df8a72 e27f86 c55f7c b9ae86 2f8ca4 a85a6a 93a89c fff0ac"),
    night: paint("06202f 24505a 123543 6fb3ae 6d9a9a b7645c b0596a 8e4463 2f5f60 0b3a55 a8667f 4d7274 9ff0d8") },
  space: { name: "Space", tree: "glass", house: "dome", stars: true,
    day: paint("1b1e36 b9bfd2 7b829c e9b65a eceffa 6d7bd0 7cc79a 4f9f77 9298b2 4aa3cf 5c637c 878ea8 ffe08c"),
    night: paint("0a0b18 3a4058 20243a e0ac52 6a7190 5461b8 4c946d 35704f 4a5070 235f8a 8b91b0 565d78 ffe08c") },
} satisfies Record<string, MapTheme>;
export type ThemeId = keyof typeof themes;

const parts = (colour: string) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
/** One colour with some of another in it. */
export function blend(colour: string, other: string, part: number): string {
  const b = parts(other);
  return `#${parts(colour).map((one, index) => Math.round(one * (1 - part) + b[index]! * part).toString(16).padStart(2, "0")).join("")}`;
}
export function themeOf(id: ThemeId = "plain", { colours = {}, tree, house }: OwnTheme = {}): MapTheme {
  const base: MapTheme = themes[id];
  const night = Object.fromEntries(Object.entries(colours).map(([name, colour]) => [name, blend(colour, "#120b12", name === "lamp" ? 0.1 : name === "back" ? 0.85 : 0.6)]));
  return { ...base, day: { ...base.day, ...colours }, night: { ...base.night, ...night }, tree: tree ?? base.tree, house: house ?? base.house };
}
/** For the `style` of whatever draws a map. */
export const styleOf = ({ day, night }: MapTheme) => paints.map((name) => `--m-${name}: light-dark(${day[name]}, ${night[name]})`).join("; ");

/** Words that name a kind of country. Only looked at here, on the device. */
const hints: [ThemeId, RegExp][] = [
  ["space", /\b(space ?ship|starship|space|orbit|airlock|shuttle|moon base|galaxy|planet)\b/i],
  ["sea", /\b(under ?water|reef|coral|kelp|seabed|sunken|abyss)\b/i],
  ["snow", /\b(snow(ed|y|bound|fall|drifts?|storm)?|blizzard|ice|icy|frost|frozen|glacier|winter|tundra)\b/i],
  ["desert", /\b(desert|dunes?|oasis|bazaar|sands?|caravan|canyon)\b/i],
  ["city", /\b(city|downtown|subway|metro|skyscraper|apartment|office|airport|mall|nightclub|penthouse|highway)\b/i],
  ["country", /\b(village|farm|meadow|mill|forest|woods?|castle|harbou?r|tavern|inn|barn|orchard)\b/i],
];
/** What a map begins with, by the words of its first places. */
export function themeFor(words: readonly string[]): ThemeId {
  const text = words.join(" ");
  const count = ([, hint]: (typeof hints)[number]) => text.match(new RegExp(hint, "gi"))?.length ?? 0;
  const best = hints.reduce((a, b) => (count(b) > count(a) ? b : a));
  return count(best) ? best[0] : "plain";
}

export const grounds = {
  growth: { name: "Green", of: "color-mix(in srgb, var(--m-leaf) 62%, var(--m-land))" },
  water: { name: "Water", of: "var(--m-water)" },
  paved: { name: "Paved", of: "var(--m-stone)" },
  open: { name: "Bare", of: "color-mix(in srgb, var(--m-hill) 60%, var(--m-land))" },
};
/** Any word for a colour. One that the theme does not know is nothing. */
export const colourOf = (word?: string) => (word && (/^#[0-9a-f]{6}$/i.test(word) || (paints as readonly string[]).includes(word)) ? paintOf({ colour: word }) : undefined);
/** The colour of painted ground, for a style. */
export const paintOf = ({ ground, colour }: { ground?: keyof typeof grounds; colour?: string }) =>
  colour ? (colour.startsWith("#") ? `light-dark(${colour}, color-mix(in srgb, ${colour} 55%, #120b12))` : `var(--m-${colour})`) : grounds[ground ?? "open"].of;
/** The same as a number, for three dimensions. */
export function paintIn(theme: MapTheme, dark: boolean, { ground, colour }: { ground?: keyof typeof grounds; colour?: string }): string {
  const all = dark ? theme.night : theme.day;
  if (colour) return colour.startsWith("#") ? (dark ? blend(colour, "#120b12", 0.45) : colour) : all[colour as keyof Paint];
  return ground === "growth" ? blend(all.leaf, all.land, 0.38) : ground === "water" ? all.water : ground === "paved" ? all.stone : blend(all.hill, all.land, 0.4);
}
