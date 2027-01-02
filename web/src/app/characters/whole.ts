import type { Piece } from "../../protocol/Piece";
import type { Section } from "../../protocol/Section";
import type { Trait } from "../../protocol/Trait";

/** Traits as lines of text, the same as `with_traits` in inn-protocol. */
export function traitLines(traits: readonly Trait[] = []): string {
  return traits
    .flatMap(({ name, text }) => {
      const called = name.trim().replace(/\.+$/, "");
      const words = [called && `${called}.`, text.trim()].filter(Boolean);
      return words.length ? [`- ${words.join(" ")}`] : [];
    })
    .join("\n");
}

/** Everything that whoever reads the section is told. */
export function wholeText({ text, traits }: Pick<Section, "text" | "traits">): string {
  const lines = traitLines(traits);
  return lines ? [text.trimEnd(), lines].filter(Boolean).join("\n") : text;
}

/** Nobody wrote anything on this page, or wants it to stay so. What is for no AI counts as
 * written, whether or not anything stands there. */
export const hasNoText = ({ summary, sections, spoiler, left_empty: left = [] }: Piece): boolean =>
  !spoiler && !left.includes("profile") && !summary.trim() && sections.every((one) => one.reader !== "nobody" && !one.locked && !wholeText(one).trim());
