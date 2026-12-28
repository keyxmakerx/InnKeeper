/** What to add to somebody new, to press. It costs nothing until then. */
import type { IconName } from "../../ui/icons";
import { type Content, type Field, standing } from "./apply";
import type { Draft, Wanted } from "./drafts.svelte";
import { isSameTitle } from "./tidy";

export interface More {
  /** Whom it is about. */
  names: readonly string[];
  /** Their drafts, for the AI. */
  refs: string;
  ideas: Idea[];
}

/** More buttons than these are not read. */
const MOST = 4;

export interface Idea {
  icon: IconName;
  label: string;
  /** What the person asks for with it. */
  text: string;
  /** The section that it adds to. No other text changes. */
  section?: string;
}

const has = ({ fields, decided }: Draft, what: string, title?: string): boolean =>
  [...fields, ...decided].some((one) => one.what === what && one.state !== "gone" && (!title || isSameTitle(one.title, title)));

/** The first ones are left out once everybody has them. */
const IDEAS: (Omit<Idea, "text"> & { wish: string; isThere: (one: Draft) => boolean })[] = [
  { icon: "star", label: "Traits", wish: "one or two more traits that fit", isThere: ({ fields, decided }) => [...fields, ...decided].filter(({ what, state }) => what === "trait" && state !== "gone").length > 1 },
  ...(
    [
      ["lock", "A secret", "Secrets", "a secret that can come out in the story"],
      ["quill", "How they talk", "Way of talking", "how they talk when calm, angry and fond, without fixed phrases"],
      ["people", "People they know", "Relationships", "who matters to them, and how it stands between them"],
    ] as const
  ).map(([icon, label, section, wish]) => ({ icon, label, section, wish, isThere: (one: Draft) => has(one, "section", section) })),
  { icon: "play", label: "A first message", wish: "an opening in which they speak first", isThere: (one) => has(one, "opening") },
  { icon: "book", label: "More background", section: "Background", wish: "one or two more events from their past that still matter", isThere: () => false },
];

/** Undefined if nobody new was drafted in these answers, or nothing is left to add. */
export function moreFor(drafts: readonly Draft[]): More | undefined {
  const people = [...new Set(drafts)].filter((one) => one.kind === "character" && one.isNew && one.title && one.fields.some(({ state }) => state !== "gone"));
  const [first] = people;
  if (!first) return undefined;
  const ideas = IDEAS.filter(({ isThere }) => !people.every(isThere)).slice(0, MOST);
  // An AI wrote the names, so they stand on the page and not in the words of the person.
  const whom = people.length > 1 ? "each of them" : "them";
  return ideas.length
    ? {
        names: people.map(({ title }) => title),
        refs: people.map(({ ref }) => ref).join(", "),
        ideas: ideas.map(({ icon, label, section, wish }) => ({ icon, label, text: `Give ${whom} ${wish}`, ...(section ? { section } : {}) })),
      }
    : undefined;
}

const sentences = (text: string) => text.split(/(?<=[.!?…]["”»]?)\s+|(?<=[。！？])|\n+/u).map((one) => one.trim()).filter(Boolean);

/** Both texts, without saying anything twice. */
export function joined(old: string, more: string): string {
  const there = sentences(old);
  const all = sentences(more);
  if (there.every((one) => all.includes(one))) return more;
  const fresh = all.filter((one) => !there.includes(one));
  return fresh.length ? `${old.trim()}\n\n${fresh.join(" ")}` : old;
}

/** After a press on an idea nothing that is there may go, whatever the AI writes. */
export function onlyAdded(wanted: Wanted, draft: Draft, now: Content, section: string | undefined): Wanted {
  const fieldOf = (what: Field["what"], title: string) =>
    draft.fields.findLast((one) => one.what === what && one.state !== "gone" && isSameTitle(one.title, title));
  const textOf = (what: Field["what"], title = ""): string => fieldOf(what, title)?.text ?? standing(now, { what, title } as Field) ?? "";
  /** What stands in a section, and whether some of it may be the person's. What they kept is
   * read as it is now. A section for no AI is like none, or its text would go into another. */
  const sectionOf = (title: string): { text: string; theirs: boolean } => {
    const field = fieldOf("section", title);
    if (field && (!draft.exists || !field.state)) return { text: field.text, theirs: !!field.own };
    const there = "sections" in now ? now.sections.find((one) => one.reader !== "nobody" && isSameTitle(one.title, title)) : undefined;
    return { text: there?.text ?? "", theirs: !field || !!field.own || field.text !== there?.text };
  };
  const unless = <T>(is: string, one: T): T | undefined => (is.trim() ? undefined : one);
  return {
    ...wanted,
    name: unless(textOf("name"), wanted.name),
    line: unless(textOf("line"), wanted.line),
    age: unless(textOf("age"), wanted.age),
    examples: unless(textOf("examples"), wanted.examples),
    opening: wanted.opening && unless(textOf("opening", wanted.opening.title), wanted.opening),
    traits: (wanted.traits ?? []).filter(({ name, off }) => !off && !textOf("trait", name)),
    sections: wanted.sections.flatMap((one) => {
      const { text: old, theirs } = sectionOf(one.title);
      if (!old.trim()) return [one];
      return section && isSameTitle(one.title, section) ? [{ ...one, text: joined(old, one.text), theirs }] : [];
    }),
  };
}
