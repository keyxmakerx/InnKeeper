import { faces } from ".";
import { type Hair, type Kind, type Look, looks, type Skin, type World } from "./looks";

/**
 * Which of the painted faces fit somebody. It reads English words on the device and asks no AI.
 *
 * A wrong face is worse than none, so whatever is said and does not agree with a face rules it
 * out, and where nothing here is understood nobody is offered anything.
 */
export interface Somebody {
  /** As stated. Without one there is no telling whether they are a child, so no face fits. */
  age: number | null;
  /** What a stranger sees of them, and what they are. */
  looks: string;
  /** Where the story plays, so that no knight stands in an office. */
  world?: string;
  /** Such as their id. Between faces that fit about as well it decides, so that somebody alike in
   * the next story is offered others. The same one is offered the same faces each time. */
  id?: string;
}

/** Looks this old at any age. */
const AGELESS: ReadonlySet<Kind> = new Set(["elf", "vampire", "ghost", "machine", "deer", "moth", "horned"]);

const setOf = (words: string) => new Set(words.split(" "));
/** From every word on the right to the one on the left. */
const meaning = (all: Record<string, string>) =>
  new Map(Object.entries(all).flatMap(([to, words]) => [to, ...words.split(" ").filter(Boolean)].map((word) => [word, to] as const)));

const WOMAN = setOf("she her hers herself woman women lady girl mother mum mom sister daughter wife widow aunt grandmother queen princess actress waitress barmaid landlady witch priestess duchess countess baroness goddess heroine female");
/** "Her brother" is a man, and "his mother" says nothing about him unless it comes first. */
const KIN = setOf("mother mum mom sister daughter wife widow aunt grandmother father dad brother son husband widower uncle grandfather");
const POSSESSIVE = setOf("her his their");
const MAN = setOf("he him his himself man men gentleman guy boy lad father dad brother son husband widower uncle grandfather king prince landlord barman duke baron god male bloke");
const EITHER = setOf("they them their theirs themself themselves nonbinary agender androgynous enby genderfluid");

const KINDS = meaning({
  elf: "elves elven elvish",
  dwarf: "dwarven dwarves dwarfish",
  orc: "orcish",
  vampire: "vampiric vampiress",
  ghost: "phantom spectre specter wraith ghostly",
  machine: "robot android gynoid cyborg automaton synthetic",
  fox: "kitsune vixen",
  wolf: "werewolf",
  deer: "stag",
  moth: "fairy faerie fae pixie sprite mothfolk",
  horned: "satyr demon devil tiefling",
}) as ReadonlyMap<string, Kind>;
/** Nobody painted these. */
const UNPAINTED = setOf(
  "dragon dragonborn cat catgirl catfolk dog horse goblin hobgoblin troll giant mermaid merman centaur slime lizard lizardfolk snake naga bear rabbit bunny bird owl raven crow mouse rat golem zombie skeleton lich angel harpy gnome halfling hobbit alien monster gargoyle unicorn spider tiger lion panther succubus incubus kobold ogre parrot monkey cow pig sheep goat dinosaur plant tree",
);
/** One has these, so "with fox ears" says what somebody is. */
const PARTS = setOf("ear ears eared tail tails tailed antlers horns horned wings winged");
/** Before a kind: they are like one, or have or meet one. */
/** The same, however far before it in the sentence. */
const OWNS = setOf("with has have had having owns keeps feeds");
const APART = setOf("like as with without has have had having owns of wears wearing wore carries carrying keeps feeds rides hunts hunting hates fears afraid loves his her their my your by from to for against fought killed after not no never than resembles");
/** After a kind: a thing or a trade, and not somebody. */
const THINGS = setOf("tattoo fur pelt skin hide leather bone bones mask brooch pendant amulet eyes eyed like hunter slayer tamer keeper trainer rider breeder of house oil statue figurine story stories shaped");

