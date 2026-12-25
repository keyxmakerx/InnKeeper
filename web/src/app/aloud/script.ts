import { readSpeech } from "../../ui/speech";

/** Whoever tells the story, next to the ids of its people. */
export const NARRATOR = "narrator";

/** What is said in one go, by one voice. */
export type Part = {
  text: string;
  /** The person who says it, or `NARRATOR`. */
  who: string;
  /** Seconds of silence before it. */
  pause: number;
};

export type Person = { id: string; name: string };

export type Reading = {
  /** Whose message it is, or `NARRATOR`. */
  author: string;
  /** Everybody who may speak in it, so that a line can go to the one it names. */
  people: readonly Person[];
  /** The author reads all of it. */
  whole?: boolean;
};

/** Seconds. Voices rush over what is between sentences, so the pauses are ours. */
export const PAUSES = {
  /** “Yes,” he said, “but…” belongs together, and so does a sentence that was cut. */
  within: 0.2,
  sentence: 0.4,
  /** Somebody else begins. */
  turn: 0.5,
  paragraph: 0.85,
  scene: 1.8,
} as const;

/** Longer sentences are cut where one would breathe. */
const LONG = 240;
/** So much without any mark leaves no breath, so a comma is put in. */
const BREATHLESS = 90;
/** Two sentences shorter than this together are said in one go: alone, a few words sound flat. */
const SHORT = 80;

