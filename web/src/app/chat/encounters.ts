import { lengthForEvents, newPiece } from "../../engine";
import type { Piece } from "../../protocol/Piece";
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

/**
 * Leaves it to the story when this happens. It is an ordinary event that is in this story
 * alone, and no AI is told of it before it begins. Only the person's own words are stored.
 */
export async function wishFor(story: Story, text: string, when: When): Promise<void> {
  const moment = story.moment(story.branch.at(-1)?.id ?? null);
  const words = inOneLine(text);
  if (!moment || !words) return;
  const { from, until } = WHEN[when];
  const made = newPiece({ built_in: "event" }, []);
  // Without a narrator whoever speaks tells of it, and they get only what everyone may read.
  const reader = moment.roleplay.narrator.style === "none" ? "everyone" : "narrator";
  await story.addHere(`event ${made.id}`, {
    ...made,
    name: nameFor(words),
    sections: made.sections.slice(0, 1).map((one) => ({ ...one, text: words, reader })),
    plan: {
      starts: [{ sometime: { since: lengthForEvents(storyOf(moment, 0)), from, until } }],
      lasts: LASTS,
      outcomes: [],
      again: "never",
    },
  });
}

/** Takes it out of the story. Gives back what brings it in again. */
export async function takeOut(story: Story, piece: Piece): Promise<() => Promise<void>> {
  await story.dropOwn((one) => one.piece === piece.id);
  // A new one, because the record of the old one is gone for good.
  return () => story.addHere(`event ${crypto.randomUUID()}`, piece);
}
