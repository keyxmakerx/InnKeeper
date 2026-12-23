/**
 * A published item as text to read, with nothing left out: the publishing
 * screen shows it before it is sent. Every type is taken apart field by field,
 * so a new field does not compile until somebody shows it here.
 */
import type { Block } from "../../protocol/Block";
import type { BuiltInKind } from "../../protocol/BuiltInKind";
import type { Importance } from "../../protocol/Importance";
import type { Plan } from "../../protocol/Plan";
import type { PromptPlace } from "../../protocol/PromptPlace";
import type { PublicBook } from "../../protocol/PublicBook";
import type { PublicKind } from "../../protocol/PublicKind";
import type { PublicPiece } from "../../protocol/PublicPiece";
import type { PublicReader } from "../../protocol/PublicReader";
import type { PublicScene } from "../../protocol/PublicScene";
import type { PublicSection } from "../../protocol/PublicSection";
import type { PublicStory } from "../../protocol/PublicStory";
import type { PublicVoice } from "../../protocol/PublicVoice";
import type { Shows } from "../../protocol/Shows";
import type { Stamp } from "../../protocol/Stamp";
import type { Triggers } from "../../protocol/Triggers";
import type { Usage } from "../../protocol/Usage";

export interface Line {
  /** The same in the next revision, as far as one can tell. */
  key: string;
  label: string;
  /** What someone wrote as its title. Otherwise the label is the app's own word. */
  title?: string;
  text: string;
  /** Holds a text to read, in which a name can give way to whoever plays. */
  prose?: true;
  /** Who is told, for a text that an AI reads. */
  reader?: string;
  /** Would spoil the story for someone who wants to play it. */
  secret: boolean;
  /** How the app uses it, and nothing that someone wrote. */
  setting: boolean;
  /** Its number in the item. */
  picture?: number;
}

export interface Part {
  key: string;
  title: string;
  /** Such as "Person" or "Lorebook". */
  what: string;
  /** All of it would spoil the story. */
  secret: boolean;
  /** What the item is about, who is in it, a lorebook, its lore, or a kind. */
  group: "front" | "cast" | "book" | "lore" | "kind";
  /** For a lorebook and its lore: which one. */
  book?: number;
  lines: Line[];
}

const kinds: Record<BuiltInKind, string> = {
  person: "Person",
  place: "Place",
  faction: "Group",
  thing: "Thing",
  event: "Event",
  rule: "Rule",
  plot: "Plot",
  other: "Other",
};
const readers: Record<PublicReader, string> = {
  everyone: "Everyone in the scene may know",
  character: "Only this character and the narrator know",
  narrator: "Only the narrator knows",
};
const importances: Record<Importance, string> = {
  minor: "Minor",
  supporting: "Supporting",
  standard: "Standard",
  important: "Important",
  critical: "Critical",
};
const WATCHER = "Only the AI that watches for it knows, if that is turned on";

/** Compiles only if every field was taken out before. */
const nothingElse = (_: { [key: string]: never }) => {};
const yes = (value: boolean) => (value ? "Yes" : "No");
const sentence = (code: string) => (code[0]!.toUpperCase() + code.slice(1)).replaceAll("_", " ");

/** Collects the lines of one part. What is empty needs no line. */
class Lines {
  readonly all: Line[] = [];
  private readonly used = new Map<string, number>();

  private add(name: string, line: Omit<Line, "key">) {
    const n = this.used.get(name) ?? 0;
    this.used.set(name, n + 1);
    this.all.push({ key: n ? `${name} ${n + 1}` : name, ...line });
  }
  words(label: string, text: string, reader?: string, secret = false, title = "") {
    if (text) {
      this.add(label, { label, text, secret, setting: false, ...(title && { title }), ...(reader && { reader }) });
    }
  }
  prose(label: string, text: string, reader?: string, secret = false, title = "") {
    if (!text && !title) return;
    this.add(label, {
      label,
      text: text || "Empty",
      secret,
      setting: false,
      prose: true,
      ...(title && { title }),
      ...(reader && { reader }),
    });
  }
  setting(label: string, text: string | number | null) {
    if (text !== null && text !== "") {
      this.add(label, { label, text: String(text), secret: false, setting: true });
    }
  }
  picture(label: string, picture: number | null, text = "") {
    if (picture !== null) this.add(label, { label, text, secret: false, setting: false, picture });
  }
  described(label: string, picture: number, text: string) {
    this.add(label, { label, text, secret: false, setting: false, prose: true, picture });
  }
}

type Names = (number: number) => string;

function place(at: PromptPlace): string {
  return typeof at === "string" ? sentence(at) : `Among the messages, ${at.among_messages.below} from the end`;
}

