import { forLedger, RoleplayLedger } from "../../engine/ledger";
import type { LedgerReader } from "../../engine/types/LedgerReader";
import type { MemoryAction } from "../../engine/types/MemoryAction";
import type { PageLine } from "../../engine/types/PageLine";
import type { Wording } from "../../engine/types/Wording";
import type { MemoryKind } from "../../engine/types/MemoryKind";
import type { LedgerLine } from "../../protocol/LedgerLine";
import type { LedgerValue } from "../../protocol/LedgerValue";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { isThere, keyOf, named } from "../chat/ledger.svelte";
import { isCourting } from "../chat/moods";
import { Story } from "../chat/story.svelte";
import type { Data } from "../data";
import { StoryMemory, WITHOUT_AI } from "../memory/memory.svelte";
import { MemoryPage, type Shown } from "../memory/view";
import { type Field, NotApplied } from "./apply";
import { type At, eyesOf, type InStory, lineName, whereIs } from "./instory";

/** Where a part of a draft goes that is no text of a thing: a line of a story's Ledger,
 * or something that the story remembers. `at` is where the story was when that was drafted. */
export type Kept = { at: At } & (
  | { does: "note"; whose: string; line: LedgerLine; secret: boolean }
  | { does: "end"; whose: string; line: LedgerLine }
  | { does: "reword" | "forget"; memory: string; run: string | null }
  | { does: "tell"; memory: string; run: string | null; knows: readonly string[]; learns: readonly string[]; forgets: readonly string[] }
  | { does: "remember"; wording: Wording }
);

/** Where the story is by now, if it went on another branch or the group split up since. */
function moved({ saved, branch }: Story, { at }: Kept): At | undefined {
  const now = whereIs(saved!, branch);
  const isHere = at.newest === undefined ? !branch.length : branch.some(({ id }) => id === at.newest);
  return isHere && now.apart === at.apart ? undefined : now;
}

/** What it takes to undo it, beside the part itself. */
export type Undo =
  | { made: string }
  | { reworded: "dropped" | "again" }
  | { runs: readonly string[] }
  | { gone: { kind: MemoryKind; wording: Wording } };

/** The person decides about these as they are. Their words are not what is saved. */
export const isFixed = ({ what, kept, off, close }: Pick<Field, "what" | "kept" | "off" | "close">): boolean =>
  close?.part === "choice" ||
  what === "cast" || what === "voice" || what === "moods" || off === true || kept?.does === "end" || kept?.does === "forget" || kept?.does === "tell";

/** Two that would change the same. New memories are each their own. */
export const isSameKept = (one: Kept, two: Kept): boolean => {
  if ("line" in one && "line" in two) return one.whose === two.whose && keyOf(one.line) === keyOf(two.line);
  if (!("memory" in one) || !("memory" in two) || one.memory !== two.memory || one.run !== two.run) return false;
  // Who knows it is one thing, and what it says another.
  return (one.does === "tell") === (two.does === "tell");
};

const NUMBER = /^(-?\d{1,9})(?:\s*(?:of|\/)\s*(\d{1,9}))?$/;
/** A line that counts goes on counting. */
export function valueOf(text: string, old: PageLine | undefined): LedgerValue | undefined {
  const [, now, most] = NUMBER.exec(text.trim()) ?? [];
  if (now === undefined) return old?.number ? undefined : text.trim();
  if (most === undefined && !old?.number) return text.trim();
  return { now: Number(now), most: most === undefined ? old!.number!.most : Number(most) };
}

/** Whether nobody saw what is noted, because its person was away. As when a hand writes it. */
const isUnseen = (told: readonly SavedMessage[], whose: string, line: LedgerLine, old: PageLine | undefined): boolean =>
  (!old || line === "doing") && !isThere(told, whose);

/** Whether a line says this. “20” is what the page shows as “20 of 50”. */
function isStill(text: string, line: PageLine | undefined): boolean {
  const one = text.trim().replace(/\s+/g, " ");
  if (!line?.number || !one) return one === (line?.now ?? "");
  const value = valueOf(one, line);
  const { now, most } = line.number;
  return typeof value === "object" && "most" in value && value.now === now && value.most === most;
}

