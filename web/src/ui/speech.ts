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
 */
export function readSpeech(message: string): Run[][] {
  return message
    .split(/\n[^\S\n]*\n\s*/)
    .map((paragraph) => readParagraph(paragraph.trim()))
    .filter((runs) => runs.length > 0);
}

/** Whether a star that begins a line has a partner in it. In a list it has none. */
function holdsLine(text: string, at: number): boolean {
  if (at > 0 && text[at - 1] !== "\n") return false;
  const end = text.indexOf("\n", at);
  const next = text.indexOf("*", at + 1);
  return next > 0 && (end < 0 || next < end) && !letter.test(text[next + 1] ?? " ");
}

function readParagraph(text: string): Run[] {
  const runs: Run[] = [];
  let speech = false;
  let strong = false;
  let em = false;
  let held = "";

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
      } else held += marker;
      at += marker.length;
    } else if (char === "“" || char === "”" || char === '"') {
      const opens = char === "“" || (char === '"' && !speech && !letter.test(before));
      if (opens && !speech) {
        flush();
        speech = true;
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
  return runs;
}