const shownAs: Record<Shows, string> = { hint: "A hint", noticeable: "Noticeable", strong: "Strong" };

/** What a character knows alone is a secret from whoever plays in the scene, but not from someone who looks at the character. */
function sections(out: Lines, all: readonly PublicSection[], inScene: boolean, own?: string) {
  for (const { title, text, reader, place: at, shows, ...rest } of all) {
    nothingElse(rest);
    const label = title || "Untitled";
    const who = reader === "character" && own ? own : readers[reader];
    out.prose(label, text || "Empty", who, reader === "narrator" || (inScene && reader === "character"), title);
    if (at !== null) out.setting(`Where "${label}" stands`, place(at));
    if (shows) out.setting(`How strongly "${label}" shows`, shownAs[shows]);
  }
}

function stamp(out: Lines, label: string, at: Stamp | null) {
  if (!at) return;
  const { time, place, ...rest } = at;
  nothingElse(rest);
  out.words(`${label}: when`, time);
  out.words(`${label}: where`, place);
}

function triggers(out: Lines, label: string, words: Triggers) {
  const { any, also, also_rule, exact_case, whole_words, patterns, look_back, ...rest } = words;
  nothingElse(rest);
  out.words(label, any.join(", "));
  out.words(`${label}, together with`, also.join(", "));
  out.setting(`${label}: which of the others`, sentence(also_rule));
  out.setting(`${label}: capital letters count`, yes(exact_case));
  out.setting(`${label}: whole words only`, yes(whole_words));
  out.setting(`${label}: patterns`, yes(patterns));
  out.setting(`${label}: messages searched`, look_back);
}

function usage(out: Lines, value: Usage) {
  const { enabled, always, words, when_it_fits, when_linked, chance, order, ...rest } = value;
  nothingElse(rest);
  out.setting("In use", yes(enabled));
  out.setting("Always sent", yes(always));
  out.setting("Comes in when it fits", yes(when_it_fits));
  out.setting("Comes in when linked", yes(when_linked));
  out.setting("Chance out of 100", chance);
  out.setting("Order", order);
  triggers(out, "Comes in at these words", words);
}

function plan(out: Lines, value: Plan<number>, nameOf: Names, outcomeOf: Names) {
  const { starts, lasts, outcomes, again, ...rest } = value;
  nothingElse(rest);
  for (const start of starts) {
    if ("after_messages" in start) out.setting("Starts after messages", start.after_messages.messages);
    else if ("words" in start) triggers(out, "Starts at these words", start.words);
    else if ("chance" in start) out.setting("Chance to start, out of 100", start.chance.percent);
    else if ("after_event" in start) {
      const { event, outcome, ...rest } = start.after_event;
      nothingElse(rest);
      const how = outcome === null ? "" : `, if it ended with: ${outcomeOf(outcome)}`;
      out.words("Starts after", nameOf(event) + how, undefined, true);
    } else {
      const { point, watched, ...rest } = start.reached;
      nothingElse(rest);
      out.prose("Starts when this has happened", point, WATCHER, true);
      out.setting("An AI watches for that", yes(watched));
    }
  }
  out.setting("Lasts for messages", lasts);
  for (const { id: _, point, watched, fact, unnoticed, ...rest } of outcomes) {
    nothingElse(rest);
    const reader = unnoticed ? readers.narrator : readers.everyone;
    out.prose("Can end like this", point, fact ? WATCHER : reader, true);
    out.prose("What is remembered then", fact, reader, true);
    out.setting("An AI watches for that end", yes(watched));
    out.setting("Nobody notices that end", yes(unnoticed));
  }
  out.setting(
    "Happens again",
    typeof again === "string" ? sentence(again) : `After ${again.after_pause.messages} messages`,
  );
}

function voice(out: Lines, value: PublicVoice) {
  const { called, openings, examples, talkativeness, wordiness, playable, ...rest } = value;
  nothingElse(rest);
  out.words("Called", called, readers.everyone);
  for (const { title, text, group, stamp: at, ...rest } of openings) {
    nothingElse(rest);
    const label = title || "First message";
    out.prose(label, text, "Shown when a story begins", false, title);
    stamp(out, label, at);
    out.setting(`"${label}" is for a group`, yes(group));
  }
  out.prose("Lines that show how they talk", examples, readers.character);
  out.setting("Speaks up, out of 100", talkativeness);
  out.setting("How long they speak", sentence(wordiness));
  out.setting("Can be played", yes(playable));
}