/** Does it as the person's own hand would. */
export const doIt = (data: Data, story: string, field: Field): Promise<Undo | undefined> =>
  opened(data, story, (open) => {
    const kept = field.kept!;
    return "line" in kept
      ? write(open, kept, field.before, kept.does === "end" ? "" : field.text, moved(open, kept))
      : change(data, open, kept, field);
  });

export const undoIt = (data: Data, story: string, field: Field): Promise<Undo | undefined> =>
  opened(data, story, (open) => {
    const kept = field.kept!;
    return "line" in kept
      ? write(open, kept, kept.does === "end" ? "" : field.text, field.before)
      : takeBack(data, open, kept, field);
  });

async function opened<T>(data: Data, id: string, act: (story: Story) => Promise<T>): Promise<T> {
  const story = new Story(data, id);
  try {
    await story.open();
    if (story.state !== "open" || story.unsure) throw new NotApplied("gone");
    return await act(story);
  } finally {
    story.close();
  }
}

// The Ledger

async function write(
  story: Story,
  kept: Extract<Kept, { line: LedgerLine }>,
  from: string,
  to: string,
  at?: At,
): Promise<undefined> {
  const { whose, line } = kept;
  // Worked out when it is this one's turn, because the Scribe may be writing too.
  await story.save(() => {
    const { saved, told, branch } = story;
    if (!saved) throw new NotApplied("gone");
    const eyes = eyesOf(saved, branch);
    const reader: LedgerReader = eyes === undefined ? "narrator" : { character: eyes };
    const held = saved.ledger.kept.find((one) => one.whose === whose && keyOf(one.line) === keyOf(line));
    if (held) throw new NotApplied(held.how === "locked" ? "locked" : "off_the_page");
    const core = new RoleplayLedger(saved.ledger);
    try {
      core.setChat(0, told.map(forLedger));
      const old = core.page(whose, reader).lines.find((one) => keyOf(one.line) === keyOf(line));
      const now = old?.now ?? "";
      if (at || !isStill(from, old)) {
        throw new NotApplied("changed", { before: now, ...(at ? { kept: { ...kept, at } } : {}) });
      }
      const value = to ? valueOf(to, old) : null;
      if (value === undefined) throw new NotApplied("line_is_a_number");
      // Nothing is said of secrets unless it is to be one, so none is ever opened.
      const isNews = isUnseen(told, whose, line, old);
      const secret = to && (("secret" in kept && kept.secret) || isNews) ? true : undefined;
      const noted = core.write(whose, line, value, secret);
      if (!noted.length) throw new NotApplied("no_message");
      return noted.flatMap(({ message, notes }): SavedMessage[] => {
        const known = story.find(message);
        return known ? [{ ...known, ledger: notes }] : [];
      });
    } finally {
      core.close();
    }
  });
}

// What is remembered

type Remembering = Exclude<Kept, { line: LedgerLine }>;

class Pages {
  constructor(
    private readonly story: Story,
    readonly memory: StoryMemory,
  ) {}

  private get page(): MemoryPage {
    const { saved, branch } = this.story;
    return new MemoryPage({
      memories: this.memory.shown(),
      branch,
      cast: saved!.cast.map(({ piece }) => piece),
      personas: saved!.personas.map(({ id }) => id),
    });
  }

  /** As far as whoever the person plays knows it, once something is covered for them. */
  find({ memory, run }: { memory: string; run: string | null }): Shown {
    const { page } = this;
    const eyes = eyesOf(this.story.saved!, this.story.branch);
    const line = [...page.facts(eyes), ...page.story(eyes)].find((one) => one.memory === memory && one.run === run);
    if (!line || line.unreadable || line.withheld) throw new NotApplied("gone");
    return line;
  }

  async do(action: MemoryAction | undefined): Promise<void> {
    if (!action || !(await this.memory.act(action))) throw new Error("not saved");
  }