/** For those whose years say nothing about how old they look. */
const OLD = setOf("old elderly ancient aged wrinkled wrinkles grandmother grandfather");
const HAIR = setOf("hair haired curls curl braid braids braided locks ponytail mane bob bun plait plaits tresses");
const COLOURS: ReadonlyMap<string, readonly Hair[]> = new Map(
  (
    [
      ["black raven jet ebony inky", ["black"]],
      ["dark", ["black", "brown"]],
      ["brown chestnut chocolate mousy brunette", ["brown"]],
      ["auburn", ["red", "brown"]],
      ["red ginger copper fiery redhead redheaded", ["red"]],
      ["blond blonde golden gold flaxen honey fair platinum", ["blond"]],
      ["sandy light", ["blond", "brown"]],
      ["grey gray silver silvery greying graying steel white snowy", ["grey", "white"]],
      ["blue green pink purple violet teal turquoise orange lilac rainbow", []],
    ] satisfies [string, Hair[]][]
  ).flatMap(([words, hair]) => words.split(" ").map((word) => [word, hair] as const)),
);
/** These say it without the word hair. */
const ALONE = setOf("brunette redhead redheaded blonde blond");
const TURNING = setOf("going turning turned streaked streaks touch greying graying");
const BALD = setOf("bald balding hairless");

/** On the face. Its colour counts where nothing is said of the hair. */
const BEARD = setOf("beard bearded stubble moustache mustache goatee");

const SKIN = setOf("skin skinned complexion complexioned");
const TONES: ReadonlyMap<string, readonly Skin[]> = new Map(
  (
    [
      ["pale fair light white porcelain ivory rosy milky creamy ruddy freckled", ["light"]],
      ["tan tanned olive bronze bronzed golden sunburnt weathered", ["light", "mid"]],
      ["brown copper caramel tawny", ["mid", "dark"]],
      ["dark black ebony deep mahogany", ["dark"]],
      ["green blue grey gray red purple silver scaly", []],
    ] satisfies [string, Skin[]][]
  ).flatMap(([words, skin]) => words.split(" ").map((word) => [word, skin] as const)),
);
const ROOTS = meaning({
  asian: "japanese chinese korean vietnamese taiwanese mongolian thai",
  indian: "pakistani bengali punjabi tamil bangladeshi",
  arab: "arabic arabian persian iranian turkish egyptian moroccan lebanese syrian",
  native: "indigenous navajo cherokee apache lakota",
});
const DARK = setOf("african nigerian ghanaian kenyan ethiopian jamaican haitian senegalese");

const WORLDS: Readonly<Record<World, ReadonlySet<string>>> = {
  fantasy: setOf("sword swords armour armor cloak knight knights castle magic magical mage wizard witch tavern tunic bow dagger guild kingdom dragon dragons potion rune runes medieval quest elf elves orc dwarf dwarves sorcerer dungeon shield fantasy realm throne squire"),
  past: setOf("1920s 1930s 1940s speakeasy telegram typewriter flapper waistcoat victorian edwardian trilby fedora steamer carriage corset gaslight parlour zeppelin pirate pirates century"),
  today: setOf("phone smartphone laptop computer jeans hoodie sneakers trainers trousers office car hospital police apartment university college motel supermarket modern today internet barista airport suburb suburbs email"),
  space: setOf("starship spaceship spacecraft galaxy planet planets cyberpunk cyborg android asteroid airlock orbit interstellar space hologram laser colony mars"),
};

