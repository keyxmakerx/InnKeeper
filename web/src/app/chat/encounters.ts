import { lengthForEvents, newPiece } from "../../engine";
import type { Surprise } from "../../engine/types/Surprise";
import type { Piece } from "../../protocol/Piece";
import type { Plan } from "../../protocol/Plan";
import type { Section } from "../../protocol/Section";
import { storyOf } from "./scene";
import type { Story } from "./story.svelte";

/** How soon something may come. In messages from when it was wished for. */
export const WHEN = {
  soon: { label: "Soon", from: 10, until: 25 },
  some: { label: "Some time", from: 25, until: 80 },
  later: { label: "Much later", from: 80, until: 200 },
} as const;
export type When = keyof typeof WHEN;

/** The narrator is told to let it happen only if it is no longer than this. */
export const LONGEST = 200;
/** It is told about for so many messages, as Keeper's events are. */
const LASTS = 14;
const NAME = 60;

/** The narrator is asked to let it happen only if it is a single line. */
const inOneLine = (text: string) => text.trim().replace(/\s+/gu, " ");

/** What it is called in a list. */
export function nameFor(text: string): string {
  const line = inOneLine(text);
  if (line.length <= NAME) return line;
  const cut = line.slice(0, NAME);
  return `${cut.slice(0, cut.lastIndexOf(" ") > NAME / 2 ? cut.lastIndexOf(" ") : NAME).trimEnd()}…`;
}

const someTime = ({ plan }: Piece) => plan?.starts.flatMap((one) => ("sometime" in one ? [one.sometime] : []))[0];

/** What the person sees it called. One that brings out a secret says what that is now. */
export const titleOf = ({ name, plan, sections }: Piece): string =>
  (plan?.reveals && nameFor(sections[0]?.text ?? "")) || name;

/** Whether nobody is told when it comes, the person included. */
export const comesSomeTime = (piece: Piece): boolean => !!someTime(piece);

/** Roughly when, as the person picked it. */
export function whenOf(piece: Piece): When | undefined {
  const start = someTime(piece);
  if (!start) return undefined;
  const all = Object.keys(WHEN) as When[];
  return all.find((one) => WHEN[one].from === start.from && WHEN[one].until === start.until) ?? "some";
}

/** Whether it is in this story alone, so that it can be taken out here. */
export const isOnlyHere = ({ own }: Pick<Story, "own">, piece: Piece): boolean =>
  comesSomeTime(piece) && own.some((one) => one.piece === piece.id && one.what === "lore" && one.book === null);

/** Whose secrets can come out: everybody whom an AI plays, unless they are a surprise. */
export const mayHaveSecrets = ({ roleplay, pieces }: Pick<Story, "roleplay" | "pieces">): Piece[] =>
  (roleplay?.cast ?? []).flatMap(({ piece }) => {
    const one = pieces.get(piece);
    return one && !one.spoiler ? [one] : [];
  });

/**
 * Leaves it to the story when this happens. It is an ordinary event that is in this story
 * alone, and no AI is told of it before it begins. Only the person's own words are stored,
 * those of a secret once, with whose it is.
 *
 * With `about` it is a secret of theirs that comes out. They and the narrator know it from
 * the start, so that they play along, and whoever is there learns it when it begins.
 */
export async function wishFor(
  story: Story,
  text: string,
  when: When,
  about?: string,
  /** The same for a second try, which then finds what the first one saved. */
  as: string = crypto.randomUUID(),
): Promise<void> {
  const moment = story.moment(story.branch.at(-1)?.id ?? null);
  const words = inOneLine(text);
  if (!moment || !words) return;
  // Without a narrator whoever speaks tells of it, and they get only what everyone may read.
  // Not of a secret: somebody who was not there could speak.
  const hasNarrator = moment.roleplay.narrator.style !== "none";
  const secret: Section = { ...SECRET, id: as, text: words };
  if (about) await addSection(story, about, secret);
  await story.addHere(
    `event ${as}`,
    comesOnce(about ? "" : words, when, lengthForEvents(storyOf(moment, 0)), {
      name: about ? SECRET.title : nameFor(words),
      reader: hasNarrator || about ? "narrator" : "everyone",
      ...(about && { reveals: { piece: about, section: secret.id } }),
    }),
  );
}

