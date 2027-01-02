import { fold, wordsIn } from "../search/words";

// What the person's own words ask for. Never use these on what an AI wrote: the buttons
// that it offers are its words too.

const KIND = "(?:scenes?|scenarios?|characters?|personas?|people|person|somebody|someone|stories|story|places?|lore)";
/** Up to three words between, none of which makes it a part of something that is there. */
const BETWEEN = "(?:(?!of\\b|to\\b|for\\b|in\\b|the\\b|about\\b)[\\p{L}\\p{N}’'-]+[\\s,]+){0,3}";
const MANY = "(?:an?|some|one|two|three|four|\\d)";
/** What belongs to something that is there, or is no thing of the app at all. “A thief with a secret” is somebody. */
const PART =
  "(?:list|summar(?:y|ie)|recap|map|picture|image|portrait|cop(?:y|ie)|change|version|backup|name|title|line|joke|suggestion|plan|table|note|link|voice|password|opening|greeting|message|repl(?:y|ie)|answer|letter|poem|song|description|section|trait|secret|example|backstor(?:y|ie)|histor(?:y|ie)|event|hint|wish|wishe|limit|ending|paragraph|sentence|word|idea|question)s?";
const BEFORE = "(?:(?!(?:with|who|whose|that|and|of|for|from|in|on)\\b)[\\p{L}’'-]+[\\s,]+){0,3}";
const NEW = new RegExp(
  `\\b(?:new|another|one more|an?\\s+(?:second|third|fourth))\\s+${BETWEEN}${KIND}\\b|\\b(?:make|create|invent|write|draft|design|generate|come up with)\\s+(?:me\\s+|up\\s+)?(?:${MANY}\\s+${BETWEEN}${KIND}|some(?:one|body))\\b|\\b(?:make|create|invent|write|draft|design)\\s+me\\s+an?\\s+(?!${BEFORE}${PART}\\b)\\p{Ll}`,
  "iu",
);
/** “Don't look at my other scenes” points at nothing. */
const NOT = /\b(?:don['’]?t|do not|without|not|never|no|instead of|rather than|vs)\b[^.!?;\n]*/giu;
/** “How do I delete a story?” wants an explanation. */
const HOW = /\b(?:how|where) (?:do|does|can|could|would|should|to)\b[^.!?;\n]*/giu;
/** “Remove Ivo from The Quay” changes a scene. “From my collection” is where all of theirs is. */
const TAKES_OUT =
  /\bremov(?:e|ing)\b[^.!?;\n]*?\bfrom (?!here\b|yours\b|innkeeper\b|(?:my|the) (?:whole |entire )?(?:account|app|collection|librar(?:y|ies)|lists?|characters?|scenes|stories|personas?|lore(?:books?)?|things|stuff)\b(?!['’]))[^.!?;\n]*/giu;
/** Ends the thought: “start fresh”, but not “start fresh with her backstory”. */
const THERE_ENDS = "(?=\\s*(?:$|[.!?,;:)\\n]|(?:and|now|here|again|please|so|by)\\b))";
/** The person wants something of theirs gone. English only: in another language Keeper says
 * where they can do it by hand. It lets Keeper show a card and look at all that they have. */
const CLEARS =
  /\b(?:delet(?:e|es|ing)|eras(?:e|ing)|get(?:ting)? rid of|(?:clear|clean)(?:ing)? (?:out|up|away)|throw(?:ing)? (?:out|away|it all|everything)|remov(?:e|ing) (?:all|both|these|those|them|every|everything|every(?:one|body)|my|the (?:characters?|stor(?:y|ies)|scenes?|personas?|lore(?:books?)?|duplicates?|doubles?|copies|extras?|others?|rest|old|unused|empty)))\b/iu;
/** These are said in a story as well, so they do not count where somebody new is asked for. */
const CLEARS_ALL = new RegExp(
  `\\b(?:wip(?:e|ing)\\b(?![^.!?;\\n]*\\boff\\b)|nuk(?:e|ing)\\b|(?:clear|clean)(?:ing)? (?:all|everything|it all|the whole|my (?:whole |entire )?(?:account|collection|library|lists?|characters?|scenes?|stor(?:y|ies)|personas?|lore(?:books?)?|things|stuff)(?!['’]))\\b|(?:clean slate|start(?:ing)? (?:from (?:scratch|zero)|fresh|all over))${THERE_ENDS})`,
  "iu",
);
/** “Remove Ivo”, but not “remove Ivo's beard”, which is a change. */
const REMOVES_NAMED = /\b[Rr]emov(?:e|ing) \p{Lu}[\p{L}-]*(?!['’\p{L}])/u;
export const wantsCleared = (words: string): boolean => {
  const rest = words.replace(NOT, " ").replace(HOW, " ").replace(TAKES_OUT, " ");
  return CLEARS.test(rest) || REMOVES_NAMED.test(rest) || (CLEARS_ALL.test(rest) && !NEW.test(rest));
};
/** They said themselves that all there is should go. An AI can say so of a wish for less. */
const SAYS_ALL = /\b(?:everything|all of (?:it|them|this|that)|(?:it|them|this|that) all|all (?:my|the) (?:stuff|things)|(?:whole|entire|my) (?:account|collection|library)|clean slate|from (?:scratch|zero)|start(?:ing)? (?:fresh|all over)|wip(?:e|ing)|nuk(?:e|ing))\b/iu;
export const saysAll = (words: string): boolean => SAYS_ALL.test(words);
/** “Both”, “these”, “my scenes”: more than one is meant. */
const SAYS_MANY = /\b(?:both|all|every|each|these|those|them|scenes|stories|characters|copies|duplicates|doubles|lorebooks)\b/iu;
/** “My old scene”, “the other one”: one of several is meant. */
const SAYS_WHICH = /\b(?:old|older|oldest|new|newer|newest|first|last|second|other|wrong|one of)\b(?!\s+(?:\p{L}+\s+){0,2}(?:ones|scenes|stories|characters|copies|duplicates|lorebooks)\b)/iu;
export const saysMany = (words: string): boolean => SAYS_MANY.test(words) && !SAYS_WHICH.test(words);
const SAYS_HOME = /\b(?:scenes?|stor(?:y|ies)|chats?|roleplays?|rps?)\b/iu;
/** “My new scene”: one of them is meant, whatever the AI made of it. */
export const saysOneHome = (words: string): boolean => /\b(?:scene|story|chat|roleplay|rp)\b/iu.test(words) && !saysMany(words) && !saysAll(words);
/** They speak of a scene or story at all. */
export const saysHome = (words: string): boolean => SAYS_HOME.test(words);
const EXCEPT = /\b(?:except(?:ing)?(?: for)?|excluding|apart from|aside from|other than|but not|(?:all|every(?:thing|one|body)) but|keep|leave)\b([^.!?;\n]*)/giu;
/** What the person wants to keep, in their own words: “everything except Vera”. */
export const exceptIn = (words: string): string => [...words.matchAll(EXCEPT)].map(([, rest]) => rest).join("\n");
const TAKES_BACK = /\b(?:no|nope|not|don['’]?t|never ?mind|stop|wait|hold on|keep|leave|instead|forget it|cancel|undo|changed my mind)\b/iu;
/** “No, keep them”. */
export const takesBack = (words: string): boolean => TAKES_BACK.test(words);
const ALL_OF_IT = /\b(?:all|every(?:thing|one|body)|them|both|those|these|it)\b/iu;
/** “Yes” or “everything I built”, after the person typed that they want something deleted. */
export const goesOnClearing = (words: string): boolean => !takesBack(words) && (YES.test(words) || ALL_OF_IT.test(words));
/** “Shall I delete them?” */
export const offersToClear = (text: string): boolean => (text.match(/[^.!?\n]+\?/gu) ?? []).some(wantsCleared);
const YES = /^\P{L}*(?:yes|yeah|yep|yup|sure|ok|okay|please|go ahead|go on|do it|do that|do so|of course|all of them|both of them)\b/iu;
/** A yes that opens no card, because nobody typed what should go. */
export const isPlainYes = (words: string): boolean => YES.test(words) && !wantsCleared(words);

/** Something that is there already, or a wish to look for it. */
const THERE =
  /\b(?:my|mine|our|ours|this|these|here|existing|already|saved|based on|the story|look|find|search|read|show|list|change|edit|which)\b/iu;
/** “called Ondra” is a name to give, and not somebody to look for. */
const GIVEN = /\b(?:called|named|names?(?: is| are)?)\s+\p{Lu}[\p{L}’'-]*(?:(?:,\s*|\s+and\s+|\s+)\p{Lu}[\p{L}’'-]*)*/gu;
/** A name inside a sentence. */
const NAME = /[\p{Ll}\p{N},;:]\s+["“']?(?!I\b)\p{Lu}\p{Ll}/u;

/** Whether it points at something that the person has, so that a look at it may help. */
export function points(words: string): boolean {
  const rest = words.replace(NOT, " ");
  return THERE.test(rest) || NAME.test(rest.replace(GIVEN, " "));
}

/** “Make my wife Clara, a baker”: somebody of the person's, told of as nobody is whom one has
 * already. “Make my wife older” is a change. */
const MY_OWN =
  /^\W*(?:[Pp]lease |[Nn]ow )?(?:[Mm]ake|[Ww]rite|[Cc]reate|[Dd]raft|[Gg]ive) (?:me )?my (?:\p{L}+ ){0,2}?(?:wife|husband|partner|girlfriend|boyfriend|ex|brother|sister|twin|son|daughter|mother|father|mom|mum|dad|uncle|aunt|cousin|boss|friend|neighbou?r|rival|teacher|roommate|colleague)(?: \p{Lu}[\p{L}’'-]*){0,2}(?=, an? |,? who |,? whose |\s*[.!]?\s*$)/u;

/** Asks for something new, and points at nothing. In doubt, and in other languages, it says no.
 * `theirs` are names of people whom they have. */
export function wantsNew(words: string, theirs: readonly string[] = []): boolean {
  const [own] = MY_OWN.exec(words) ?? [];
  // What they are like may be about the person too.
  if (own) return !theirs.some((name) => isNamedIn(name, own)) && !points(words.slice(own.length).replace(/\bmy\b/giu, "a"));
  return NEW.test(words) && !points(words);
}

/** Only wants to hear something: “read my story and tell me what Marta did”. */
const TELLS = /^\W*(?:(?:ok(?:ay)?|hey|hi|so|now|and|please|just|keeper|can you|could you|would you|will you|i want you to|i need you to)\W+)*(?:read|tell|explain|summari[sz]e|recap|remind|look|search|find|show|list|check|what|who|where|when|why|how|do|does|did|is|are)\b/iu;
const MAKES = /\b(?:make|write|draft|create|build|invent|add|change|edit|update|fix|rewrite|give|turn|put|flesh|fill|new)\b/iu;
export const wantsTelling = (words: string): boolean => TELLS.test(words) && !MAKES.test(words.replace(NOT, " "));

/** “Can you add voices?” is a wish, though it ends like a question. */
const ASKS_TO = /\b(?:can|could|would|will) (?:you|keeper)\b[^.!?;\n]*/giu;
export const asksToMake = (words: string): boolean => (words.match(ASKS_TO) ?? []).some((one) => MAKES.test(one));

/** Means what happens in a story of theirs. */
const STORY = /\b(?:stor(?:y|ies)|rp|role-?plays?|chats?|messages?|so far|happen(?:s|ed|ing)?|last (?:night|time|scene|message)|(?:we|i|they) (?:just )?(?:met|saw|did|found|left|went|were|was|talked|said))\b/iu;
export const meansStory = (words: string): boolean => STORY.test(words.replace(NOT, " "));

/** The words without these names, as they are written there. */
export function withoutNames(words: string, names: Iterable<string>): string {
  const all = new Set([...names].flatMap((name) => name.match(/[\p{L}\p{N}]+/gu) ?? []));
  return words.replace(/[\p{L}\p{N}]+/gu, (word) => (all.has(word) ? "" : word));
}

/** A wish to look beyond what is open. */
const WIDE =
  /\b(?:my|mine|our|ours|other|others|all|any|every|existing|already|saved|collection|librar(?:y|ies)|published|find|search|look for|look up|which|list|do i have|have i)\b/iu;
export const looksWide = (words: string): boolean => WIDE.test(words.replace(NOT, " "));

/** More than one person may be meant. */
const SEVERAL =
  /\b(?:two|three|four|five|six|both|each|some|several|few|couple|pair|many|more|and|others|people|characters|personas|cast|crew|family|group|siblings|twins|scenes?|scenarios?|story|stories|[2-9]|1\d)\b/iu;
export const wantsSeveral = (words: string): boolean => SEVERAL.test(words.replace(NOT, " "));

/** Somebody new who belongs into the scene that this talk is about: “add a cook”, “two people for it”. */
const FOR_SCENE = /\b(?:th(?:at|is|e)|my|same|new) (?:[\p{L}-]+ )?(?:scenes?|scenarios?|stor(?:y|ies)|settings?)\b|\b(?:to|for|in|into|join(?:s|ing)?) (?:it|them|there)\b|\b(?:add|more)\b/iu;
export const isForScene = (words: string): boolean => FOR_SCENE.test(words.replace(NOT, " "));
/** “Now a scene with them.” */
export const meansThem = (words: string): boolean => /\b(?:them|they|both|these|those)\b/iu.test(words.replace(NOT, " "));
const STAYS_OUT = /\b(?:not|never|don['’]?t|without|outside|nothing)\b[^.!?;\n]{0,40}\b(?:scenes?|scenarios?|stor(?:y|ies)|in it|into it|to it)\b|\b(?:separate(?:ly)?|unrelated)\b/iu;
export const staysOutOfScene = (words: string): boolean => STAYS_OUT.test(words);

const NUMBERS = ["five", "six", "seven", "eight"];
/** How many people the person asked for, if that is more than usual. */
export function howMany(words: string): number {
  const all = words.toLowerCase().match(/\b(?:[5-8]|five|six|seven|eight)\b/g) ?? [];
  return Math.max(0, ...all.map((one) => Number(one) || NUMBERS.indexOf(one) + 5));
}

/** What an AI writes that means to show a draft, and may have shown none. Only its own words. */
const SAYS_DRAFT =
  /\bI(?:['’](?:ve|ll|m)| have| will| am)?(?: \p{L}+)? (?:draft(?:ed|ing)?|wr(?:ite|iting|itten|ote)|ma(?:de|ke|king)|creat(?:e|ed|ing)|updat(?:e|ed|ing)|add(?:ed|ing)?|chang(?:e|ed|ing)|rewr(?:ite|iting|itten|ote))\b|\b(?:the|your|an?|this|these|new|updated) (?:drafts?|cards?)\b|(?<!\b(?:nothing|nobody|none) )\b(?:is|are|stands?) (?:now |all |also |both )?drafted\b|\bdrafts? (?:is|are|stands?)\b|\bon (?:the|your) screen\b/iu;
/** It says that a draft is there already, whatever it asks behind that. */
const CLAIMS_DRAFT = /\bI(?:['’]ve| have)(?: \p{L}+)? (?:drafted|(?:put|made|set|written|prepared)(?: up| together)? (?:an?|the|both|two|your) (?:\p{L}+ )?drafts?)\b/iu;
export const claimsDraft = (text: string): boolean => CLAIMS_DRAFT.test(text.replace(NOT, " "));
export const saysDraft = (text: string): boolean => SAYS_DRAFT.test(text.replace(NOT, " "));

/** For the line in square brackets before the person's words. A name or a line can be
 * somebody else's, and must not end it and go on as if the person said it. */
export const inBrackets = (text: string): string => text.replace(/[[\]“”]/g, "").replace(/\s+/g, " ").trim();

/** The words without the lines that stand in `given` too. */
export function withoutLines(words: string, given: string): string {
  const known = new Set(given.split("\n").map((line) => line.trim()));
  return words.split("\n").filter((line) => !known.has(line.trim())).join("\n");
}

/** What small models call people whom they have not thought of yet. */
const NOBODY = /^(?:name|friend|guest|member|role) ?\d+$|^(?:new )?(?:man|woman|person|character|figure|stranger|npc)(?:\d+| (?:\d+|[a-d]|one|two|three|four|five))$|^new (?:man|woman|person|character|figure|stranger|npc)$|^(?:character|person|npc)$|_/i;

/** “CharacterA”, and not “Mana”. */
const LETTERED = /^(?:[Cc]har(?:acter)?|[Pp]erson|[Ff]riend|[Gg]uest|[Mm]ember|[Rr]ole|[Nn]pc|NPC) ?(?:[A-H]|[Oo]ne|[Tt]wo|[Tt]hree|[Ff]our|[Ff]ive|\d+)$/;

/** “The director” of the person's words, who gets a name once somebody is drafted. */
export const isRole = (name: string, words: string): boolean => {
  const plain = name.trim().toLowerCase().replaceAll("_", " ").replace(/^(?:the|an?) /, "");
  // “Son 1” and “Son 2” are the two sons.
  const one = plain.replace(/ ?(?:\d+|one|two|three|four|five)$/, "");
  const role = one.replace(/[^\p{L}\p{N} ]/gu, ".") + (one === plain ? "" : "s?");
  return one.length > 2 && new RegExp(`(?<!\\p{L})(?:[Tt]he|[Aa]n?|[Mm]y|[Hh]is|[Hh]er|[Tt]heir|[Tt]wo|[Tt]hree|[Ff]our|[Ff]ive|\\d+) (?:\\p{Ll}+ )?${role}(?!\\p{L})`, "u").test(words);
};

/** Whom the person plays. The app has them already, whatever scene they are in. */
export const isPlayer = (name: string): boolean => /^\W*(?:user|you|the player)\W*$/i.test(name);
export const isNobody = (name: string): boolean => NOBODY.test(name.trim()) || LETTERED.test(name.trim());

/** Too common to name one thing by. */
const COMMON = new Set(["the", "and", "with", "from", "scene", "scenes", "story", "stories", "character", "characters", "persona", "lore", "place", "person", "new", "make", "that", "this", "what", "who", "how", "you", "for"]);

/** “Don't read Gable, look at Marta” asks about Marta alone. “Why don't you read it?” asks. */
const LEAVE =
  /\b(?:don['’]?t|do not|never|not|without)\s+(?!you\b)(?:\p{L}+\s+){0,2}?(?:read|reading|look|looking|open|opening|search|searching|use|using|touch|touching|ask|asking|need|want|include|including)\b(?:(?!\b(?:but|only|instead|just)\b)[^.!?;,\n])*/giu;

/** Only what the person wants left alone in these words. */
export const noesIn = (words: string): string[] => words.match(LEAVE) ?? [];

/** Whether the newest of these messages with its name wants it left alone. */
export function isLeftAlone(name: string, messages: readonly string[]): boolean {
  const newest = messages.findLast((one) => isIn(name, one));
  return newest !== undefined && !isNamedIn(name, newest);
}

/** Whether the person wrote its name or a word of it, other than to have it left alone. */
export const isNamedIn = (name: string, words: string): boolean => isIn(name, words.replace(LEAVE, " "));
function isIn(name: string, words: string): boolean {
  // Words in quotes would count as one.
  const written = new Set(wordsIn(words.replace(/["“”„«»]/g, " ")).map((one) => fold(one)));
  return wordsIn(name).some((one) => {
    const word = fold(one);
    return [...word].length > 2 && !COMMON.has(word) && written.has(word);
  });
}

/** The person says what somebody is called beside their name. In doubt, and in other languages
 * than these, it says no, and they fill the box by hand. */
const NICKNAME =
  /\b(?:nick ?names?|goes by|go by|known as|a\.?k\.?a\.?|short for|(?:call|calls|called|calling|call['’]s) (?:him|her|them|me|it)|spitznamen?|nenn(?:t|en) (?:ihn|sie|mich|ihm))\b/iu;
/** Then it is no name that everybody may know. */
const HIDDEN_NAME = /\b(?:secret(?:ly)?|false|fake|alias|undercover|nobody (?:knows|may know)|no one knows|hides|hiding|geheim\w*|falsche[rn]?)\b/iu;
export const givesNickname = (words: string): boolean => NICKNAME.test(words);
/** Whether they wrote this name as one. `hidden` if it seems to be a secret or a false one. */
export function nicknameIn(name: string, messages: readonly string[]): "given" | "hidden" | undefined {
  const plain = fold(name.trim());
  const isThere = (words: string) => ` ${fold(words).replace(/[^\p{L}\p{N}]+/gu, " ")} `.includes(` ${plain.replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `);
  const those = plain ? messages.flatMap((one) => one.split(/[.!?\n]+/u)).filter((one) => NICKNAME.test(one) && isThere(one)) : [];
  if (!those.length) return undefined;
  // “Goes by Anna, but her real name is Mara” gives Anna, and not Mara.
  const isReal = (one: string) => fold(one).split(/\b(?:real|true) name\b/u).slice(1).some((after) => after.replace(/^\W*(?:is|was|it)?\W*/u, "").startsWith(plain));
  return those.some((one) => HIDDEN_NAME.test(one) || isReal(one)) ? "hidden" : "given";
}

/** Whether a title says that its text is meant to stay unknown, in the languages that people
 * here are likely to write in. Whatever is missed still says who reads it. */
export const isSecret = (title: string) =>
  /\b(secrets?|secretos?|segret[io]|segredos?|sekret\w*|geheim\w*|verborgen\w*|hidden|hid(e|es|ing))\b/i.test(title);

/** “Draw the school as it's described”, “make a map of our village”: the whole place at once.
 * In doubt, and in other languages, it says no, and the AI can still say so. */
const ASKS = /^\W*(?:(?:please|now|ok(?:ay)?|can|could|would|you|just|i|want|to|let['’]?s)\W+){0,6}(?:re)?(?:draw|sketch|make|create|build|plan|lay out|map out)\b/i;
const WHOLE = /\b(?:(?:as|like|how|the way)\s+(?:(?:it|they|that)(?:['’]?s|\s+is|\s+are|\s+was)?\s+)?(?:been\s+)?(?:described|written)|(?:from|by|after|matching)\s+(?:its|the|their)\s+description|map\s+(?:of|for|with))\b/i;
export const drawsWhole = (words: string): boolean => ASKS.test(words) && WHOLE.test(words);
