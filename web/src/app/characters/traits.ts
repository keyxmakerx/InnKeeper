import type { Shows } from "../../protocol/Shows";
import type { SectionValue } from "../../ui/readers";

/** What can be chosen, the quietest first. "Written" stands for nothing chosen. */
export const showsChoices: readonly { value: Shows | "written"; label: string; about: string }[] = [
  { value: "written", label: "As written", about: "The AI gets only your text and decides for itself." },
  { value: "hint", label: "A hint", about: "Mostly it stays out of sight, until something brings it out." },
  { value: "noticeable", label: "Noticeable", about: "It colours how they talk and act now and then." },
  { value: "strong", label: "Strong", about: "It shows often, with quiet moments in between." },
];

const isPersonality = ({ title }: Pick<SectionValue, "title">) =>
  title.trim().toLowerCase() === "personality";

/**
 * Whether a section offers the line: in plain sight where it is about a trait,
 * folded away in the others, and not at all where no AI reads the section.
 */
export function offersShows(section: SectionValue, shows: Shows | null): "shown" | "folded" | undefined {
  if (section.reader === "nobody") return undefined;
  return shows || isPersonality(section) ? "shown" : "folded";
}

/** What an empty section asks for. */
export const asksFor = (section: SectionValue): string | undefined =>
  isPersonality(section)
    ? "How are they most of the time? What brings out the other side, and who gets the softer one?"
    : undefined;