  async tell(at: { memory: string; run: string | null }, names: readonly string[], knows: boolean) {
    for (const who of names) {
      const line = this.find(at);
      // Without that the engine says that nothing has changed.
      if (line.knows.includes(who) !== knows) await this.do(this.page.actionFor(line, { type: "tell", who, knows }));
    }
  }
}

async function remembering<T>(data: Data, story: Story, act: (pages: Pages) => Promise<T>): Promise<T> {
  const memory = new StoryMemory({ data, story, ...WITHOUT_AI });
  try {
    await memory.open();
    return await act(new Pages(story, memory));
  } finally {
    memory.close();
  }
}

const change = (data: Data, story: Story, kept: Remembering, { before, text }: Field): Promise<Undo | undefined> =>
  remembering(data, story, async (pages) => {
    const { memory } = pages;
    const at = moved(story, kept);
    const now = at ? { ...kept, at } : kept;
    if (kept.does === "remember") {
      if (at) throw new NotApplied("changed", { kept: now });
      const there = new Set(memory.shown().map(({ id }) => id));
      const wording = { ...kept.wording, text };
      await pages.do({ type: "write", kind: "event", wording });
      return { made: memory.shown().find(({ id }) => !there.has(id))!.id };
    }
    if (kept.does === "reword" && !text.trim()) throw new NotApplied("does_not_fit");
    const line = pages.find(kept);
    if (kept.does === "tell") {
      // The person said yes to these and to nobody else.
      if (at || line.knows.length !== kept.knows.length || !kept.knows.every((id) => line.knows.includes(id))) {
        const { learns, forgets } = kept;
        const called = (id: string) => story.nameOf({ character: id });
        const isSeen = (id: string) => story.pieces.get(id)?.spoiler === false;
        throw new NotApplied("changed", {
          ...whoKnows(line.knows.filter(isSeen).map(called), learns.map(called), forgets.map(called)),
          kept: { ...now, knows: line.knows } as Kept,
        });
      }
      await pages.tell(kept, kept.learns, true);
      await pages.tell(kept, kept.forgets, false);
      return undefined;
    }
    if (at || line.text !== before) throw new NotApplied("changed", { before: line.text, kept: now });
    if (kept.does === "reword") {
      await pages.do({ type: "edit", memory: line.memory, run: line.run, wording: { ...line.wording, text } });
      return { reworded: line.mine ? "again" : "dropped" };
    }
    // The other wordings of a memory can be known to other people.
    const { versions } = memory.shown().find(({ id }) => id === kept.memory)!;
    const those = versions.filter(({ run, undone }) => !undone && (!line.shared || run === kept.run));
    const runs = those.flatMap(({ run }) => run ?? []);
    if (runs.length < those.length) {
      if (line.shared) throw new NotApplied("does_not_fit");
      // The person wrote it themselves, so it has no round to take back.
      await pages.do({ type: "delete", memory: kept.memory });
      return { gone: { kind: line.kind, wording: line.wording } };
    }
    for (const run of runs) await pages.do({ type: "undo", memory: kept.memory, run, undone: true });
    return { runs };
  });

const takeBack = (data: Data, story: Story, kept: Remembering, field: Field): Promise<Undo | undefined> =>
  remembering(data, story, async (pages) => {
    const { undo, before, text } = field;
    if (kept.does === "tell") {
      await pages.tell(kept, kept.learns, false);
      await pages.tell(kept, kept.forgets, true);
    } else if (undo && "made" in undo) {
      if (pages.find({ memory: undo.made, run: null }).text !== text) throw new NotApplied("changed");
      await pages.do({ type: "delete", memory: undo.made });
    } else if (undo && "runs" in undo && "memory" in kept) {
      for (const run of undo.runs) await pages.do({ type: "undo", memory: kept.memory, run, undone: false });
    } else if (undo && "gone" in undo) {
      const there = new Set(pages.memory.shown().map(({ id }) => id));
      await pages.do({ type: "write", ...undo.gone });
      // It is another record from now on, and deciding again has to find it.
      return { made: pages.memory.shown().find(({ id }) => !there.has(id))!.id };
    } else if (undo && "reworded" in undo && "memory" in kept) {
      const { memory, run, wording, text: now } = pages.find(kept);
      if (now !== text) throw new NotApplied("changed");
      const drop = undo.reworded === "dropped" && run !== null;
      await pages.do(drop ? { type: "drop_edit", memory, run } : { type: "edit", memory, run, wording: { ...wording, text: before } });
    }
    return undefined;
  });