/** What stands out, in other words. */
const SAME = meaning({
  armour: "armor chainmail breastplate cuirass mail",
  beard: "bearded",
  stubble: "unshaven stubbly",
  scar: "scarred",
  braid: "braided plait plaited cornrows dreadlocks",
  curly: "curls curled afro",
  wavy: "waves",
  messy: "tousled unkempt wild dishevelled disheveled shaggy untidy",
  glasses: "spectacles bespectacled",
  smile: "smiling smiles grin grinning grins",
  laugh: "laughing laughs",
  cheerful: "merry friendly sunny jolly",
  stern: "serious strict severe",
  grim: "gruff scowling hard",
  grumpy: "grouchy sour",
  sad: "sorrowful melancholy mournful",
  gentle: "kind soft motherly kindly",
  smith: "blacksmith",
  engineer: "technician",
  doctor: "physician surgeon medic",
  detective: "investigator inspector",
  police: "policeman policewoman cop constable",
  soldier: "warrior fighter mercenary",
  knight: "paladin",
  sailor: "seaman mariner",
  captain: "skipper",
  bard: "minstrel",
  innkeeper: "barkeep publican landlord landlady",
  bartender: "barman barmaid",
  waiter: "waitress",
  scholar: "academic historian",
  librarian: "archivist",
  scientist: "researcher biologist chemist physicist",
  archer: "bowman bow",
  hunter: "huntress trapper",
  wizard: "sorcerer warlock mage",
  witch: "sorceress",
  thief: "burglar pickpocket",
  merchant: "trader",
  noble: "nobleman noblewoman aristocrat lord lady count countess baron baroness duke duchess",
  elegant: "graceful refined",
  tattoo: "tattooed tattoos",
  freckle: "freckled freckles",
  wrinkle: "wrinkled wrinkles lined",
  soot: "sooty grease greasy dirty oil",
  headscarf: "kerchief",
  glow: "glowing",
  healer: "herbalist",
  fisherman: "fisher",
  fortune: "fortunes",
  alchemist: "potion potions",
  scarf: "shawl",
  short: "cropped",
});
/** Things in a picture that tell a story of their own. */
const STRIKING = setOf("wizard armour helmet eyepatch pirate monk priest tattoo vial violin saxophone lute flute guitar microphone badge chef headset crystal magician cigar scrubs scroll map weaver crossbow bow captain conductor explorer nurse orange turban headdress");
const VOCABULARY = new Set(looks.flatMap(({ words }) => words));

const NUMBERS: Readonly<Record<string, number>> = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SEEMS = new RegExp(`\\b(?:looks|appears|seems|looking|pass for)(?: \\D\\S*){0,3}? (\\d{1,2}|${Object.keys(NUMBERS).join("|")})\\b`);
const YOUNG = /\b(?:teen(?:s|age[rd]?|agers)?|preteen|schoolgirl|schoolboy|toddler|infant|little (?:girl|boy)|(?:looks|seems|appears)(?: \S+){0,3} (?:child|kid|boy|girl)|(?:\d|1[0-7]|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen) years? old)\b/;

const NOT = setOf("no not without never clean lacks");

/** Each clause as its words, small and without accents, with what the sentence said before it. */
const clausesOf = (text: string): { words: string[]; before: string[] }[] =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[.!?\n]+/)
    .flatMap((sentence) => {
      const clauses = sentence.split(/[,;:()]+/).map((clause): string[] => clause.match(/[\p{L}\p{N}]+/gu) ?? []);
      return clauses.map((words, at) => ({ words, before: clauses.slice(0, at).flat() }));
    })
    .filter(({ words }) => words.length > 0);

/** The nearest word that says something, first before `at` and then after it. */
function nearest<T>(words: readonly string[], at: number, of: ReadonlyMap<string, T>, far: number): T | undefined {
  for (const way of [-1, 1])
    for (let step = 1; step <= far; step++) {
      const said = of.get(words[at + way * step] ?? "");
      if (said) return said;
    }
  return undefined;
}

interface Said {
  reads?: Look["reads"];
  kind: Kind | "unpainted";
  hair?: readonly Hair[];
  skin?: readonly Skin[];
  roots: ReadonlySet<string>;
  words: ReadonlySet<string>;
  not: ReadonlySet<string>;
  /** Looks this old, whatever the years say. */
  seems?: number;
  isYoung: boolean;
  isOld: boolean;
}

/** Whether the kind at `at` is somebody's dog, lion or enemy rather than what they are. */
function isApart(clause: readonly string[], at: number, earlier: readonly string[]): boolean {
  const before = clause.slice(0, at);
  // "Small for an orc" is one.
  if (/ for an?$/.test(` ${before.join(" ")}`)) return false;
  // "The lion is made of brass."
  if (at === 1 && before[0] === "the" && clause.length > 2) return true;
  // "Has been a ghost since the war" is one too.
  const isOwn = (word: string, index: number) => clause[index + 1] !== "been" && OWNS.has(word);
  return earlier.some((word) => OWNS.has(word)) || before.some(isOwn) || before.slice(-4).some((word) => APART.has(word) && !OWNS.has(word));
}

