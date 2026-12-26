import type { Shows } from "../../protocol/Shows";
import type { Trait } from "../../protocol/Trait";
import type { SectionValue } from "../../ui/readers";
import { isNamed, type Suggestion } from "../../ui/suggest";
import { traitList } from "./trait-list";
import { traitLines } from "./whole";

/** `StoryLimits` in inn-protocol, as is `LONGEST_TRAIT`. */
export const MOST_TRAITS = 12;
export const LONGEST_TRAIT = 500;
export const LONGEST_TRAIT_NAME = 40;

/** What can be chosen, the quietest first. "Written" stands for nothing chosen. */
export const showsChoices: readonly { value: Shows | "written"; label: string; about: string }[] = [
  { value: "written", label: "As written", about: "The AI gets only your text and decides for itself." },
  { value: "hint", label: "A hint", about: "Mostly it stays out of sight, until something brings it out." },
  { value: "noticeable", label: "Noticeable", about: "It colours how they talk and act now and then." },
  { value: "strong", label: "Strong", about: "It shows often, with quiet moments in between." },
];

export const isPersonality = ({ title }: Pick<SectionValue, "title">) =>
  title.trim().toLowerCase() === "personality";

/**
 * Whether a section offers the line: in plain sight where it is about a trait,
 * folded away in the others, and not at all where no AI reads the section.
 */
export function offersShows(section: SectionValue, shows: Shows | null, traits = 0): "shown" | "folded" | undefined {
  if (section.reader === "nobody") return undefined;
  return shows || traits || isPersonality(section) ? "shown" : "folded";
}

/** What an empty section asks for. */
export const asksFor = (section: SectionValue): string | undefined =>
  isPersonality(section)
    ? "How are they most of the time? What brings out the other side, and who gets the softer one?"
    : undefined;

const FLIRTING = "Flirtatious";
const isYoung = (age: number | null) => age !== null && age < 18;
/** Whether the app leaves this trait to the person, because of the stated age. */
export const isForGrownUps = (name: string, age: number | null): boolean => isYoung(age) && isNamed({ name: FLIRTING }, name);

/** What the box suggests: the person's own first, without those that are there already. */
export function offered(mine: readonly Trait[], taken: readonly Trait[], age: number | null = null): Suggestion[] {
  const own: Suggestion[] = [];
  for (const { name, text } of mine) {
    const known = traitList.find((one) => isNamed(one, name));
    if (known?.text === text || own.some((one) => isNamed(one, name))) continue;
    if (isYoung(age) && known?.name === FLIRTING) continue;
    own.push({ name, text, also: known?.also ?? [], from: "Yours" });
  }
  const ready = traitList.filter(({ name }) => !(isYoung(age) && name === FLIRTING) && !own.some((one) => isNamed(one, name)));
  return [...own, ...ready].filter((one) => !taken.some((other) => isNamed(one, other.name)));
}

/** From the third trait on, what they cost and why fewer work better. */
export function costOf(traits: readonly Trait[], count: (text: string) => number): string {
  if (traits.length < 3) return "";
  const tokens = Math.max(10, Math.round(count(traitLines(traits)) / 10) * 10);
  return `${traits.length} traits. Each of them shows less often than one or two would, and together they add about ${tokens} tokens to every reply.`;
}