// What the AI wants

const listed = new Intl.ListFormat("en", { type: "conjunction" });
const knownTo = (names: readonly string[]) => (names.length ? listed.format(names) : "nobody but the narrator");

/** How the card says a change of who knows something. It can give a secret away. */
function whoKnows(now: readonly string[], learns: readonly string[], forgets: readonly string[]) {
  const come = learns.filter((name) => !now.includes(name));
  const go = forgets.filter((name) => now.includes(name));
  const said = (names: string[], many: string, one: string) =>
    names.length ? [`${listed.format(names)} ${names.length > 1 ? many : one}`] : [];
  return {
    before: `Known to ${knownTo(now)}`,
    text: [
      ...said(come, "learn this.", "learns this."),
      ...said(go, "no longer know this.", "no longer knows this."),
    ].join(" "),
    known: knownTo([...now.filter((name) => !go.includes(name)), ...come]),
  };
}

export const MOST_CORRECTED = 20;
const LONGEST_WHO = 6;

interface Asked {
  notes: readonly Record<string, unknown>[];
  memories: readonly Record<string, unknown>[];
  remembered: Awaited<ReturnType<InStory["remembered"]>>;
  /** Others play in this story too, and get each line that is no secret. */
  isShared: boolean;
  /** What the AI calls the memories that it was told. */
  refs: ReadonlyMap<string, { memory: string; run: string | null }>;
}
type Part = Omit<Field, "id" | "state">;

