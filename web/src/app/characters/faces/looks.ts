/**
 * What is on each of the painted faces, written down once by looking at them. `fitting.ts`
 * compares somebody's words with it on the device, so no AI is asked which face fits.
 *
 * It says how a face is read at first sight and nothing about who somebody is.
 */

export type Kind = "human" | "elf" | "dwarf" | "orc" | "vampire" | "ghost" | "machine" | "fox" | "wolf" | "deer" | "moth" | "horned";
export type World = "fantasy" | "past" | "today" | "space";
export type Hair = "black" | "brown" | "red" | "blond" | "grey" | "white";
export type Skin = "light" | "mid" | "dark";

export interface Look {
  /**
   * The ages it can pass for. A face either looks under 18 or it does not: one that starts
   * below 18 has to end there too, and is then never offered for an adult.
   */
  ages: readonly [from: number, to: number];
  reads: "woman" | "man" | "either";
  /** More than one where it could be both. */
  kinds: readonly Kind[];
  worlds: readonly World[];
  /** None for somebody who is green or made of light. */
  skin: readonly Skin[];
  /** None where it is hidden. */
  hair: readonly Hair[];
  /** What stands out, in the words somebody would use. */
  words: readonly string[];
}

const reads = { w: "woman", m: "man", e: "either" } as const;
const worlds = { f: "fantasy", p: "past", t: "today", s: "space" } as const;
const skins = { l: "light", m: "mid", d: "dark" } as const;
const lettersOf = <T>(all: Readonly<Record<string, T>>, letters: string): T[] => [...letters].map((one) => all[one]!);
const listOf = <T extends string>(text: string): T[] => text.split(" ").filter(Boolean) as T[];

function look(
  from: number,
  to: number,
  as: keyof typeof reads,
  /** Letters of `worlds`, and of `skins`. */
  where: string,
  skin: string,
  hair: string,
  words: string,
  kinds = "human",
): Look {
  return {
    ages: [from, to],
    reads: reads[as],
    kinds: listOf<Kind>(kinds),
    worlds: lettersOf<World>(worlds, where),
    skin: lettersOf<Skin>(skins, skin),
    hair: listOf<Hair>(hair),
    words: listOf(words),
  };
}

