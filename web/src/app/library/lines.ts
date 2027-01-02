/**
 * A published item as text to read, with nothing left out: the publishing
 * screen shows it before it is sent. Every type is taken apart field by field,
 * so a new field does not compile until somebody shows it here.
 */
import { mapSecrets } from "../../engine/map";
import type { MapSecrets } from "../../engine/types/MapSecrets";
import type { Block } from "../../protocol/Block";
import type { BuiltInKind } from "../../protocol/BuiltInKind";
import type { Importance } from "../../protocol/Importance";
import type { Plan } from "../../protocol/Plan";
import type { PromptPlace } from "../../protocol/PromptPlace";
import type { PublicBook } from "../../protocol/PublicBook";
import type { PublicKind } from "../../protocol/PublicKind";
import type { PublicMap } from "../../protocol/PublicMap";
import type { PublicMaps } from "../../protocol/PublicMaps";
import type { PublicOwnThing } from "../../protocol/PublicOwnThing";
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
import { nameHere, tieText } from "../characters/ties";
import { wholeText } from "../characters/whole";
import { isAppLook } from "./looks";

export interface Line {
  /** The same in the next revision, as far as one can tell. */
  key: string;
  label: string;
  /** What someone wrote as its title. Otherwise the label is the app's own word. */
  title?: string;
  text: string;
  /** What makes up the title of a tie, and whether it leads to a piece that is here. */
  tie?: { name: string; what: string; isHere: boolean };
  /** Holds a text to read, in which a name can give way to whoever plays. */
  prose?: true;
  /** Who is told, for a text that an AI reads. */
  reader?: string;
  /** Would spoil the story for someone who wants to play it. */
  secret: boolean;
  /** How the app uses it, and nothing that someone wrote. */
  setting: boolean;
  /** Nobody has written anything in it. */
  empty?: true;
  /** Its number in the item. */
  picture?: number;
  /** Numbers of a map, which nobody reads. The drawing beside it shows them. */
  drawing?: true;
}

export interface Part {
  key: string;
  title: string;
  /** Such as "Person" or "Lorebook". */
  what: string;
  /** All of it would spoil the story. */
  secret: boolean;
  /** What the item is about, who is in it, a further map, a lorebook, its lore, or a kind. */
  group: "front" | "cast" | "map" | "book" | "lore" | "kind";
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
  drawing(text: unknown) {
    const line = { label: "The drawing", text: JSON.stringify(text), secret: false, setting: true };
    this.add(line.label, { ...line, drawing: true });
  }
  picture(label: string, picture: number | null, text = "", secret = false) {
    if (picture !== null) this.add(label, { label, text, secret, setting: false, picture });
  }
  described(label: string, picture: number, text: string) {
    this.add(label, { label, text, secret: false, setting: false, prose: true, picture });
  }
}

type Names = (number: number) => string;
type Others = { nameOf: Names; outcomeOf: Names; inScene: boolean; isSpoiler: (number: number) => boolean };

function place(at: PromptPlace): string {
  return typeof at === "string" ? sentence(at) : `Among the messages, ${at.among_messages.below} from the end`;
}

const shownAs: Record<Shows, string> = { hint: "A hint", noticeable: "Noticeable", strong: "Strong" };

