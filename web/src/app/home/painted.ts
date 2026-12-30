import { evenly, fetchAll } from "../fetch-all";
import dungeon from "../../ui/scenes/dungeon.webp";
import hall from "../../ui/scenes/hall.webp";
import inn from "../../ui/scenes/inn.webp";

const files = import.meta.glob<string>("./pictures/*.webp", { eager: true, query: "?url", import: "default" });
const at = (name: string) => files[`./pictures/${name}.webp`]!;

const covers: Record<string, string> = { "lantern-inn": inn, "under-the-bakery": dungeon };
/** The cover of a story that comes with the app, by its id. */
export const coverOf = (example: string): string => covers[example] ?? at(example);

/** Painted scenes for a story that has no picture of its own yet. */
export const painted: readonly { id: string; name: string; src: string }[] = [
  { id: "inn", name: "An inn in the snow", src: inn },
  { id: "street", name: "A street in the rain", src: at("marrow-street") },
  { id: "market", name: "A desert market", src: at("qasr-amar") },
  { id: "harbour", name: "A town by the sea", src: at("engagement") },
  { id: "manor", name: "A manor in the fog", src: at("winter-guest") },
  { id: "station", name: "A station in space", src: at("station-nine") },
  { id: "circus", name: "A circus on the ice", src: at("circus") },
  { id: "train", name: "A night train", src: at("night-train") },
  { id: "vault", name: "A vault with a bridge", src: dungeon },
  { id: "bar", name: "A bar above a planet", src: at("halcyon-deck") },
  { id: "library", name: "A dragon’s library", src: at("dragon-library") },
  { id: "wave", name: "A coast in a storm", src: at("low-season") },
  { id: "hall", name: "A warm kitchen", src: hall },
];

/** The file of one of them, to save it. All are asked for, as with the faces. */
export const fetchPlace = async (src: string): Promise<Uint8Array<ArrayBuffer>> =>
  evenly(await fetchAll(painted.map((one) => one.src)), src)!;

/**
 * What has to be said for each of them. They show more than the word: the library has a dragon
 * in it, and the street a bookshop. So only what names the whole picture counts.
 */
const SAID: Readonly<Record<string, RegExp>> = {
  inn: /\b(?:inn|guest ?house|mountain (?:lodge|hut)|snowed in)\b/g,
  street: /\b(?:book ?shop|book ?store|cobbled (?:street|lane|alley))\b/g,
  market: /\b(?:bazaar|souk|caravanserai|desert (?:market|town|city)|market in the desert)\b/g,
  harbour: /\b(?:harbou?r(?: (?:town|city))?|(?:port|seaside|fishing) (?:town|city)|(?:town|city|village) by the sea|(?:seaside|fishing) village|ferry(?: boat)?|quay(?:side)?|pier|the docks|wharf|jetty|lighthouse)\b/g,
  manor: /\b(?:manor(?: house)?|(?:haunted|gothic|old) (?:house|mansion)|country house|hedge maze)\b/g,
  station: /\b(?:(?:space|orbital) station|station in (?:space|orbit|deep space))\b/g,
  circus: /\b(?:circus|big top)\b/g,
  train: /\b(?:(?:night|sleeper|steam|luxury) train|dining car|orient express)\b/g,
  vault: /\b(?:dungeon|catacombs?|crypt|(?:underground|ancient|dwarven) (?:vault|ruins?|halls?))\b/g,
  bar: /\b(?:(?:neon|space|cyberpunk|orbital) (?:bar|cantina)|(?:bar|cantina) (?:above a planet|in orbit|in space|on a space station))\b/g,
  library: /\bdragon(?:s| s)? library\b|\blibrary (?:of|with|for) (?:a |the )?dragons?\b/g,
  wave: /\b(?:shipwreck|tidal wave|(?:stormy|storm lashed) (?:coast|sea|shore)|storm at sea)\b/g,
  hall: /\b(?:tavern|tap ?room|alehouse|bakery|bakehouse|(?:warm|farmhouse|cottage) kitchen)\b/g,
};
/** Right before it: the story is somewhere else, or it is no more. */
const ELSEWHERE = /\b(?:no|not|never|without|near|from|above|over|under|below|beneath|behind|beyond|opposite|outside|after|before|leaving|left|piccadilly|media|flea|sex)(?: (?:a|an|the|this|that|their|his|her|its|old))*$/;
/** Right after it: a thing or somebody of that name, or harbouring something. */
const OTHERWISE = /^(?:s )?(?:a|an|the|no|some|any|their|his|her|secrets?|grudges?|doubts?|station|police|patrol|office|master|museum|school|game|simulator|club|playroom|set|theatre|burned|burnt|closed|is gone)\b/;
/** A name can be a manner of speaking: “The Circus” is a story about an office. */
const SOMEWHERE = /\b(?:office|agency|school|college|university|hospital|clinic|flat|apartment|house|home|hotel|motel|cafe|restaurant|shop|castle|palace|ship|boat|island|village|town|city|suburbs?|forest|woods|desert|farm|prison|studio|court|gym|lab|laboratory|kitchen|airport|bar|club|pub)\b/;
/** None but two of them are painted so far ahead. */
const AHEAD = /\b(?:space|spaceship|starship|spacecraft|planets?|galaxy|orbit|orbital|cyberpunk|neon|android|colony|moon base|mars)\b/;
const AHEAD_TOO: ReadonlySet<string> = new Set(["station", "bar"]);

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}.;!?]+/gu, " ")
    .trim();

const placesIn = (text: string): string[] =>
  Object.entries(SAID).flatMap(([id, said]) => {
    const isMeant = ({ 0: found, index }: RegExpMatchArray) =>
      !ELSEWHERE.test(text.slice(0, index).trimEnd()) && !OTHERWISE.test(text.slice(index! + found.length).trimStart());
    return [...text.matchAll(said)].some(isMeant) ? [id] : [];
  });

/**
 * The painted scene that a story clearly plays in, by its name and what is openly said of the
 * place. Read on the device, and no AI is asked. It knows English only. A wrong picture is
 * worse than a plain one, so where nothing or more than one fits, there is none.
 *
 * Load all of `painted` with `fetchAll` before one of these is shown. Otherwise a proxy's log
 * tells where somebody's story plays.
 */
export function placeFor(name: string, about: string): (typeof painted)[number] | undefined {
  const [called, told] = [plain(name), plain(about)];
  const here = placesIn(told);
  const found = new Set([...here, ...(SOMEWHERE.test(told) && !here.length ? [] : placesIn(called))]);
  // A bar in a space station is a bar.
  if (found.has("bar")) found.delete("station");
  // By the sea, and it says more: a storm there, or what one sees indoors.
  if (found.has("wave") || found.has("hall")) found.delete("harbour");
  if (found.size !== 1) return undefined;
  const [id] = found;
  if (AHEAD.test(`${called} ${told}`) && !AHEAD_TOO.has(id!)) return undefined;
  return painted.find((one) => one.id === id);
}