/** Reads what an AI wrote as changes to what it was told of this story. All of it is text from outside. */
export function corrections(story: InStory, { notes, memories, remembered, isShared, refs }: Asked): { parts: Part[]; problems: string[]; there: "map" | "play" | undefined } {
  const parts: Part[] = [];
  /** Where the person can do what is not for an AI. */
  let there: "map" | "play" | undefined;
  const problems: string[] = [];
  const { at } = story;
  const people = story.people();
  const fold = (text: string) => text.trim().toLocaleLowerCase();
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  /** The same whether nobody has that name or somebody hidden has it. */
  const find = (value: unknown) => {
    const said = fold(text(value));
    const whole = people.find(({ names }) => names.some((name) => fold(name) === said));
    // “Marta” is Marta Quill, unless there are two.
    const some = people.filter(({ names }) => names.some((name) => fold(name).split(/\s+/).includes(said)));
    const found = whole ?? (some.length === 1 ? some[0] : undefined);
    if (!found) problems.push(`Nobody called ${text(value).slice(0, 40) || "that"} is in this story.`);
    return found;
  };

  /** Without the switch a feeling is only noted, and colours no reply. */
  let needsMoods = false;

  const pages = notes.length ? story.pages() : [];
  if (!pages) problems.push("This story keeps no Ledger. The person can switch it on under “Turns and settings”.");
  for (const note of pages ? notes : []) {
    const who = find(note.who);
    if (!who) continue;
    const said = text(note.line).replace(/\s+/g, " ");
    const [, piece] = /^(?:wears|wearing)\s+(.+)$/i.exec(said) ?? [];
    const line = piece ? { piece } : said ? named(said) : undefined;
    if (!line || line === "clothing") {
      problems.push("A line needs a name. For clothes name each piece, such as “wears red coat”.");
      continue;
    }
    if (line === "heading") {
      problems.push("Where somebody is heading is not for you to change. The person can do that on the map.");
      there = "map";
      continue;
    }
    const lines = pages!.find(({ id }) => id === who.id)!.page.lines;
    const old = lines.find((one) => keyOf(one.line) === keyOf(line));
    const title = `${who.name}: ${lineName(old?.line ?? line)}`;
    const now = text(note.now).replace(/\s+/g, " ");
    if (old?.locked) {
      problems.push(`“${title}” is locked. Only the person can change it, in the Ledger.`);
      there ??= "play";
    } else if (!now && !old) problems.push(`“${title}” is not in the Ledger.`);
    else if (now && valueOf(now, old) === undefined) problems.push(`“${title}” counts something, so it needs a number.`);
    else if (line === "feeling" && isCourting(now, story.ageOf(who.id))) {
      problems.push(`That mood is not for ${who.name}, who is under 18.`);
    } else if (isStill(now, old)) continue;
    else {
      const of = { at, whose: who.id, line: old?.line ?? line };
      const secret = (note.secret === true && !old) || isUnseen(story.told, who.id, of.line, old);
      const isSecret = old?.secret || (now !== "" && secret);
      const known = isSecret ? `${who.name} and the narrator alone` : isShared && now ? "everybody who plays in this story" : undefined;
      parts.push({
        what: "ledger",
        title,
        before: old?.now ?? "",
        text: now || "No longer holds",
        kept: now ? { does: "note", ...of, secret } : { does: "end", ...of },
        ...(known ? { known } : {}),
      });
      if (line === "feeling" && now && story.lacksMoods(who.id)) needsMoods = true;
    }
  }
  if (needsMoods) parts.push({ what: "moods", title: "Moods in this story", before: "Off", text: "On" });

  const namesOf = (ids: readonly string[]) => people.filter(({ id }) => ids.includes(id)).map(({ name }) => name);
  for (const one of memories) {
    const names = (value: unknown) =>
      (Array.isArray(value) ? value : []).slice(0, 50).flatMap((name) => find(name)?.id ?? []);
    const wanted = "text" in one ? text(one.text) : undefined;
    const playing = people.find(({ names }) => names.includes("you"))?.id;
    const [learns, forgets] = [names(one.learns), names(one.forgets)];
    if (one.ref === undefined || one.ref === "") {
      if (!wanted) {
        problems.push("Something new to remember needs a text.");
        continue;
      }
      const only = [...new Set([...learns, ...(playing ? [playing] : [])])];
      const about = people.filter((who) => who.names.some((name) => name !== "you" && fold(wanted).includes(fold(name))));
      const wording = {
        title: "",
        text: wanted,
        about: about.map(({ name }) => name),
        pieces: about.map(({ id }) => id),
        keywords: [],
        known_by: { only },
      };
      const title = "New memory";
      // Two that say the same are one.
      if (parts.some((part) => part.kept?.does === "remember" && part.text === wanted)) continue;
      parts.push({ what: "memory", title, before: "", text: wanted, known: knownTo(namesOf(only)), kept: { does: "remember", at, wording } });
      continue;
    }
    const ref = refs.get(String(one.ref));
    const of = ref && remembered.find(({ of }) => of.memory === ref.memory && of.run === ref.run)?.of;
    if (!of) {
      problems.push(`No ${String(one.ref).slice(0, 40)}. Read what is remembered again.`);
      continue;
    }
    const title = `Memory: ${of.title || of.text.split(/\s+/).slice(0, LONGEST_WHO).join(" ")}`;
    const which = { at, memory: of.memory, run: of.run };
    if (wanted === "") {
      parts.push({ what: "memory", title, before: of.text, text: "No longer counts", kept: { does: "forget", ...which } });
      continue;
    }
    if (wanted !== undefined && wanted !== of.text) {
      parts.push({ what: "memory", title, before: of.text, text: wanted, known: knownTo(namesOf(of.knows)), kept: { does: "reword", ...which } });
    }
    // Whoever the person plays knows what the person knows.
    const come = learns.filter((id) => id !== playing && !of.knows.includes(id));
    const go = forgets.filter((id) => of.knows.includes(id) && !come.includes(id));
    if (come.length || go.length) {
      parts.push({
        what: "memory",
        title: `${title}, who knows it`,
        ...whoKnows(namesOf(of.knows), namesOf(come), namesOf(go)),
        kept: { does: "tell", ...which, knows: of.knows, learns: come, forgets: go },
      });
    }
  }
  return { parts, problems, there };
}