function read(text: string): Said {
  const clauses = clausesOf(text);
  const count = { woman: 0, man: 0, either: 0 };
  let kind: Said["kind"] | undefined;
  let hair: readonly Hair[] | undefined;
  let beard: readonly Hair[] | undefined;
  let skin: readonly Skin[] | undefined;
  let isOld = false;
  const [roots, words, not] = [new Set<string>(), new Set<string>(), new Set<string>()];

  clauses.forEach(({ words: clause, before: earlier }, index) => {
    const isNot = (at: number) => clause.slice(Math.max(0, at - 2), at).some((word) => NOT.has(word));
    clause.forEach((word, at) => {
      const next = clause[at + 1] ?? "";
      const isKin = KIN.has(word) && POSSESSIVE.has(clause[at - 1] ?? "");
      if (isKin && index > 0) {
        // Somebody else.
      } else if (POSSESSIVE.has(word) && KIN.has(next)) {
        // "Which only his mother uses" counts where nothing else does.
        if (word === "his") count.man += 0.1;
        if (word === "her") count.woman += 0.1;
      } else if (WOMAN.has(word)) count.woman++;
      else if (MAN.has(word)) count.man++;
      else if (EITHER.has(word)) count.either++;

      const found = KINDS.get(word) ?? (UNPAINTED.has(word) ? "unpainted" : undefined);
      if (found && (PARTS.has(next) || (!THINGS.has(next) && !isApart(clause, at, earlier)))) kind ??= found;
      if (word === "pointed" && next.startsWith("ear")) kind ??= "elf";
      if (word === "antlers" && !isNot(at)) kind ??= "deer";
      if (word === "horns" && !isNot(at)) kind ??= "horned";
      if (OLD.has(word) && !(KIN.has(word) && at > 0) && !/^\d+$/.test(clause[at - 2] ?? "")) isOld = true;

      if (HAIR.has(word) || BEARD.has(word)) {
        const own = nearest(clause, at, COLOURS, 4);
        const isTurning = clause.some((one) => TURNING.has(one)) && clause.some((one) => COLOURS.get(one)?.includes("grey"));
        const colour = own && isTurning ? [...new Set([...own, "grey" as const])] : own;
        if (HAIR.has(word)) hair ??= colour;
        else if (!isNot(at)) beard ??= colour;
      } else if (ALONE.has(word)) hair ??= COLOURS.get(word);
      else if (BALD.has(word)) hair ??= [];
      if (word === "pale" && !COLOURS.has(next) && !HAIR.has(next) && !next.startsWith("eye")) skin ??= ["light"];
      if (SKIN.has(word)) skin ??= nearest(clause, at, TONES, 3);

      const isPerson = clause.slice(at + 1, at + 4).some((one) => WOMAN.has(one) || MAN.has(one) || VOCABULARY.has(SAME.get(one) ?? one));
      if (at === clause.length - 1 || isPerson) {
        const root = ROOTS.get(word);
        if (root) roots.add(root === "asian" && clause[at - 1] === "south" ? "indian" : root);
        if (DARK.has(word)) skin ??= ["dark"];
      }
      if (word === "native" && next === "american") roots.add("native");
      if (word === "black" && (WOMAN.has(next) || MAN.has(next))) skin ??= ["dark"];

      if (word === "shaven" && clause[at - 1] === "clean") not.add("beard").add("stubble");
      const known = [word, word.replace(/s$/, "")].map((one) => SAME.get(one) ?? one).find((one) => VOCABULARY.has(one));
      // A long coat is not long hair.
      // Nor is red hair a red dress.
      const isOfThem = COLOURS.has(word) && (HAIR.has(next) || SKIN.has(next) || BEARD.has(next) || next.startsWith("eye"));
      if (known && !isOfThem && ((known !== "long" && known !== "short") || clause.slice(at, at + 4).some((one) => HAIR.has(one)))) (isNot(at) ? not : words).add(known);
    });
  });

  const flat = clauses.map((clause) => clause.words.join(" ")).join(" . ");
  const seems = SEEMS.exec(flat)?.[1];
  const { woman, man, either } = count;
  return {
    reads: woman > man ? "woman" : man > woman ? "man" : either ? "either" : undefined,
    kind: kind ?? "human",
    hair: hair ?? beard,
    skin,
    roots,
    words,
    not,
    seems: seems ? (NUMBERS[seems] ?? Number(seems)) : undefined,
    isYoung: YOUNG.test(flat),
    isOld,
  };
}

