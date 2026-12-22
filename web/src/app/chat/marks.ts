import type { MemoryMark } from "../../protocol/MemoryMark";

/** Why a message is worth remembering, as `MarkPicker` lists it. */
export const reasons: readonly { value: Exclude<MemoryMark, "other">; label: string }[] = [
  { value: "promise", label: "A promise" },
  { value: "decision", label: "A decision" },
  { value: "secret_out", label: "A secret came out" },
  { value: "hurt", label: "Someone was hurt" },
  { value: "feelings", label: "Feelings changed" },
  { value: "item", label: "An important thing" },
  { value: "parting", label: "Someone left" },
  { value: "past", label: "Someone’s past" },
  { value: "rest", label: "The scene came to rest" },
];

/** The picker knows a mark without a reason as empty words. */
export const reasonOf = (mark: MemoryMark | null): string | undefined =>
  mark === "other" ? "" : (mark ?? undefined);
export const markOf = (reason: string | undefined): MemoryMark | null =>
  reason === undefined ? null : (reasons.find(({ value }) => value === reason)?.value ?? "other");

export function markText(mark: MemoryMark | null): string | undefined {
  if (!mark) return undefined;
  const why = reasons.find(({ value }) => value === mark)?.label.toLowerCase();
  return `Worth remembering${why ? `: ${why}` : ""}`;
}