const SAID = /[\p{L}\p{N}]/u;
const LETTER_LAST = /[\p{L}\p{N}]$/u;
const SMALL_FIRST = /^\p{Ll}/u;
/** No sentence ends here, although it looks like it. */
const GOES_ON = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|St|Prof|Sr|Jr|vs|e\.g|i\.e|\p{Lu})\.$/iu;
const SENTENCE_ENDS = /(?<=[.!?…]['’)]*)\s+|(?<=[。！？])/u;
const JOINS = "and|but|then|so|because|while|when|until|where|which|before|after|though|or|as";

/** Splits a message into what is said one after the other, and by whom. */
export function script(message: string, { author, people, whole = false }: Reading): Part[] {
  const names = namesOf(people, message);
  const parts: Part[] = [];
  let pause = 0;
  // Many write one block, others a line for each thought. Both kinds of break count.
  const lines = quoted(message).split(/\n+/);
  const acted = playedInStars(lines);
  let last: string | undefined;
  let waiting: string | undefined;
  for (const line of lines) {
    if (!SAID.test(line)) {
      // Only a line of stars or dashes begins a new scene. An empty one does not.
      if (/\S/.test(line) && parts.length > 0) pause = PAUSES.scene;
      continue;
    }
    if (parts.length > 0) pause = Math.max(pause, PAUSES.paragraph);
    const labelled = labelOf(line, names);
    const label = labelled.label ?? waiting;
    // In a script, “(sighing)” behind a name is what somebody does.
    const rest = label === undefined ? line : labelled.rest.replace(/\(([^()]+)\)/g, "*$1*");
    // The name can also stand on a line of its own, above what is said.
    waiting = SAID.test(rest.replace(/\*[^*]*\*/g, "")) ? undefined : label;
    for (const { text, who } of whoSays(
      turnsOf(rest, acted, label !== undefined),
      label ?? author,
      names,
    )) {
      for (const sentence of sentences(text)) {
        const speaker = whole ? author : who;
        if (last !== undefined && last !== speaker && pause < PAUSES.paragraph) {
          pause =
            pause === PAUSES.within || SMALL_FIRST.test(sentence.text)
              ? PAUSES.within
              : PAUSES.turn;
        }
        parts.push({ text: sentence.text, who: speaker, pause });
        pause = sentence.after;
        last = speaker;
      }
    }
  }
  return parts;
}

type Turn = { text: string; speech: boolean };
type Names = {
  id: string;
  pattern: string;
  /** “Odile says”, “says Odile”, right after what is said. */
  tag: RegExp;
  /** “Odile says:”, right before it. */
  lead: RegExp;
  start: RegExp;
}[];

/** Every kind of quotation mark as “ and ”, which cannot be mixed up. */
function quoted(message: string): string {
  let text = message.replace(/\r\n?/g, "\n");
  if (text.includes("„")) text = text.replace(/[“”]/g, "”").replace(/„/g, "“");
  if (/[«»]/.test(text)) {
    const outward = text.indexOf("»") > text.indexOf("«") && text.includes("«");
    text = text.replace(/«\s*/g, outward ? "“" : "”").replace(/\s*»/g, outward ? "”" : "“");
  }
  text = text.replace(/[「『]/g, "“").replace(/[」』]/g, "”");
  if (!/["“”]/.test(text)) {
    // Single ones, but no apostrophes: a sentence ends before the second.
    return text.replace(/(?<=^|[\s(*_])['‘](?=\S)([^\n]*?[.,!?…—-])['’](?=$|[\s)*_])/gm, "“$1”");
  }
  let open = false;
  return text.replace(/["“”\n]/g, (mark, at: number) => {
    if (mark === "\n") open = false;
    if (mark !== '"') {
      if (mark !== "\n") open = mark === "“";
      return mark;
    }
    const before = /^[\s([{*_—–-]?$/.test(text[at - 1] ?? "");
    const after = /\S/.test(text[at + 1] ?? "");
    // One that was never closed, or a stray one at the end, does not turn the rest around.
    open = before && after && !/[*_]/.test(text[at - 1] ?? "") ? true : !open;
    return open ? "“" : "”";
  });
}

/**
 * Whether this is the way of writing where *what somebody does* stands between
 * stars, and what they say stands there plainly. A thought between stars in a
 * told story looks the same, so it goes by who is called he or she.
 */
function playedInStars(lines: readonly string[]): boolean {
  if (lines.some((line) => /[“”]/.test(line))) return false;
  const runs = lines.flatMap((line) => readSpeech(line).flat());
  const all = (em: boolean) =>
    runs
      .filter((run) => run.em === em)
      .map(({ text }) => text)
      .join(" ");
  const [stars, plain] = [all(true), all(false)];
  // A single word between stars is only stressed.
  if (!runs.some(({ em, text }) => em && /\S\s+\S/.test(text)) || !SAID.test(plain)) return false;
  const others = (text: string) => {
    const words = text.match(/[\p{L}’']+/gu) ?? [];
    const told = words.filter((word) => /^(?:he|she|they|his|her|him|their|them)$/i.test(word));
    return told.length / Math.max(words.length, 1);
  };
  return others(plain) <= others(stars);
}

/** The pieces that are said and those that are told. Emphasis alone changes nothing. */
function turnsOf(line: string, acted: boolean, labelled: boolean): Turn[] {
  // Speech can go on in the next line.
  const runs = readSpeech(line, true).flat();
  // After a name and a colon, everything is said, unless marks show what is.
  const plain = labelled && !/[“”]/.test(line) && !runs.some(({ em }) => em);
  const turns: Turn[] = [];
  for (const run of runs) {
    const speech = plain || run.speech || ((acted || labelled) && !run.em && !/[“”]/.test(line));
    const text = run.address ? " " : run.text;
    const last = turns.at(-1);
    const closed = last?.speech && /”\s*$/.test(last.text);
    if (last && !closed && (last.speech === speech || !SAID.test(text))) last.text += text;
    else turns.push({ text, speech });
  }
  return turns;
}

function namesOf(people: readonly Person[], message: string): Names {
  // Some write everything small. Otherwise “will” is not Will.
  const small = !/\p{Lu}/u.test(message);
  return people.flatMap(({ id, name }) => {
    const [first = ""] = name.trim().split(/\s+/);
    const all = [...new Set([name.trim(), first])].filter((one) => one.length > 1);
    const pattern = all
      .map((one) => (small ? one.toLowerCase() : one).replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"))
      .join("|");
    return pattern ? [patternsOf(id, `(?:${pattern})(?![\\p{L}\\p{N}])`)] : [];
  });
}

/** “Odile: We’re closed.” The name is not read, the voice says who it is. */
function labelOf(line: string, names: Names): { label?: string; rest: string } {
  for (const { id, pattern } of [...names, { id: NARRATOR, pattern: "Narrator" }]) {
    const label = new RegExp(`^[\\s*_>\\[]*${pattern}[\\s*_\\]]*:[*_]*\\s*`, "iu").exec(line);
    // Stars that were opened before the name may close after what is said.
    if (label) return { label: id, rest: line.slice(label[0].length) };
  }
  return { rest: line };
}

const SAYS =
  "(?:sa(?:id|ys)|ask(?:s|ed)|repl(?:ies|ied)|answer(?:s|ed)|whisper(?:s|ed)|mutter(?:s|ed)|murmur(?:s|ed)|" +
  "shout(?:s|ed)|call(?:s|ed)|cr(?:ies|ied)|add(?:s|ed)|growl(?:s|ed)|snap(?:s|ped)|laugh(?:s|ed)|sigh(?:s|ed)|" +
  "yell(?:s|ed)|hiss(?:es|ed)|grunt(?:s|ed)|continue(?:s|d)|begins|began)";

/** Made once for each message. A long one has thousands of turns. */
function patternsOf(id: string, pattern: string): Names[number] {
  const says = `${pattern}\\s+(?:\\p{L}+\\s+)?${SAYS}`;
  return {
    id,
    pattern,
    tag: new RegExp(`^(?:${says}|${SAYS}\\s+${pattern})`, "u"),
    lead: new RegExp(`(?:^|\\s)${says}[^.!?]*[,:]$|(?:^|\\s)${pattern}:$`, "u"),
    start: new RegExp(`^${pattern}`, "u"),
  };
}

/** Gives every spoken piece of a line to somebody. Where nothing is sure, it stays with the author. */
function whoSays(turns: readonly Turn[], author: string, names: Names) {
  let current = author;
  return turns.map(({ text, speech }, at) => {
    if (!speech) return { text, who: NARRATOR };
    const after = turns[at + 1]?.speech === false ? turns[at + 1]!.text.trim() : "";
    const before = turns[at - 1]?.speech === false ? turns[at - 1]!.text.trim() : "";
    // Only the sentence that touches what is said.
    const near = before.split(SENTENCE_ENDS).at(-1) ?? "";
    const named = names.find(({ tag, lead }) => tag.test(after) || lead.test(near));
    // A narrator plays everybody, so whoever moves right before or after it speaks.
    const moving =
      author === NARRATOR &&
      (names.find(({ start }) => start.test(near)) ??
        (at === 0 ? names.find(({ start }) => start.test(after)) : undefined));
    current = named?.id ?? (moving ? moving.id : current);
    return { text, who: current };
  });
}

/** What no voice should read out. */
function clean(text: string): string {
  return (
    text
      .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
      .replace(/<\/?[a-z][^<>\n]{0,60}>/gi, " ")
      .replace(/(?<=^|\s)(?:<\/?3+|[:;=]['’]?-?[()DPpOo3|/\\]|\^_*\^|[xX]D)(?=$|[\s.,!?])/g, " ")
      .replace(
        /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[\u200d\ufe0f\u20e3]/gu,
        " ",
      )
      .replace(/[“”"*_#`~|<>[\]{}\\•⁂]/g, " ")
      // “Y-you” would be read as “why you”.
      .replace(/(?<!\p{L})(\p{L})-(?:\1-)*(?=\1)/giu, "")
      .replace(/\s*-{2,}\s*|\s+[-–]\s+/g, " — ")
      .replace(/\.{2,}/g, "…")
      .replace(/\s+/g, " ")
      .replace(/ (?=[.,!?;:…])/g, "")
      .trim()
  );
}

/** Pieces of one or two sentences, with the silence that follows each. */
function sentences(said: string): { text: string; after: number }[] {
  const found: string[] = [];
  for (const piece of clean(said).split(SENTENCE_ENDS)) {
    const last = found.at(-1) ?? "";
    const goesOn =
      GOES_ON.test(last) || (/…$/.test(last) && SMALL_FIRST.test(piece)) || !SAID.test(piece);
    if (last && goesOn) found[found.length - 1] += ` ${piece}`;
    else found.push(piece);
  }
  const pieces: { text: string; after: number }[] = [];
  let pair = false;
  for (const one of found) {
    if (!SAID.test(one)) continue;
    // Without a mark at its end, a voice stays up in the air.
    const sentence = air(LETTER_LAST.test(one) ? `${one}.` : one);
    const last = pieces.at(-1);
    pair = !pair && last !== undefined && last.text.length + sentence.length < SHORT;
    if (pair) last!.text += ` ${sentence}`;
    else pieces.push(...cut(sentence).map((text) => ({ text, after: PAUSES.within })));
    pieces.at(-1)!.after = /[,;:—–-]$/.test(sentence) ? PAUSES.within : PAUSES.sentence;
  }
  return pieces;
}

/** Puts commas into a long run of words that has none. */
function air(sentence: string): string {
  return sentence
    .split(/(?<=[,;:—–…])/)
    .map(function breathe(run): string {
      if (run.length <= BREATHLESS) return run;
      const at = nearest(run, new RegExp(`\\s(?=(?:${JOINS})\\s)`, "gi"), 0);
      return at === undefined ? run : `${breathe(run.slice(0, at))},${breathe(run.slice(at))}`;
    })
    .join("");
}

/** Cuts a long sentence near its middle: after a clause if it can, else between words. */
function cut(text: string): string[] {
  // A figure is a whole word when it is said.
  if (text.length + 6 * (text.match(/\p{Nd}/gu)?.length ?? 0) <= LONG) return [text];
  const at =
    nearest(text, /[;—–…]\s*|:\s+/g) ??
    nearest(text, /,\s+|[、，]\s*/g) ??
    nearest(text, /\s/g) ??
    Math.floor(text.length / 2);
  return [...cut(text.slice(0, at).trim()), ...cut(text.slice(at).trim())];
}

/** Behind the match nearest to the middle, or before it. None at the very ends. */
function nearest(text: string, pattern: RegExp, behind = 1): number | undefined {
  const ends = [...text.matchAll(pattern)]
    .map(({ index, 0: found }) => index + found.length * behind)
    .filter((end) => end > text.length / 5 && end < (text.length * 4) / 5)
    .sort((a, b) => Math.abs(a - text.length / 2) - Math.abs(b - text.length / 2));
  return ends[0];
}
