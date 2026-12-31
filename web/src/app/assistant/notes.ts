/**
 * What the person should know about a draft before they keep it. The cards in Keeper's window
 * and the page of a new story say the same.
 */
import { GROWN, isDraftedYoung } from "./ages";
import type { Field } from "./apply";
import { type Draft, labelOf } from "./drafts.svelte";
import { NAME } from "./name";
import { givenAway, losesMost, sayYou, tellSecrets, worthSaying } from "./tidy";

export interface DraftNote {
  id: string;
  text: string;
}

const listed = new Intl.ListFormat("en", { type: "conjunction" });
const names = (those: readonly Field[]) => those.map((one) => `“${labelOf(one)}”`).join(", ");

/** What is written speaks against this age. */
export const isDoubtful = ({ start, fields }: Draft, { what, aging, own }: Field): boolean =>
  aging ? aging.isDoubtful : what === "age" && !own && isDraftedYoung(start, fields.flatMap(({ text, state }) => (state === "gone" ? [] : [text])));

/** An age that nothing says, or that what is written speaks against. A story counts as one
 * for grown-ups by such ages, so it is kept only by a press of its own. */
export const needsLook = (draft: Draft, one: Field): boolean =>
  Number(one.text) >= GROWN && (!!one.aging?.isGuess || isDoubtful(draft, one));

/** Voices alone hold nothing that a trick could smuggle in. */
export const isCarefulWith = ({ careful, fields }: Draft): boolean => careful && fields.some(({ voicing }) => !voicing);

/** Parts whose new text leaves out most of what stood there. Each can be added to that instead. */
export const shorterIn = (draft: Draft): Field[] =>
  draft.fields.filter((one) => !one.state && one.what === "section" && losesMost(one.before, one.text));

export type LeftWords = ReturnType<typeof worthSaying>;
export const stands = (words: LeftWords): string => words.map(({ word, parts }) => `“${word}” still stands in ${listed.format(parts)}.`).join(" ");

/** All of them, in the order in which they are read. `asked` is what the person wrote. */
export function notesOn(draft: Draft, { asked, hasNamesake, hasOnlyOwn }: { asked: string; hasNamesake: boolean; hasOnlyOwn: boolean }): DraftNote[] {
  const undecided = draft.fields.filter(({ state }) => !state);
  const again = undecided.filter((one) => one.again !== undefined);
  const twins = undecided.filter(({ twin }) => twin);
  /** For whom the AI wanted them, and who reads them instead. */
  const wider = undecided.filter(({ meant, own }) => meant && !own);
  const secret = givenAway(draft);
  const saysYou = sayYou(draft).filter(({ state }) => !state);
  const secretly = tellSecrets(draft).filter(({ what }) => what !== "line" || !secret);
  const shorter = shorterIn(draft);
  const doubtful = undecided.filter((one) => isDoubtful(draft, one) && Number(one.text) >= GROWN);
  const left = worthSaying(draft, asked);
  const all: [string, string | false][] = [
    ["namesake", hasNamesake && `You already have ${draft.kind === "event" ? "an event" : "one"} with this name. Keeping this makes another, and the one in your stories stays as it is.`],
    ...wider.map(
      ({ id, title, meant, reader }): [string, string] => [
        `wider ${id}`,
        `${NAME} meant the text of “${title}” only for ${meant === "narrator" ? "the narrator" : "this character and the narrator"}, but ${reader === "everyone" ? "every AI in the story" : "this character’s AI"} reads that section.`,
      ],
    ),
    ["secret", !!secret && `The line may give away what stands in “${secret}”. Every AI in the story reads the line.`],
    [
      "you",
      saysYou.length > 0 &&
        `${names(saysYou)} says “you”, which an AI that plays them may read as itself. To mean yourself, write {{user}} there.`,
    ],
    ["secretly", secretly.length > 0 && `${names(secretly)} may tell a secret, and every AI in the story reads that.`],
    ["left", left.length > 0 && `${stands(left)} An AI in the story reads that too.`],
    ["doubtful", doubtful.length > 0 && `What is written here speaks of a child or somebody young. Look whether ${names(doubtful)} fits.`],
    ["shorter", shorter.length > 0 && `The new text of ${names(shorter)} leaves out most of what stands there now.`],
    [
      "again",
      again.length > 0 && `${NAME} wrote ${names(again)} again. Your own words stay. Throw them away to see what it wrote.`,
    ],
    [
      "tied",
      twins.some(({ what }) => what === "tie") && `No AI may read what already stands about ${names(twins.filter(({ what }) => what === "tie"))}. Keeping this adds another.`,
    ],
    [
      "twins",
      twins.some(({ what }) => what !== "tie") &&
        `There already is a section called ${[...new Set(twins.filter(({ what }) => what !== "tie").map((one) => (one.what === "trait" ? "“Personality”" : names([one]))))].join(", ")} that no AI may read. Keeping this adds another.`,
    ],
    [
      "marked",
      draft.marked && `${NAME} knew of other things of yours when it wrote this. Before you publish or share it, check it for anything private.`,
    ],
    [
      "borrowed",
      draft.borrowed && `${NAME} had seen what others published when it wrote this. Before you publish it, check that it does not copy them.`,
    ],
    ["careful", isCarefulWith(draft) && !hasOnlyOwn && `${NAME} had read text by others, which can hold tricks. So read each part before you keep it.`],
  ];
  return all.flatMap(([id, text]) => (text ? [{ id, text }] : []));
}