function pieceLines(out: Lines, piece: PublicPiece, nameOf: Names, outcomeOf: Names, inScene: boolean) {
  const {
    number: _,
    kind: _kind,
    name,
    summary,
    picture,
    accent,
    tags,
    age,
    sections: parts,
    importance,
    usage: when,
    place: at,
    links,
    spoiler,
    voice: speaks,
    plan: event,
    ...rest
  } = piece;
  nothingElse(rest);
  out.picture("Portrait", picture, name);
  out.prose("In one line", summary, spoiler ? readers.narrator : readers.everyone);
  out.words("Tags", tags.join(", "));
  out.words("Age", age === null ? "" : String(age));
  if (speaks) voice(out, speaks);
  sections(out, parts, inScene);
  if (event) plan(out, event, nameOf, outcomeOf);
  out.words("Leads to", links.map(nameOf).join(", "));
  out.setting("Colour", accent && sentence(accent));
  out.setting("Hidden from whoever plays", yes(spoiler));
  out.setting("Importance", importances[importance]);
  out.setting("Where it stands", place(at));
  usage(out, when);
}

function sceneLines(out: Lines, scene: PublicScene, nameOf: Names) {
  const { name, summary, picture, tags, sections: parts, cast, groups, narrator, turns, openings, page, ...rest } =
    scene;
  nothingElse(rest);
  out.picture("Picture", picture, name);
  out.prose("In one line", summary);
  out.words("Tags", tags.join(", "));
  sections(out, parts, true, readers.narrator);
  for (const { title, text, speaker, stage, stamp: at, ...rest } of openings) {
    nothingElse(rest);
    const label = title || "Opening";
    out.prose(label, text, "Shown when a story begins", false, title);
    out.words(`${label}: who says it`, speaker === null ? "" : nameOf(speaker));
    out.words(`${label}: on stage`, stage.map(nameOf).join(", "));
    stamp(out, label, at);
  }
  const { style, instructions, ...more } = narrator;
  nothingElse(more);
  out.prose("For the narrator", instructions, readers.narrator, true);
  out.setting(
    "Narrator",
    typeof style === "string"
      ? style === "none"
        ? "No narrator"
        : "Speaks for everyone"
      : `Beside the cast. Speaks: ${sentence(style.beside_cast.speaks)}`,
  );
  const { order, most, repeat, ...left } = turns;
  nothingElse(left);
  out.setting("Who speaks next", sentence(order));
  out.setting("Replies in a row, at most", most);
  out.setting("Someone may speak twice in a row", yes(repeat));
  for (const { number, name, ...rest } of groups) {
    nothingElse(rest);
    const members = cast.filter(({ group }) => group === number).map(({ piece }) => piece.name);
    out.words(`Group "${name || "Untitled"}"`, members.join(", ") || "Nobody", undefined, false, name);
  }
  const { accent, blocks, ...last } = page;
  nothingElse(last);
  out.setting("Colour of its page", sentence(accent));
  for (const one of blocks) block(out, one);
}

function block(out: Lines, one: Block<number>) {
  if (one === "divider") return out.setting("On its page", "A line across");
  if ("picture" in one) {
    const { picture, description, ...rest } = one.picture;
    nothingElse(rest);
    return out.described("Picture on its page", picture, description);
  }
  const heading = "heading" in one;
  const { text, accent, ...rest } = heading ? one.heading : one.text;
  nothingElse(rest);
  const label = heading ? "Heading on its page" : "Text on its page";
  out.prose(label, text);
  out.setting(`${label}: colour`, accent && sentence(accent));
}