interface Told {
  name: string;
  reader: Section["reader"];
  spoiler?: boolean;
  reveals?: Plan<string>["reveals"];
}

/** An event of one line that comes some time, counted from this length of the story. */
function comesOnce(text: string, when: When, since: number, { name, reader, spoiler = false, reveals }: Told): Piece {
  const { from, until } = WHEN[when];
  const made = newPiece({ built_in: "event" }, []);
  return {
    ...made,
    name,
    spoiler,
    sections: made.sections.slice(0, 1).map((one) => ({ ...one, text, reader })),
    plan: {
      starts: [{ sometime: { since, from, until } }],
      lasts: LASTS,
      outcomes: [],
      again: "never",
      ...(reveals && { reveals }),
    },
  };
}

/** Whether an AI made it up for this story when the person asked to be surprised. Not what the
 * person wished for, and no secret of anybody. */
export const isSurprise = (story: Pick<Story, "own">, piece: Piece): boolean =>
  // A person can cover a wish of their own too.
  piece.spoiler && piece.drafted_from_private && !piece.plan?.reveals && isOnlyHere(story, piece);

/** The number of each covered event, by its id, so that they can be told apart without their
 * names. The same on every page, also once one of them was looked at. */
export function surpriseNumbers(events: readonly { id: string; spoiler: boolean }[]): Map<string, number> {
  return new Map(events.filter(({ spoiler }) => spoiler).map(({ id }, at) => [id, at + 1]));
}
/** What stands for the name of a covered event. */
export const surpriseName = (number: number | undefined): string => (number ? `A surprise (${number})` : "A surprise");

/** One soon, one later and one much later, so that they don't all come at once. */
const APART = ["soon", "some", "later"] as const;

/** Saves what an AI made up, covered. `as` is the same for a second try, which then finds
 * what the first one saved. */
export async function keepSurprises(story: Story, made: readonly Surprise[], as: string, isByOthers: boolean): Promise<void> {
  const moment = story.moment(story.branch.at(-1)?.id ?? null);
  if (!moment) throw new Error("closed");
  const reader = moment.roleplay.narrator.style === "none" ? "everyone" : "narrator";
  const since = lengthForEvents(storyOf(moment, 0));
  for (const [at, { name, text }] of made.entries()) {
    const event = comesOnce(inOneLine(text), APART[at % APART.length]!, since, { name, reader, spoiler: true });
    // The AI has read the whole story, so it is read over before anybody else gets it.
    await story.addHere(`event ${as} ${at}`, {
      ...event,
      drafted_from_private: true,
      drafted_from_outside: isByOthers,
    });
  }
}

const SECRET = { title: "A secret", reader: "character", locked: false, place: null, shows: null } as const;

const addSection = (story: Story, piece: string, section: Section) =>
  story.changeHere(piece, (now) => ({
    ...now,
    sections: [...now.sections.filter(({ id }) => id !== section.id), section],
  }));

/** Takes it out of the story. Gives back what brings it in again. */
export async function takeOut(story: Story, piece: Piece): Promise<() => Promise<void>> {
  const reveals = piece.plan?.reveals;
  const secret = reveals && story.pieces.get(reveals.piece)?.sections.find(({ id }) => id === reveals.section);
  await story.dropOwn((one) => one.piece === piece.id);
  // Or they would go on hiding something that never comes out.
  if (secret) {
    await story.changeHere(reveals.piece, (now) => ({ ...now, sections: now.sections.filter(({ id }) => id !== secret.id) }));
  }
  return async () => {
    if (secret) await addSection(story, reveals.piece, secret);
    // A new one, because the record of the old one is gone for good.
    await story.addHere(`event ${crypto.randomUUID()}`, reveals ? { ...piece, sections: [] } : piece);
  };
}