/** By the number of the file: `looks[7]` is `7.webp`. */
export const looks: readonly Look[] = [
  look(35, 52, "m", "f", "l", "grey brown", "scar stubble armour knight soldier guard short grim"),
  look(45, 65, "w", "f", "d", "grey", "curly cloak hood purple earrings thoughtful wise"),
  look(25, 42, "m", "f", "l", "black", "asian hat feather smile merchant bard traveller"),
  look(35, 75, "m", "f", "l", "red", "beard braid smith apron soot stocky", "dwarf"),
  look(20, 40, "w", "f", "l", "brown", "braid ranger archer leather armour", "elf"),
  look(60, 88, "e", "fpt", "l", "white grey", "asian monk robe short shaved orange calm smile"),
  look(28, 44, "m", "fp", "lm", "black", "eyepatch pirate rogue thief leather smile stubble"),
  look(20, 34, "w", "f", "l", "blond", "bob armour knight soldier short stern"),
  look(60, 99, "m", "f", "m", "grey white", "beard hat wizard robe long blue"),
  look(25, 50, "m", "f", "", "", "tusks green apron mug innkeeper smile earring", "orc"),
  look(20, 40, "w", "f", "l", "white grey", "long green necklace earrings noble gentle", "elf"),
  look(38, 56, "m", "f", "d", "black", "armour soldier guard knight short stern stubble"),
  look(22, 38, "w", "f", "l", "red", "braid tattoo armour warrior fierce"),
  look(38, 60, "w", "fp", "l", "brown", "headscarf apron smile cook baker farmer innkeeper servant"),
  look(28, 44, "m", "f", "l", "brown", "stubble leather cloak ranger mercenary traveller messy grim"),
  look(58, 99, "w", "f", "l", "grey white", "wrinkle smile beads healer herb wise gentle", "elf"),
  look(24, 50, "w", "fpt", "l", "white grey", "long red noble elegant pale necklace cold", "vampire"),
  look(45, 62, "m", "fp", "l", "grey", "beard scar leather glove hunter guard short grim"),
  look(18, 28, "m", "f", "m", "black", "curly lute bard musician smile earring", "elf"),
  look(64, 92, "m", "fp", "l", "white grey", "beard glasses alchemist scholar robe long ink vial"),
  look(28, 52, "m", "fpt", "l", "black", "noble elegant pale cold slick embroidered", "vampire"),
  look(18, 36, "w", "fpt", "", "white blond", "long pale sad glow translucent", "ghost"),
  look(40, 62, "m", "fpt", "l", "black grey", "cape elegant pale stern slick", "vampire"),
  look(20, 35, "w", "f", "m", "brown red", "braid flute musician green long"),
  look(20, 35, "w", "fp", "l", "red", "freckle apron glove smith messy"),
  look(24, 38, "w", "fps", "l", "black", "short uniform officer guard soldier blue stern"),
  look(50, 72, "w", "fp", "l", "grey", "bun pearl necklace noble elegant purple earrings stern"),
  look(18, 34, "m", "fpt", "l", "black", "pale messy lace quiet sad", "human vampire"),
  look(56, 76, "m", "fp", "l", "white grey", "beard fur coat stern short"),
  look(22, 38, "w", "fp", "d", "black", "short violin musician earrings elegant"),
  look(35, 60, "m", "fpt", "", "white grey", "wig sad glow tattered frightened translucent", "ghost"),
  look(28, 46, "m", "f", "l", "brown", "curly vial alchemist mage robe green"),
  look(21, 36, "m", "st", "d", "black", "short pilot soldier jacket stern"),
  look(23, 38, "w", "st", "l", "black", "asian ponytail mechanic engineer orange soot"),
  look(45, 62, "m", "sp", "l", "grey brown", "beard uniform captain officer stern"),
  look(25, 40, "w", "ts", "m", "black brown", "indian doctor coat ponytail"),
  look(20, 45, "m", "s", "m", "black", "glow implant metal", "machine"),
  look(25, 42, "w", "ts", "lm", "brown", "long wavy leather jacket earrings smile"),
  look(21, 35, "w", "st", "d", "black", "headset pilot uniform braid"),
  look(50, 68, "m", "ts", "l", "grey blond", "glasses engineer mechanic short"),
  look(38, 58, "m", "ts", "m", "black", "native long stern"),
  look(26, 45, "m", "ts", "l", "black", "asian glasses scientist doctor short"),
  look(21, 36, "w", "st", "d", "black", "braid soldier guard red vest"),
  look(20, 45, "w", "s", "", "white grey", "bob metal silver", "machine"),
  look(46, 66, "w", "spf", "m", "grey black", "indian uniform officer captain earrings stern elegant"),
  look(24, 39, "m", "st", "m", "black", "headset pilot goatee beard"),
  look(34, 50, "m", "st", "l", "blond brown", "beard engineer mechanic orange"),
  look(18, 34, "w", "st", "l", "black", "asian bob smile cheerful green jacket"),
  look(56, 80, "w", "t", "l", "grey", "asian bob smile florist flower apron gentle"),
  look(27, 43, "m", "t", "d", "black", "short suit tie badge detective police stern"),
  look(27, 46, "w", "t", "m", "black", "chef cook smile laugh cheerful hat"),
  look(27, 43, "m", "t", "l", "brown", "beard glasses guitar musician"),
  look(23, 38, "w", "t", "m", "black brown", "indian nurse doctor scrubs ponytail"),
  look(19, 32, "m", "t", "d", "black", "curly short apron barista waiter smile cheerful"),
  look(19, 32, "w", "t", "l", "black", "asian long violin musician purple quiet"),
  look(34, 52, "m", "tp", "l", "brown", "coat badge detective police tie short stern"),
  look(23, 38, "w", "t", "m", "", "arab hijab headscarf chef cook"),
  look(21, 36, "m", "t", "d", "black", "short smile cheerful florist flower apron gardener"),
  look(50, 70, "w", "t", "l", "grey", "bob glasses saxophone musician earrings"),
  look(54, 74, "m", "t", "m", "grey", "moustache doctor nurse scrubs short"),
  look(19, 32, "w", "t", "l", "blond", "long beanie barista waiter apron"),
  look(24, 39, "m", "t", "l", "black", "asian suit tie short stern"),
  look(25, 41, "w", "t", "d", "black", "braid singer microphone earrings"),
  look(25, 41, "m", "t", "m", "black", "goatee beard gardener florist plant apron smile"),
  look(48, 68, "w", "tp", "l", "grey white", "captain sailor uniform hat coat stern earrings"),
  look(36, 55, "m", "tp", "l", "brown", "beard messy raincoat sailor fisherman grim"),
  look(18, 32, "w", "t", "l", "brown", "bob short pearl sweater quiet"),
  look(56, 76, "m", "tp", "l", "grey white", "beard coat stern short"),
  look(23, 39, "w", "tp", "d", "black", "braid long fur coat necklace earrings"),
  look(36, 55, "m", "tp", "l", "brown", "beard goggles mechanic engineer stern"),
  look(19, 34, "w", "t", "l", "red", "long curly messy raincoat freckle"),
  look(62, 86, "m", "tp", "l", "grey white", "cap coat sailor fisherman wrinkle grumpy stubble"),
  look(35, 54, "w", "tp", "l", "grey blond", "captain sailor uniform hat tie stern earrings"),
  look(29, 46, "m", "tp", "d", "black", "beard coat glove short stern"),
  look(21, 37, "w", "tp", "l", "brown", "bob short glasses coat brooch scholar librarian"),
  look(35, 55, "m", "tp", "l", "brown", "beard beanie sailor fisherman sweater coat"),
  look(44, 62, "w", "tp", "l", "brown grey", "scarf raincoat wrinkle tired messy"),
  look(31, 48, "m", "tp", "l", "black brown", "beard scar coat watch thoughtful"),
  look(18, 32, "e", "ts", "l", "black", "short messy mechanic soot freckle"),
  look(62, 86, "m", "tp", "l", "white grey", "cap coat sailor fisherman wrinkle stubble"),
  look(20, 34, "w", "fp", "md", "black brown", "indian arab headscarf shawl earrings bracelet elegant"),
  look(56, 78, "m", "fp", "lm", "grey", "beard scholar astronomer star map robe"),
  // Could be 16. So nobody of 18 or over is offered this one.
  look(15, 17, "e", "fp", "m", "black brown", "short dancer bracelet necklace earrings smile cheerful"),
  look(21, 40, "w", "f", "m", "brown black", "helmet armour guard soldier leather stern"),
  look(27, 45, "m", "fp", "m", "black brown", "arab beard smile laugh merchant cheerful"),
  look(62, 90, "w", "fp", "lm", "white grey", "headscarf wrinkle potter apron gentle"),
  look(24, 40, "m", "fp", "m", "black brown", "indian arab turban beard merchant"),
  look(23, 39, "w", "fp", "m", "black", "arab hood headscarf cloak scroll scholar earrings"),
  look(52, 74, "m", "fpt", "m", "grey", "arab beard headdress stern"),
  look(58, 82, "w", "fp", "m", "grey white", "indian arab shawl wrinkle weaver earrings"),
  look(23, 39, "m", "fp", "m", "black", "arab goatee beard lute bard musician"),
  look(21, 37, "w", "fp", "m", "black brown", "hood cloak healer herb earrings gentle"),
  look(29, 47, "m", "fp", "m", "brown", "beard smith apron dagger stern"),
  look(21, 38, "w", "fp", "m", "black brown", "hood cloak traveller earrings quiet"),
  look(58, 82, "m", "fp", "lm", "white grey", "beard priest robe cap stern"),
  look(19, 33, "w", "f", "m", "brown black", "short bow archer ranger scarf leather"),
  look(19, 36, "w", "ft", "l", "red", "long green ears smile", "fox"),
  look(58, 99, "m", "f", "l", "white grey", "beard antlers fur long stern", "deer"),
  look(26, 44, "m", "f", "d", "black", "wings short goatee calm", "moth"),
  look(26, 43, "w", "f", "lm", "brown", "bun scar bow archer ranger leather stern"),
  look(35, 54, "m", "ft", "l", "grey", "scar stubble ears messy grim", "wolf"),
  look(48, 70, "w", "fp", "l", "grey", "braid long healer herb witch gentle innkeeper"),
  look(27, 46, "m", "f", "l", "brown", "horns glasses scholar book robe", "horned"),
  look(18, 32, "e", "ft", "l", "black", "short antennae ears wings", "moth"),
  look(18, 32, "m", "ft", "l", "brown", "smile cheerful ears messy", "fox"),
  look(18, 36, "w", "f", "d", "black", "antlers ears curly calm", "deer"),
  look(58, 84, "m", "fp", "l", "white grey", "beard mushroom herb healer gardener gentle"),
  look(19, 34, "m", "f", "l", "brown", "hood fur hunter crossbow"),
  look(60, 99, "w", "f", "l", "white grey", "antlers bun cloak wise stern", "deer"),
  look(38, 57, "m", "f", "l", "blond brown", "fur cloak hunter stern stubble"),
  look(19, 35, "m", "f", "lm", "black", "wings antennae short calm", "moth"),
  look(20, 38, "w", "ft", "l", "white grey", "long ears stern cold", "wolf"),
  look(26, 43, "m", "p", "d", "black", "moustache hat suit tie singer microphone"),
  look(22, 38, "w", "pt", "m", "black brown", "indian bun reporter journalist notebook earrings"),
  look(27, 44, "m", "p", "l", "blond", "hat magician ringmaster smile elegant"),
  look(23, 39, "m", "p", "l", "black", "asian cap uniform conductor driver tie"),
  look(20, 36, "w", "p", "l", "blond", "hat fur curly elegant"),
  look(26, 53, "m", "p", "m", "black brown", "beard cap uniform conductor driver tie"),
  look(26, 43, "w", "p", "d", "black brown", "curly pearl necklace earrings singer elegant"),
  look(36, 54, "m", "p", "lm", "black brown", "hat cigar detective coat tie stern"),
  look(19, 35, "w", "pt", "l", "black", "asian bob glasses librarian scholar quiet"),
  look(48, 68, "m", "pt", "l", "grey blond", "pipe scholar professor suit tie"),
  look(23, 39, "m", "pt", "l", "black", "asian short waiter bartender"),
  look(20, 37, "w", "p", "d", "black", "curly headband saxophone musician pearl earrings elegant"),
  look(56, 78, "m", "pt", "m", "grey", "native beard long suit tie stern"),
  look(32, 52, "w", "pt", "l", "blond", "fortune crystal scarf ring earrings elegant"),
  look(25, 42, "m", "p", "m", "black brown", "indian arab hat explorer stubble"),
  look(23, 39, "w", "p", "d", "black", "nurse cap uniform gentle"),
];