/** Every part of an item, that which it is about first. */
export function partsOf(story: PublicStory): Part[] {
  const { body, kinds: own, books, ...rest } = story;
  nothingElse(rest);
  const scene = body !== "lorebook" && "scene" in body ? body.scene : undefined;
  const character = body !== "lorebook" && "character" in body ? body.character : undefined;
  const all = piecesOf(story);
  const names = new Map(all.map((piece) => [piece.number, piece.name || "Untitled"]));
  const nameOf: Names = (number) => names.get(number) ?? `Number ${number}`;
  const ends = new Map(all.flatMap(({ plan }) => plan?.outcomes.map(({ id, point }) => [id, point]) ?? []));
  const outcomeOf: Names = (number) => ends.get(number) ?? `Number ${number}`;
  const kindOf = ({ kind }: PublicPiece) =>
    "built_in" in kind ? kinds[kind.built_in] : (own.find(({ number }) => number === kind.own)?.name ?? "Other");

  const part = (
    group: Part["group"],
    key: string,
    title: string,
    what: string,
    secret: boolean,
    fill: (out: Lines) => void,
    book?: number,
  ): Part => {
    const out = new Lines();
    fill(out);
    return { group, key, title, what, secret, lines: out.all, ...(book !== undefined && { book }) };
  };
  const piecePart = (
    group: Part["group"],
    piece: PublicPiece,
    fill: (out: Lines) => void = () => {},
    book?: number,
  ) => {
    const lines = (out: Lines) => {
      fill(out);
      pieceLines(out, piece, nameOf, outcomeOf, scene !== undefined);
    };
    return part(group, `piece ${piece.number}`, piece.name || "Untitled", kindOf(piece), piece.spoiler, lines, book);
  };

  const parts: Part[] = [];
  if (scene) parts.push(part("front", "scene", scene.name || "Untitled", "Scene", false, (out) => sceneLines(out, scene, nameOf)));
  if (character) parts.push(piecePart("front", character));
  for (const { piece, importance, group, ...rest } of scene?.cast ?? []) {
    nothingElse(rest);
    parts.push(
      piecePart("cast", piece, (out) => {
        out.setting("Importance in this scene", importance && importances[importance]);
        const name = scene!.groups.find(({ number }) => number === group)?.name;
        out.setting("Group", group === null ? null : name || `Number ${group}`);
      }),
    );
  }
  books.forEach((book: PublicBook, at) => {
    const { name, summary, picture, tags, look_back, owner, pieces, ...rest } = book;
    nothingElse(rest);
    parts.push(
      part("book", `book ${at}`, name || "Untitled", "Lorebook", false, (out) => {
        out.picture("Picture", picture, name);
        out.prose("In one line", summary);
        out.words("Tags", tags.join(", "));
        out.setting("Messages searched", look_back);
        out.setting("Belongs to", owner === null ? null : nameOf(owner));
        out.setting("Entries of lore", pieces.length);
      }, at),
      ...pieces.map((piece) => piecePart("lore", piece, undefined, at)),
    );
  });
  own.forEach((kind: PublicKind) => {
    const { number, name, accent, icon, people, ...rest } = kind;
    nothingElse(rest);
    parts.push(
      part("kind", `kind ${number}`, name || "Untitled", "Kind", false, (out) => {
        out.setting("Colour", sentence(accent));
        out.setting("Sign", sentence(icon));
        out.setting("For people", yes(people));
      }),
    );
  });
  return parts;
}

export interface Difference {
  key: string;
  part: string;
  label: string;
  /** Undefined if it was not there. */
  before: string | undefined;
  now: string | undefined;
  /** The picture itself is another one. */
  picture: boolean;
  secret: boolean;
  setting: boolean;
}

/** One revision: its parts, and the ids of its pictures by their numbers. */
export interface Revised {
  parts: readonly Part[];
  pictures: readonly string[];
}

/** What an update adds, changes and takes away, in the order of the new one. */
export function differences(before: Revised, now: Revised): Difference[] {
  type Row = { part: string; label: string; text: string; id?: string | undefined; secret: boolean; setting: boolean };
  const table = ({ parts, pictures }: Revised) => {
    const rows = new Map<string, Row>();
    for (const { key, title, what, secret: all, lines } of parts) {
      const name = { part: title, label: "Name", text: `${title} (${what})` };
      rows.set(`${key}/`, { ...name, secret: all, setting: false });
      for (const { key: line, label, text, picture, secret, setting } of lines) {
        const id = picture === undefined ? undefined : (pictures[picture] ?? "");
        rows.set(`${key}/${line}`, { part: title, label, text, id, secret: secret || all, setting });
      }
    }
    return rows;
  };
  const [old, fresh] = [table(before), table(now)];
  const found: Difference[] = [];
  for (const [key, { part, label, text, id, secret, setting }] of fresh) {
    const was = old.get(key);
    if (was?.text === text && was.id === id) continue;
    const picture = was !== undefined && was.id !== id;
    found.push({ key, part, label, before: was?.text, now: text, picture, secret, setting });
  }
  for (const [key, { text, id: _, ...row }] of old) {
    if (!fresh.has(key)) found.push({ key, ...row, before: text, now: undefined, picture: false });
  }
  return found;
}

/** Every piece in an item. */
export const piecesOf = ({ body, books }: PublicStory): PublicPiece[] => [
  ...(body === "lorebook"
    ? []
    : "character" in body
      ? [body.character]
      : body.scene.cast.map(({ piece }) => piece)),
  ...books.flatMap(({ pieces }) => pieces),
];

/** Everyone who needs an age of 18 or over at the levels for adults. */
export const peopleOf = (story: PublicStory): PublicPiece[] =>
  piecesOf(story).filter(({ kind, age, voice }) => {
    const person =
      "built_in" in kind
        ? kind.built_in === "person"
        : (story.kinds.find(({ number }) => number === kind.own)?.people ?? false);
    return person || voice !== null || age !== null;
  });
