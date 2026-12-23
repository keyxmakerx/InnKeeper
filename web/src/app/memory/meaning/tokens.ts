/** The part of the model's token file that is needed here. */
export interface TokenFile {
  model: { vocab: Record<string, number> };
}

/** The model was trained on this much and no more. */
const MOST_TOKENS = 256;
/** Of one word. A longer one is no word. */
const LONGEST = 100;

const CONTROL = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\uFFFD]/gu;
const ACCENTS = /\p{Mn}/gu;
/** Each sign is a word of its own, and so is each Chinese character. */
const WORDS = /[!-/:-@[-`{-~\p{P}]|[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2FA1F}]|[^\s!-/:-@[-`{-~\p{P}\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2FA1F}]+/gu;

/** Cuts text into the numbers that the model reads, as BERT does. */
export class Tokens {
  private readonly vocab: ReadonlyMap<string, number>;
  private readonly unknown: number;
  private readonly start: number;
  private readonly end: number;

  constructor({ model }: TokenFile) {
    this.vocab = new Map(Object.entries(model.vocab));
    this.unknown = this.vocab.get("[UNK]")!;
    this.start = this.vocab.get("[CLS]")!;
    this.end = this.vocab.get("[SEP]")!;
  }

  of(text: string): number[] {
    const plain = text
      .replace(/[\t\n\r]/g, " ")
      .replace(CONTROL, "")
      .normalize("NFD")
      .replace(ACCENTS, "")
      .toLowerCase();
    const found = [this.start];
    for (const [word] of plain.matchAll(WORDS)) {
      found.push(...this.parts(word));
      if (found.length >= MOST_TOKENS) break;
    }
    return [...found.slice(0, MOST_TOKENS - 1), this.end];
  }

  /** The longest parts that are known, from the front. */
  private parts(word: string): number[] {
    const letters = [...word];
    if (letters.length > LONGEST) return [this.unknown];
    const found: number[] = [];
    for (let from = 0; from < letters.length; ) {
      let to = letters.length;
      let known: number | undefined;
      for (; to > from; to -= 1) {
        const part = (from > 0 ? "##" : "") + letters.slice(from, to).join("");
        known = this.vocab.get(part);
        if (known !== undefined) break;
      }
      if (known === undefined) return [this.unknown];
      found.push(known);
      from = to;
    }
    return found;
  }
}