/** What a character knows alone is a secret from whoever plays in the scene, but not from someone who looks at the character. */
function sections(out: Lines, all: readonly PublicSection[], inScene: boolean, own?: string) {
  for (const { title, text, reader, place: at, shows, traits, ...rest } of all) {
    nothingElse(rest);
    const label = title || "Untitled";
    const who = reader === "character" && own ? own : readers[reader];
    out.prose(label, wholeText({ text, traits }) || "Empty", who, reader === "narrator" || (inScene && reader === "character"), title);
    if (!text && !traits?.length) out.all.at(-1)!.empty = true;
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
  const { enabled, always, words, when_it_fits: _, when_linked, chance, order, ...rest } = value;
  nothingElse(rest);
  out.setting("In use", yes(enabled));
  out.setting("Always sent", yes(always));
  out.setting("Comes in when linked", yes(when_linked));
  out.setting("Chance out of 100", chance);
  out.setting("Order", order);
  triggers(out, "Comes in at these words", words);
}

const clock = ({ hour, minute }: { hour: number; minute: number }) =>
  `${hour}:${String(minute).padStart(2, "0")}`;

function plan(out: Lines, value: Plan<number>, nameOf: Names, outcomeOf: Names) {
  const { starts, lasts, outcomes, again, reveals, ...rest } = value;
  nothingElse(rest);
  for (const start of starts) {
    if ("after_messages" in start) out.setting("Starts after messages", start.after_messages.messages);
    else if ("words" in start) triggers(out, "Starts at these words", start.words);
    else if ("chance" in start) out.setting("Chance to start, out of 100", start.chance.percent);
    else if ("sometime" in start) {
      const { since, from, until, ...rest } = start.sometime;
      nothingElse(rest);
      out.setting("Comes some time, after messages", `${since + from} to ${since + until}`);
    } else if ("at_time" in start) {
      const { day, time, ...rest } = start.at_time;
      nothingElse(rest);
      out.setting("Starts in the story on", day === null ? "Every day" : `Day ${day}`);
      if (time !== null) out.setting("Starts at the time", "part" in time ? sentence(time.part) : clock(time.clock));
    } else if ("after_event" in start) {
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
  if (reveals) {
    // The secret itself is among the sections of whoever's it is.
    const { piece, section, ...rest } = reveals;
    nothingElse(rest);
    out.words("Brings out a secret of", `${nameOf(piece)}, section ${section + 1}`, undefined, true);
  }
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

function pieceLines(out: Lines, piece: PublicPiece, { nameOf, outcomeOf, inScene, isSpoiler }: Others) {
  const {
    number: _,
    kind: _kind,
    name,
    summary,
    picture,
    accent,
    tags,
    age,
    nicknames,
    sections: parts,
    importance,
    usage: when,
    place: at,
    links,
    ties = [],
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
  out.words("Nicknames", nicknames?.join(", ") ?? "", readers.everyone);
  if (speaks) voice(out, speaks);
  sections(out, parts, inScene);
  if (event) plan(out, event, nameOf, outcomeOf);
  for (const { to, name: other, what, line, reader, ...rest } of ties) {
    nothingElse(rest);
    // Somebody in the item is called what they are called there.
    // One without any words is shown too, so that it can neither hide nor stop the page.
    const label = tieText({ name: to === null ? other : nameHere(nameOf(to), other), what }) || "Somebody";
    const secret = reader === "narrator" || (inScene && reader === "character") || (to !== null && isSpoiler(to));
    out.prose(label, line, readers[reader], secret, label);
    out.all.at(-1)!.tie = { name: other, what, isHere: to !== null };
  }
  out.words("Leads to", links.map(nameOf).join(", "));
  out.setting("Colour", accent && sentence(accent));
  out.setting("Hidden from whoever plays", yes(spoiler));
  out.setting("Importance", importances[importance]);
  out.setting("Where it stands", place(at));
  usage(out, when);
}

function sceneLines(out: Lines, scene: PublicScene, nameOf: Names) {
  const { name, summary, picture, tags, sections: parts, cast, groups, narrator, turns, openings, page, map: _, ...rest } =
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

/** What an item about maps is made of, and what of it only shows to those who ask. */
interface Known {
  names: readonly string[];
  secrets: MapSecrets;
}

/** Words for how something looks. The app's own say nothing about whoever made the map. */
function looks(out: Lines, words: readonly string[], secret = false) {
  for (const word of new Set(words)) {
    if (!isAppLook(word)) out.words("A word for how something looks", word, undefined, secret);
  }
}

/** What the drawing cannot say, and then all of its numbers in one line. */
function mapLines(out: Lines, map: PublicMap, { names, secrets }: Known, at: number) {
  const { name, inside, distance, look, theme, floors, stairs, spots, within, ways, shapes, things, sown, ...rest } =
    map;
  nothingElse(rest);
  const nameOf = (place: number) => names[place] ?? `Number ${place}`;
  const isSecret = ({ floor, belongs }: { floor: number; belongs: number | null }) =>
    (belongs !== null && secrets.places[belongs]) || secrets.floors[at]?.[floor] || false;
  out.words("Name of the map", name);
  if (inside !== null) out.words("Lies in", nameOf(inside), undefined, secrets.places[inside]);
  floors.forEach(({ name, ...rest }, floor) => {
    nothingElse(rest);
    out.words("Floor", name, undefined, secrets.floors[at]?.[floor]);
  });
  const { from, name: called, colours, forms, ...more } = theme;
  nothingElse(more);
  out.words("Its look is called", called);
  looks(out, [from, ...[...colours, ...forms].flatMap(({ part, word }) => [part, word])]);
  for (const { ground: _g, points: _p, mask: _m, line: _l, width: _w, height: _h, floor, belongs, ...words } of shapes) {
    const { name, form, colour, theme, ...rest } = words;
    nothingElse(rest);
    const secret = isSecret({ floor, belongs });
    out.words("Written on the ground", name, undefined, secret);
    looks(out, [form, colour, theme], secret);
  }
  for (const { thing: _t, at: _a, size: _s, tall: _h, turn: _u, floor, belongs, ...words } of things) {
    const { form, colour, ...rest } = words;
    nothingElse(rest);
    looks(out, [form, colour], isSecret({ floor, belongs }));
  }
  for (const { mix, laid: _l, floor, belongs, ...rest } of sown) {
    nothingElse(rest);
    looks(out, mix.flatMap(({ form, colour }) => [form, colour]), isSecret({ floor, belongs }));
  }
  out.setting("A step between two places", sentence(distance));
  out.setting("Shown as", sentence(look));
  if (ways.length) out.setting("Ways", ways.map(({ from, to }) => `${nameOf(from)} to ${nameOf(to)}`).join("; "));
  if (within.length) {
    out.setting("Inside others", within.map(({ place, inside }) => `${nameOf(place)} in ${nameOf(inside)}`).join("; "));
  }
  out.drawing([theme, stairs, spots, ways, shapes, things, sown]);
}

function ownThing(out: Lines, { name, made, ...rest }: PublicOwnThing, secret = false) {
  nothingElse(rest);
  out.words("A kind of thing", name, undefined, secret);
  if ("picture" in made) return out.picture("What it looks like", made.picture, name, secret);
  const { drawn } = made;
  if ("form" in drawn) looks(out, [drawn.form.form, ...drawn.form.colours.flatMap(({ part, word }) => [part, word])], secret);
  else if ("solids" in drawn) looks(out, drawn.solids.map(({ colour }) => colour), secret);
  else if ("outline" in drawn) looks(out, [drawn.outline.colour], secret);
  out.drawing(drawn);
}

function mapsLines(out: Lines, maps: PublicMaps, known: Known) {
  const { name, summary, picture, tags, places: _, maps: all, own, ...rest } = maps;
  nothingElse(rest);
  out.picture("Picture", picture, name);
  out.prose("In one line", summary);
  out.words("Tags", tags.join(", "));
  const { names, secrets } = known;
  names.forEach((name, at) => out.words("Place", name, undefined, secrets.places[at]));
  own.forEach((one, at) => ownThing(out, one, secrets.own[at]));
  if (all[0]) mapLines(out, all[0], known, 0);
}

/** The maps that an item is about, or that a scene brings along. */
export const mapsOf = ({ body }: PublicStory): PublicMaps | undefined =>
  body === "lorebook" ? undefined : "map" in body ? body.map : "scene" in body ? body.scene.map : undefined;

/** Every part of an item, that which it is about first. */
export function partsOf(story: PublicStory): Part[] {
  const { body, kinds: own, books, ...rest } = story;
  nothingElse(rest);
  const scene = body !== "lorebook" && "scene" in body ? body.scene : undefined;
  const character = body !== "lorebook" && "character" in body ? body.character : undefined;
  const maps = mapsOf(story);
  const all = piecesOf(story);
  const names = new Map(all.map((piece) => [piece.number, piece.name || "Untitled"]));
  const nameOf: Names = (number) => names.get(number) ?? `Number ${number}`;
  const spoilers = new Set(all.flatMap(({ number, spoiler }) => (spoiler ? [number] : [])));
  const isSpoiler = (number: number) => spoilers.has(number);
  const ends = new Map(all.flatMap(({ plan }) => plan?.outcomes.map(({ id, point }) => [id, point]) ?? []));
  const outcomeOf: Names = (number) => ends.get(number) ?? `Number ${number}`;
  const secrets = maps && mapSecrets(story);
  /** Places that lie in a spoiler, by the numbers of their pieces. */
  const deep = new Set(maps?.places.flatMap((one, at) => ("piece" in one && secrets?.places[at] ? [one.piece] : [])));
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
      pieceLines(out, piece, { nameOf, outcomeOf, inScene: scene !== undefined, isSpoiler });
    };
    const secret = piece.spoiler || deep.has(piece.number);
    return part(group, `piece ${piece.number}`, piece.name || "Untitled", kindOf(piece), secret, lines, book);
  };

  const parts: Part[] = [];
  if (scene) parts.push(part("front", "scene", scene.name || "Untitled", "Scene", false, (out) => sceneLines(out, scene, nameOf)));
  if (character) parts.push(piecePart("front", character));
  if (maps && secrets) {
    const names = maps.places.map((place) => ("named" in place ? place.named : nameOf(place.piece)));
    const known = { names, secrets };
    const fill = (out: Lines) => mapsLines(out, maps, known);
    if (scene) parts.push(part("map", "map", maps.maps[0]?.name || "The map", "The map of the scene", false, fill));
    else parts.push(part("front", "map", maps.name || "Untitled", "Map", false, fill));
    maps.maps.forEach((map, at) => {
      if (at === 0) return;
      const title = map.name || (map.inside !== null && names[map.inside]) || "Untitled";
      const fill = (out: Lines) => mapLines(out, map, known, at);
      parts.push(part("map", `map ${at}`, title, "A map inside it", secrets.maps[at] ?? false, fill));
    });
  }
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
  drawing?: true;
}

/** One revision: its parts, and the ids of its pictures by their numbers. */
export interface Revised {
  parts: readonly Part[];
  pictures: readonly string[];
}

/** What an update adds, changes and takes away, in the order of the new one. */
export function differences(before: Revised, now: Revised): Difference[] {
  type Row = { part: string; label: string; text: string; id?: string | undefined; secret: boolean; setting: boolean; drawing?: true };
  const table = ({ parts, pictures }: Revised) => {
    const rows = new Map<string, Row>();
    for (const { key, title, what, secret: all, lines } of parts) {
      const name = { part: title, label: "Name", text: `${title} (${what})` };
      rows.set(`${key}/`, { ...name, secret: all, setting: false });
      for (const { key: line, label, text, picture, secret, setting, drawing } of lines) {
        const id = picture === undefined ? undefined : (pictures[picture] ?? "");
        rows.set(`${key}/${line}`, {
          part: title,
          label,
          text,
          id,
          secret: secret || all,
          setting,
          ...(drawing && { drawing }),
        });
      }
    }
    return rows;
  };
  const [old, fresh] = [table(before), table(now)];
  const found: Difference[] = [];
  for (const [key, { part, label, text, id, secret, setting, drawing }] of fresh) {
    const was = old.get(key);
    if (was?.text === text && was.id === id) continue;
    const picture = was !== undefined && was.id !== id;
    found.push({ key, part, label, before: was?.text, now: text, picture, secret, setting, ...(drawing && { drawing }) });
  }
  for (const [key, { text, id: _, ...row }] of old) {
    if (!fresh.has(key)) found.push({ key, ...row, before: text, now: undefined, picture: false });
  }
  return found;
}

/** How many parts would spoil something. A section that nobody filled in does not. */
export const secretsIn = (parts: readonly Part[]): number =>
  parts.reduce(
    (sum, part) => sum + (part.secret ? 1 : part.lines.filter(({ secret, empty }) => secret && !empty).length),
    0,
  );

/** Every piece in an item. */
export const piecesOf = ({ body, books }: PublicStory): PublicPiece[] => [
  ...(body === "lorebook"
    ? []
    : "character" in body
      ? [body.character]
      : "scene" in body
        ? body.scene.cast.map(({ piece }) => piece)
        : []),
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
