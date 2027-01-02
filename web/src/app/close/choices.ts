import type { CloseChoices } from "../../protocol/CloseChoices";
import type { CloseMenus } from "../../protocol/CloseMenus";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { NO_CHOICES } from "./close.svelte";

export type Question = keyof CloseChoices;
export type ClosingLevel = "nsfw" | "edge";

interface Asked {
  title: string;
  /** What it is called in a list. */
  short: string;
  /** In the order of the page. The first is what the app does by itself. */
  options: Readonly<Record<string, string>>;
  line?: string;
}

export const questions: Readonly<Record<Question, Asked>> = {
  first_move: {
    title: "Who may make the first move",
    short: "First move",
    options: {
      only_me: "Only me",
      either: "Either of us",
      mostly_them: "Mostly them",
    },
    line: "Only when you two are alone and nothing else is going on. Somebody who wouldn’t want to doesn’t start.",
  },
  pace: {
    title: "How fast it goes",
    short: "Pace",
    options: { natural: "Natural", slow: "Slow", fast: "Fast" },
  },
  detail: {
    title: "How it’s told",
    short: "How it’s told",
    options: {
      plainly: "Plainly",
      hinted: "Hinted at",
      in_detail: "In detail",
    },
  },
  afterwards: {
    title: "Afterwards",
    short: "Afterwards",
    options: {
      as_it_comes: "As it comes",
      fade_out: "Fade out",
      stay: "Stay a while",
    },
  },
  leads: {
    title: "Who leads",
    short: "Who leads",
    options: { changes: "It changes", me: "Me", them: "Them" },
  },
  checks_in: {
    title: "They check on me now and then",
    short: "They check on me",
    options: { false: "No", true: "Yes" },
    line: "A look or a short question, inside the story.",
  },
};

/** What the app does where nobody chose anything. */
export const usual = (which: Question): string => Object.keys(questions[which].options)[0]!;

export const inWords = (which: Question, value: string | boolean | null): string =>
  questions[which].options[String(value ?? usual(which))]!;

/** One choice, from the word that stands for it on the page. */
export const chosen = (which: Question, value: string | null): Partial<CloseChoices> => ({
  [which]: value === "true" ? true : value === "false" ? false : value,
});

/** What holds in the menu of a level, with what stands above it filled in. */
export function choicesAt({ nsfw, edge }: CloseMenus, level: ClosingLevel): CloseChoices {
  return level === "nsfw" ? { ...NO_CHOICES, ...nsfw.choices } : over(edge.choices, nsfw.choices);
}

export const choicesIn = (
  menus: CloseMenus,
  level: ClosingLevel,
  { close }: Pick<SavedRoleplay, "close">,
): CloseChoices => over(close?.choices ?? NO_CHOICES, choicesAt(menus, level));

function over(own: CloseChoices, above: CloseChoices): CloseChoices {
  const chosen = Object.entries(own).filter(([, value]) => value !== null);
  return { ...NO_CHOICES, ...above, ...Object.fromEntries(chosen) };
}

/** What the buttons for Keeper write, here so that Keeper knows them for a wish. */
export const askKeeperTo = {
  nsfw: "Work on my NSFW menu with me. ",
  edge: "Work on my Edge menu with me. ",
  story: "In this story, when it gets close: ",
} as const;

export const levelName = { nsfw: "NSFW", edge: "Edge" } as const;
