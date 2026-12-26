import type { Section } from "../../protocol/Section";
import type { Trait } from "../../protocol/Trait";
import { isForGrownUps, isPersonality, LONGEST_TRAIT, LONGEST_TRAIT_NAME, MOST_TRAITS } from "../characters/traits";
import { traitList } from "../characters/trait-list";
import { isNamed } from "../../ui/suggest";

export interface WantedTrait {
  name: string;
  /** Empty for the app's own. */
  text: string;
  /** It is to be taken off. */
  off?: boolean;
}

/** “Blunt”, “Night owl: Wakes up when others yawn.” and “off: Blunt”. */
export function traitIn(written: string): WantedTrait {
  const [, off, rest = ""] = /^\s*(off\s*:)?([^]*)$/i.exec(written)!;
  const [name = "", ...text] = rest.split(":");
  return { name, text: text.join(":").trim(), off: off !== undefined };
}

type Sections = readonly Section[];
/** Never one that no AI may read, not even for a word about it. */
const isOpen = ({ reader }: Section) => reader !== "nobody";

/** The trait of that name, and the section that it stands in. */
export function findTrait(sections: Sections, name: string): { section: Section; trait: Trait } | undefined {
  for (const section of sections.filter(isOpen)) {
    const trait = section.traits?.find((one) => isNamed(one, name));
    if (trait) return { section, trait };
  }
  return undefined;
}

/** The section that a new trait goes into: where others are, or the one about
 * their personality. Without one a new one is made. */
export const homeOfTraits = (sections: Sections): Section | undefined =>
  sections.find((one) => isOpen(one) && one.traits?.length) ?? sections.find((one) => isOpen(one) && isPersonality(one));

export const TRAITS_GO_TO = { title: "Personality", reader: "character" } as const;

/** Puts a trait in its place or in the place of what it said before. An `undefined`
 * text takes it off. */
export function withTrait(sections: Sections, name: string, text: string | undefined, made: string): Section[] {
  const there = findTrait(sections, name)?.section;
  const home = there ?? homeOfTraits(sections);
  if (text === undefined) {
    return sections.flatMap((one) => {
      if (one !== there) return [one];
      const traits = one.traits!.filter((trait) => !isNamed(trait, name));
      // A section that was only made for them goes with the last one.
      return one.id === made && !traits.length && !one.text ? [] : [{ ...one, traits }];
    });
  }
  const put = (traits: readonly Trait[] = []) =>
    there ? traits.map((one) => (isNamed(one, name) ? { ...one, text } : one)) : [...traits, { name, text }];
  return home
    ? sections.map((one) => (one === home ? { ...one, traits: put(one.traits) } : one))
    : [...sections, { id: made, ...TRAITS_GO_TO, text: "", traits: put(), locked: false, place: null, shows: null }];
}

/** Puts a trait into exactly this section. */
export const withTraitIn = (sections: Sections, home: Section, trait: Trait): Section[] =>
  sections.map((one) => (one === home ? { ...one, traits: [...(one.traits ?? []), trait] } : one));

/** The words for a trait: those of the AI, or else the app's own. Otherwise what is
 * wrong, for the AI. */
export function wordsForTrait({ name, text }: WantedTrait, age: number | null): { name: string; text: string } | { problem: string } {
  if (isForGrownUps(name, age)) return { problem: `“${name}” is not for somebody under 18.` };
  const ready = traitList.find((one) => isNamed(one, name));
  const words = text.trim().replace(/\s+/g, " ") || ready?.text;
  if (!words) {
    const names = traitList.filter((one) => !isForGrownUps(one.name, age)).map((one) => one.name);
    return { problem: `The app has no sentence for “${name}”. Write it as “${name}: ” and a sentence about what others see them do, or pick from these: ${names.join(", ")}.` };
  }
  if ([...name].length > LONGEST_TRAIT_NAME) return { problem: "The name of a trait is a word or two." };
  if ([...words].length > LONGEST_TRAIT) return { problem: `The text of “${name}” is too long. One sentence is enough.` };
  return { name: ready?.name ?? name, text: words };
}

export const isFull = (section: Section | undefined, more = 0): boolean => (section?.traits?.length ?? 0) + more >= MOST_TRAITS;