/** Where a story plays, as far as its words tell. */
function worldsIn(text: string): ReadonlySet<World> {
  const words = new Set(clausesOf(text).flatMap((clause) => clause.words));
  const hits = (Object.keys(WORLDS) as World[]).map((world) => [world, [...WORLDS[world]].filter((word) => words.has(word)).length] as const);
  const most = Math.max(...hits.map(([, count]) => count));
  return new Set(most ? hits.filter(([, count]) => count === most).map(([world]) => world) : []);
}

const meets = <T>(one: readonly T[], other: { has(it: T): boolean }) => one.some((it) => other.has(it));

/** One word that agrees counts 2, so what is plainly said still goes first. */
const LUCK = 1.5;
/** From 0 to 1, the same for the same words. */
function luckOf(words: string): number {
  let hash = 2166136261;
  for (let at = 0; at < words.length; at++) hash = Math.imul(hash ^ words.charCodeAt(at), 16777619);
  // The last letters alone would hardly change the upper bits.
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) / 2 ** 32;
}

/**
 * The faces that fit best, as addresses out of `faces`, best first. Fewer than `most` if fewer
 * fit, and none if none does. `taken` are those of others in the story.
 *
 * Load all of `faces` with `fetchAll` before one of these is shown. Otherwise the requests
 * in a proxy's log tell how old somebody in a private story is and what they look like.
 */
export function fittingFaces({ age, looks: text, world = "", id }: Somebody, most = 3, taken: readonly string[] = []): string[] {
  if (age === null) return [];
  const said = read(text);
  if (said.kind === "unpainted") return [];
  if (!said.reads && !said.hair && !said.skin && said.kind === "human") return [];

  const isMinor = age < 18 || said.isYoung || (said.seems !== undefined && said.seems < 18);
  const { kind } = said;
  const years = said.seems ?? (AGELESS.has(kind) && !isMinor ? undefined : age);
  const isAgeless = years === undefined;
  const wide = worldsIn(`${world} ${text}`);

  const scored = looks.flatMap((look, at) => {
    const src = faces[at]!;
    const [from, to] = look.ages;
    // Both ways: no grown face for a child, and no young face for somebody grown.
    if (from < 18 !== isMinor) return [];
    if (years !== undefined && (years < from || years > to)) return [];
    if (isAgeless && !isMinor && from >= 50 !== said.isOld) return [];
    if (taken.includes(src) || !look.kinds.includes(kind)) return [];
    if (said.reads && said.reads !== "either" && look.reads !== "either" && look.reads !== said.reads) return [];
    if (said.hair && (said.hair.length === 0 || (look.hair.length > 0 && !meets(look.hair, new Set(said.hair))))) return [];
    if (said.skin && look.skin.length > 0 && !meets(look.skin, new Set(said.skin))) return [];
    if (said.roots.size > 0 && !meets(look.words, said.roots)) return [];
    if (kind === "human" && wide.size > 0 && !meets(look.worlds, wide)) return [];
    if (meets(look.words, said.not)) return [];
    const isMan = look.reads === "man";
    if (isMan && said.words.has("beard") && !meets(look.words, new Set(["beard", "goatee"]))) return [];

    let score = Math.min(5, look.words.filter((word) => said.words.has(word)).length) * 2;
    if (said.hair && look.hair.length > 0) score += 3;
    // Whose first colour it is.
    if (said.hair?.[0] === look.hair[0]) score += 0.5;
    if (said.skin) score += 2;
    if (said.reads === look.reads) score += said.reads === "either" ? 4 : 1;
    if ((said.words.has("long") && look.words.includes("short")) || (said.words.has("short") && look.words.includes("long"))) score -= 2;
    // Nothing is said of a world: rather somebody who could stand anywhere.
    score += wide.size > 0 ? (meets(look.worlds, wide) ? 1 : 0) : look.worlds.length / 3;
    // Nobody asked for a violin or a crown of armour.
    if (meets(look.words, STRIKING) && !look.words.some((word) => STRIKING.has(word) && said.words.has(word))) score -= 1.5;
    if (years !== undefined) score -= (Math.abs(years - (from + to) / 2) / (to - from + 1)) * 2;
    if (id) score += luckOf(`${at} ${id}`) * LUCK;
    return [{ src, score }];
  });
  // Sorting keeps the order of the files where two fit as well.
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, most)
    .map(({ src }) => src);
}
