/** A stretch of text that looks the same throughout. */
export type Run = {
  text: string;
  /** Said aloud, so it takes the speaker's colour. */
  speech: boolean;
  strong: boolean;
  em: boolean;
  /** A web address. Shown as text, because a link can carry private words out. */
  address: boolean;
};

const ADDRESS = /https?:\/\/[^\s<>"“”*]+/y;
const PLAIN = /[^*_"“”h]+/y;
const letter = /[\p{L}\p{N}]/u;

/**
 * Splits a message into paragraphs of runs: “speech”, *emphasis* and **strong**.
 * Anything else, HTML included, stays the text it is. One pass and no
 * backtracking, so text from outside cannot make it slow.
 *
 * A mark that is never closed changes nothing. Speech may stay open while it is
 * `arriving`, and where the next paragraph goes on with it, as in books.
 */
export function readSpeech(message: string, arriving = false): Run[][] {
  const paragraphs = message.split(/\n[^\S\n]*\n\s*/).map((one) => one.trim());
  return paragraphs
    .map((one, index) => {
      const next = paragraphs[index + 1];
      return readParagraph(one, next === undefined ? arriving : /^["“]/.test(next));
    })
    .filter((runs) => runs.length > 0);
}

/** Whether a star that begins a line has a partner in it. In a list it has none. */
function holdsLine(text: string, at: number): boolean {
  if (at > 0 && text[at - 1] !== "\n") return false;
  const end = text.indexOf("\n", at);
  const next = text.indexOf("*", at + 1);
  return next > 0 && (end < 0 || next < end) && !letter.test(text[next + 1] ?? " ");
}

function readParagraph(text: string, mayStayOpen: boolean): Run[] {
  const runs: Run[] = [];
  let speech = false;
  let strong = false;
  let em = false;
  let held = "";
  const opener = { strong: "", em: "" };
  /** The first run since each of them began. */
  const since = { speech: 0, strong: 0, em: 0 };

  const flush = (address = "") => {
    if (held) runs.push({ text: held, speech, strong, em, address: false });
    if (address) runs.push({ text: address, speech, strong, em, address: true });
    held = "";
  };
  // A marker with no partner after it is only a character.
  const last = {
    "*": text.lastIndexOf("*"),
    _: text.lastIndexOf("_"),
    "**": text.lastIndexOf("**"),
    __: text.lastIndexOf("__"),
  };

  let at = 0;
  while (at < text.length) {
    const char = text[at]!;
    const before = text[at - 1] ?? " ";

    if (char === "*" || char === "_") {
      const double = text[at + 1] === char;
      const marker = (double ? char + char : char) as keyof typeof last;
      const after = text[at + marker.length] ?? " ";
      const on: boolean = double ? strong : em;
      // Many write their actions as "* sits down *", with room inside the stars.
      const isRoomy: boolean = marker === "*" && !letter.test(on ? after : before);
      const opens: boolean =
        !on && last[marker] > at && (/\S/.test(after) || (isRoomy && holdsLine(text, at))) && !(char === "_" && letter.test(before));
      const closes = on && (/\S/.test(before) || isRoomy) && !(char === "_" && letter.test(after));
      if (opens || closes) {
        flush();
        if (double) strong = opens;
        else em = opens;
        if (opens) {
          since[double ? "strong" : "em"] = runs.length;
          opener[double ? "strong" : "em"] = marker;
        }
      } else held += marker;
      at += marker.length;
    } else if (char === "“" || char === "”" || char === '"') {
      const opens = char === "“" || (char === '"' && !speech && !letter.test(before));
      if (opens && !speech) {
        flush();
        speech = true;
        since.speech = runs.length;
        held = char;
      } else {
        held += char;
        if (speech && !opens) {
          flush();
          speech = false;
        }
      }
      at += 1;
    } else {
      ADDRESS.lastIndex = at;
      const address = char === "h" && !letter.test(before) && ADDRESS.exec(text)?.[0];
      if (address) {
        const clean = address.replace(/[.,;:!?)\]]{1,8}$/, "");
        flush(clean);
        at += clean.length;
      } else {
        PLAIN.lastIndex = at;
        const plain = PLAIN.exec(text)?.[0] ?? char;
        held += plain;
        at += plain.length;
      }
    }
  }
  flush();
  if (speech && !mayStayOpen) for (const run of runs.slice(since.speech)) run.speech = false;
  // The later one first, so that the place of the other stays right.
  const open = [...(strong ? ["strong" as const] : []), ...(em ? ["em" as const] : [])];
  for (const kind of open.sort((one, two) => since[two] - since[one])) {
    const loose = runs.slice(since[kind]);
    for (const run of loose) run[kind] = false;
    if (loose[0]) runs.splice(since[kind], 0, { ...loose[0], text: opener[kind], address: false });
  }
  return runs;
}
