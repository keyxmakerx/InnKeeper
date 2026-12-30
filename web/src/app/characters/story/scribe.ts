/**
 * What the Scribe did on a story's page, and what it asks, in words for the parts that
 * show it. The texts come from the page and not from a version: a line of the Scribe's
 * can be left out here, such as when somebody new does not know it.
 */
import type { OwnPiece } from "../../../protocol/OwnPiece";
import type { Piece } from "../../../protocol/Piece";
import type { Section } from "../../../protocol/Section";
import type { IconName } from "../../../ui/icons";
import type { Written } from "../../../ui/written";
import type { Names } from "../../shell/clash/words";
import { addedBy, isAdded, isNewEntry } from "../../chat/standing";
import { shortened } from "../personas";
import { differs } from "./differs";
import type { StoryPage } from "./page.svelte";

const DID = { joined: "Joined", updated: "Brought up to date", shortened: "Made simpler" } as const;

/** What changes, as one text each. */
function texts(before: Piece, now: Piece, names: Names): { title: string; before: string; text: string; many?: true } {
  const all = differs(before, now, names);
  const [first] = all;
  if (all.length === 1) return { title: first!.name, before: first!.before, text: first!.now };
  const join = (side: "before" | "now") => all.map((one) => `${one.name}: ${one[side]}`).join("\n\n");
  return { many: true, title: "Several parts", before: join("before"), text: join("now") };
}

const nameOf = (page: StoryPage, id: string) => page.original(id)?.name ?? page.piece(id)?.name ?? "Somebody";

/** What the Scribe changed about this piece, newest first. */
export function writtenOf(page: StoryPage, id: string, names: Names): (Written & { at: number })[] {
  const mine = page.versions.filter(
    ({ by, state, piece, now }) =>
      by === "ai" && state !== "waits" && (piece === id || ("same_as" in now && now.same_as === id)),
  );
  const seen = new Set<string>();
  return mine
    .toSorted((one, two) => two.written - one.written)
    .flatMap((version) => {
      // What was saved together is undone together, so it is one line.
      if (!page.isOnBranch(version) || seen.has(version.change)) return [];
      seen.add(version.change);
      return [one(page, version, names)];
    });
}

function one(page: StoryPage, version: OwnPiece, names: Names): Written & { at: number } {
  const { change, state, piece, now, written: at, did, from } = version;
  const undone = state === "undone";
  const about = version.what === "memory" ? "memory" : "lore";
  const row = { id: change, about, at, undone, icon: "quill" as IconName } as const;
  if ("short" in now) {
    const title = page.piece(piece)?.sections.find(({ id }) => id === now.short.section)?.title;
    return {
      ...row,
      title: `A shorter form of ${title || "a text"}`,
      text: now.short.text,
      line: "Your text stays as it is. An AI gets this one when there is little room.",
    };
  }
  if ("same_as" in now) {
    return {
      ...row,
      title: `${nameOf(page, piece)} is the same`,
      text: `In this story, ${nameOf(page, piece)} and ${nameOf(page, now.same_as)} are one.`,
    };
  }
  // Bringing it back would change nothing, and a memory that is gone is not told here.
  if (undone && isAdded(version) && !addedBy(version) && !page.learnersOf(change)) {
    const gone = "What it came from is not here any more.";
    return { ...row, title: `${DID.updated}: ${nameOf(page, piece)}`, text: gone, settled: gone };
  }
  const since = from === null ? undefined : page.textOf(from);
  const line = since ? `From here on: “${shortened(since, 80)}”` : "Counts from the beginning of the story.";
  const before = page.without(version);
  const shown = undone ? now.piece : page.piece(piece);
  const added = undone ? addedBy(version) : undefined;
  const said = added
    ? { title: added.title, before: "", text: added.text }
    : texts(before ?? now.piece, shown ?? now.piece, names);
  const settled =
    undone || page.holds(version) ? undefined : "It does not count here: you changed it since, or what it came from is gone.";
  return { ...row, ...said, title: `${DID[did ?? "updated"]}: ${said.title}`, line, ...(settled && { settled }) };
}

export interface Asked {
  id: string;
  ask: string;
  texts: { label: string; text: string; before?: string }[];
  /** Undefined if it can only be turned down. */
  yes?: string;
  no: string;
  note?: string;
}

/** Who reads what an encounter has changed. Nobody else learns it by a yes. */
function stays({ name }: Piece, { reader }: Section): string {
  const who = reader === "narrator" ? "Only the narrator reads it" : `Only ${name} and the narrator read it`;
  return `${who}. It stays there until you change it.`;
}

/** Whom a yes would tell something new. */
function news(learners: readonly string[], names: Names): string | undefined {
  if (learners.length === 0) return undefined;
  const all = new Intl.ListFormat("en").format(learners.map((id) => names(id) ?? "Somebody"));
  return `${all} ${learners.length > 1 ? "do" : "does"} not know this yet, and will with your yes.`;
}

/** What waits for a yes, of the whole story. */
export function waitingIn(page: StoryPage, names: Names): Asked[] {
  const seen = new Set<string>();
  return page.versions.flatMap((version): Asked[] => {
    const { id, change, state, piece, now } = version;
    if (state !== "waits" || "short" in now || seen.has(change) || !page.isOnBranch(version)) return [];
    const here = page.piece(piece);
    // The story had nothing about it, so a yes brings it in.
    if (!here && "piece" in now && isNewEntry(version)) {
      seen.add(change);
      const { name, sections } = now.piece;
      const text = sections.map((one) => one.text).join("\n\n");
      const ask = `Add ${name || "this"} to this story?`;
      return [{ id: change, ask, texts: [{ label: "The Scribe would write", text, before: "" }], yes: "Take it", no: "No", note: "Only the narrator reads it, until you change that. It stays until you take it out." }];
    }
    if (!here) return [];
    seen.add(change);
    if ("same_as" in now) {
      const other = page.piece(now.same_as);
      if (!other) return [];
      const texts = [here, other].map(({ name, summary }) => ({ label: name, text: summary || name }));
      return [{ id: change, ask: "Are these the same?", texts, yes: "Make them one", no: "They are two" }];
    }
    const added = addedBy(version);
    if (added) {
      const texts = [{ label: "The Scribe would add", text: added.text, before: "" }];
      const ask = `Add “${added.title}” to ${here.name || "this"} in this story?`;
      return [{ id: change, ask, texts, yes: "Take it", no: "No", note: stays(here, added) }];
    }
    const learners = isAdded(version) ? page.learnersOf(change) : [];
    if (learners === undefined) return [];
    const together = page.versions.filter((one) => one.change === change && one.id !== id);
    const said = texts(here, now.piece, names);
    const what = here.name || "this";
    const ask = said.many ? `Change several parts of ${what} in this story?` : `Change “${said.title}” of ${what} in this story?`;
    const before = { label: "Now", text: said.before || "Nothing yet" };
    if (learners === null) {
      const note = "The Scribe would add something from a memory that is gone, so there is only a no.";
      return [{ id: change, ask, texts: [before], no: "No", note }];
    }
    return [
      {
        id: change,
        ask,
        texts: [
          before,
          { label: "The Scribe would write", text: said.text || "Nothing", ...(said.text && { before: said.before }) },
          ...(together.length ? [{ label: "And", text: `${together.length} more that belong to it` }] : []),
        ],
        yes: "Take it",
        no: "No",
        note: news(learners, names),
      },
    ];
  });
}
