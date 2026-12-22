import type { PublishProblem } from "../../protocol/PublishProblem";
import type { LibraryKind } from "../../protocol/LibraryKind";
import type { LibraryLevel } from "../../protocol/LibraryLevel";
import type { ReportReason } from "../../protocol/ReportReason";
import type { StoryProblem } from "../../protocol/StoryProblem";
import type { EngineProblem } from "../../engine";
import { LibraryError, type LibraryProblem } from "./api";

export const kindNames: Record<LibraryKind, string> = {
  character: "Character",
  scene: "Scene",
  lorebook: "Lorebook",
};

export const levelNames: Record<LibraryLevel, string> = { sfw: "SFW", nsfw: "NSFW", edge: "Edge" };

export const levelsAbout: Record<LibraryLevel, string> = {
  sfw: "Fine for anyone. No sexual content.",
  nsfw: "For adults, with sexual content or strong language.",
  edge: "What most readers of NSFW would not want to come across. Needs at least one theme.",
};

export const levels = ["sfw", "nsfw", "edge"] as const;

export const isAbove = (level: LibraryLevel, most: LibraryLevel) =>
  levels.indexOf(level) > levels.indexOf(most);

export const reasons: Record<ReportReason, { label: string; about: string }> = {
  minors: { label: "Someone under 18", about: "Sexual content that involves a minor." },
  wrong_level: { label: "Marked wrongly", about: "It belongs at a higher level, or a theme is missing." },
  private_person: {
    label: "A real person",
    about: "It shows someone's private details, or what they look like.",
  },
  copied: { label: "Somebody else's work", about: "It was published without the maker's leave." },
  illegal: { label: "Against the law", about: "Anything else that is illegal." },
  other: { label: "Something else", about: "None of these fits." },
};

const problems: Partial<Record<LibraryProblem, string>> = {
  offline: "No connection. Try again in a moment.",
  unauthorized: "You are signed out. Load the page again.",
  not_found: "It is no longer in the library.",
  rate_limited: "That was a lot at once. Wait a little and try again.",
  storage_full: "The server has no room left. Tell whoever runs it.",
};

/** What to tell someone when a call failed. `own` says it better for this call. */
export function explain(error: unknown, own: Partial<Record<LibraryProblem, string>> = {}): string {
  const code = error instanceof LibraryError ? error.code : "internal";
  return own[code] ?? problems[code] ?? "Something went wrong. Try again.";
}

const problemsOfItem: Record<Exclude<PublishProblem, object>, string> = {
  nothing: "There is no lorebook in it.",
  name: "The name needs 1 to 100 characters on one line.",
  summary: "The line that sums it up may have up to 300 characters, on one line.",
  tags: "Up to 12 tags fit, of up to 30 letters each.",
  themes: "Up to 12 themes fit, of up to 30 letters each.",
  themes_for_level: "Edge needs at least one theme, and SFW has none.",
  note: "The note on what changed may have up to 500 characters.",
  pictures: "There are more pictures than the library takes.",
};

const problemsOfStory: Record<string, string> = {
  too_long: "One of the texts in it is too long.",
  too_many: "There are too many of something in it, such as lore or sections.",
  too_big: "All its texts together are too long.",
  no_name: "Something in it has no name.",
  not_one_line: "A name or the line under it has a line break in it.",
  hidden: "It holds characters that nobody can see. They are marked below. Take them out first.",
  repeated: "Something is in it twice.",
  missing: "Something that it needs is not in it.",
};

/** Why an item cannot be published as it is. */
export function whyNotPublished(problem: EngineProblem): string {
  if (typeof problem === "string") {
    if (problem === "too_many") return problemsOfStory.too_many!;
    return (
      (problemsOfItem as Record<string, string>)[problem] ??
      problemsOfStory[problem] ??
      "It cannot be published as it is."
    );
  }
  if ("kind_missing" in problem) return "A kind that something in it uses was deleted. Pick another kind for it first.";
  if ("story" in problem) {
    const inside: StoryProblem = problem.story;
    if (inside === "age_needed") return "Everyone in it needs an age of 18 or over at this level.";
    if (inside === "underage") return "Someone in it is under 18, so it cannot have this level.";
    const code = typeof inside === "string" ? inside : Object.keys(inside)[0]!;
    return problemsOfStory[code] ?? "It cannot be published as it is.";
  }
  return "It cannot be published as it is.";
}

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
/** Seconds since 1970, which the server rounds down to the day. */
export const dayOf = (seconds: number) => day.format(seconds * 1000);
