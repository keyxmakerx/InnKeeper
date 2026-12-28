/**
 * Writes somebody new from one sentence, for the page where they are made. There is no
 * conversation: only that sentence and the rules go to the AI, nothing that the person
 * has saved. Nothing is saved here either.
 */
import type { Reader } from "../../protocol/Reader";
import type { Trait } from "../../protocol/Trait";
import { AiError, readerOf, stream } from "../ai";
import type { Choice } from "../ai/mine.svelte";
import { wantedIn } from "./desk";
import { readerFor } from "./drafts.svelte";
import { somebodyInstructions } from "./instructions";
import { readDrafts, wholeParts } from "./plain";
import { isSameTitle, meantFor, tidy, usualSections } from "./tidy";
import { wordsForTrait } from "./traits";

/** All of them can be empty, but not every one. */
export interface Somebody {
  name: string;
  /** Only if a number was given. */
  age: number | null;
  line: string;
  sections: { title: string; text: string; reader: Reader }[];
  traits: Trait[];
  examples: string;
  opening: string;
}

/** More do not show. */
const MOST_TRAITS = 2;
/** Enough for all the parts. A model that gets stuck would write on and on. */
const LONGEST_REPLY = 2_500;
const SMALL_CONTEXT = 8_192;

/** What ended an answer too early. Those parts are here that were finished by then. */
export type Cut = { cut?: AiError | "stopped" };

/** Throws an `AiError`, also if the answer holds nobody. After a stop it throws the signal's
 * reason, unless something of them was finished. */
export async function writeSomebody(sentence: string, choice: Choice, signal: AbortSignal): Promise<Somebody & Cut> {
  const { target } = choice;
  const context = choice.context_tokens ?? SMALL_CONTEXT;
  const chat = {
    messages: [
      { role: "system" as const, content: somebodyInstructions() },
      { role: "user" as const, content: sentence },
    ],
    params: { max_tokens: Math.min(LONGEST_REPLY, Math.floor(context / 2)) },
    background: "form" as const,
    context,
  };
  let answer = "";
  try {
    for await (const event of stream(target, chat, [readerOf(target)], signal)) {
      if (event.type === "delta") answer += event.text;
    }
  } catch (thrown) {
    const isRefused = thrown instanceof AiError && thrown.problem === "refused";
    const those = isRefused ? undefined : somebodyIn(wholeParts(answer));
    if (!those?.sections.length || !(signal.aborted || thrown instanceof AiError)) throw thrown;
    return { ...those, cut: thrown instanceof AiError ? thrown : "stopped" };
  }
  const somebody = somebodyIn(answer);
  if (!somebody) throw new AiError("service_failed");
  return somebody;
}

/** The first character in an answer. */
export function somebodyIn(answer: string): Somebody | undefined {
  const written = readDrafts(answer, "character").drafts.find(({ kind }) => kind === "character");
  if (!written) return undefined;
  const wanted = tidy(wantedIn(written.wanted));
  const age = /^\d+$/.test(wanted.age ?? "") ? Number(wanted.age) : null;
  const usual = usualSections("character");
  const somebody: Somebody = {
    name: wanted.name?.trim() ?? "",
    age,
    line: wanted.line?.trim().replace(/\s+/g, " ") ?? "",
    sections: wanted.sections.map(({ title, text, reader }) => {
      const known = usual.find((one) => isSameTitle(one.title, title));
      // Whatever the AI wanted for fewer readers never goes to more.
      const given = known && (meantFor(reader, known.reader) ?? known.reader);
      return { title: known?.title ?? title.trim(), text: text.trim(), reader: given ?? readerFor("character", reader) };
    }),
    traits: (wanted.traits ?? [])
      .flatMap((one) => {
        const words = wordsForTrait({ ...one, name: one.name.trim().replace(/\.+$/, "") }, age);
        return "problem" in words || one.off || !words.name ? [] : [words];
      })
      .slice(0, MOST_TRAITS),
    examples: wanted.examples?.trim() ?? "",
    opening: wanted.opening?.text.trim() ?? "",
  };
  const { name, line, sections, examples, opening } = somebody;
  return name || line || sections.length || examples || opening ? somebody : undefined;
}
