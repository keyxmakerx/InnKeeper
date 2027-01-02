/**
 * Everything that is in a share, in the order in which a person reads it. The
 * sender sees it before it is sent, and the receiver before keeping it, so a
 * text that is left out here would go along unseen. A test looks for each one.
 */
import type { Icon } from "../../protocol/Icon";
import type { Page } from "../../protocol/Page";
import type { Plan } from "../../protocol/Plan";
import type { PublicPiece } from "../../protocol/PublicPiece";
import type { PublicSection } from "../../protocol/PublicSection";
import type { PublicTie } from "../../protocol/PublicTie";
import type { Share } from "../../protocol/Share";
import type { SharedSpeaker } from "../../protocol/SharedSpeaker";
import type { Stamp } from "../../protocol/Stamp";
import type { Triggers } from "../../protocol/Triggers";
import type { Accent } from "../../ui/theme";
import { readerNames } from "../../ui/readers";
import { piecesOf } from "../library/lines";
import { builtInLook } from "../characters/story/values";
import { nameHere, tieText } from "../characters/ties";
import { wholeText } from "../characters/whole";
import { partsOf } from "../library/lines";

export interface Part {
  title: string;
  /** Such as who reads it. */
  note?: string;
  text: string;
}

export interface Group {
  title: string;
  kind?: { label: string; icon: Icon; accent: Accent };
  /** Comes along, and is not used until somebody turns it on. */
  off?: boolean;
  /** Drawn, beside its words. */
  map?: true;
  /** Numbers of pictures. */
  pictures: number[];
  parts: Part[];
}

export interface Line {
  name: string;
  stamp: string;
  text: string;
}

const WATCHER = "Only the AI that watches for it, if that is turned on";

/** What to call it in a sentence. */
export function nameOf({ story: { body, books } }: Share): string {
  if (body === "lorebook") return books[0]?.name ?? "";
  if ("character" in body) return body.character.name;
  return "scene" in body ? body.scene.name : body.map.name;
}

const stampText = (stamp: Stamp | null) =>
  stamp ? [stamp.time, stamp.place].filter(Boolean).join(", ") : "";

const part = (title: string, text: string, note?: string): Part[] => (text ? [{ title, text, note }] : []);

const sections = (all: readonly PublicSection[]): Part[] =>
  all.map(({ title, text, traits, reader }) => ({ title: title || "Untitled", text: wholeText({ text, traits }), note: readerNames[reader] }));

function words(title: string, { any, also }: Triggers): Part[] {
  return [...part(title, any.join(", ")), ...part("Together with one of these", also.join(", "))];
}

function planned({ starts, outcomes }: Plan<number>): Part[] {
  return [
    ...starts.flatMap((start) => {
      if ("words" in start) return words("Starts when one of these is said", start.words);
      return "reached" in start
        ? part("Starts when this has happened", start.reached.point, WATCHER)
        : [];
    }),
    ...outcomes.flatMap(({ point, fact, unnoticed }) => {
      const reader = readerNames[unnoticed ? "narrator" : "everyone"];
      return [
        ...part("Can end like this", point, fact ? WATCHER : reader),
        ...part("What is remembered then", fact, reader),
      ];
    }),
  ];
}

const blocks = ({ blocks }: Page<number>): Part[] =>
  blocks.flatMap((block) => {
    if (block === "divider") return [];
    if ("heading" in block) return part("On its front page", block.heading.text);
    if ("text" in block) return part("On its front page", block.text.text);
    return part("A picture on its front page", block.picture.description);
  });

const pagePictures = ({ blocks }: Page<number>) =>
  blocks.flatMap((block) =>
    block !== "divider" && "picture" in block ? [block.picture.picture] : [],
  );

const numbers = (...all: (number | null)[]) => all.filter((one) => one !== null);

export function contentsOf(share: Share): { groups: Group[]; messages: Line[] } {
  const { body, kinds, books } = share.story;

  function lookOf({ kind }: PublicPiece): Group["kind"] {
    if ("built_in" in kind) return builtInLook(kind.built_in);
    const own = kinds.find(({ number }) => number === kind.own);
    return own ? { label: own.name, icon: own.icon, accent: own.accent } : builtInLook("other");
  }

  const names = new Map(piecesOf(share.story).map(({ number, name }) => [number, name]));
  /** Also without a line, so that nobody is named unseen. */
  const tied = ({ to, name, what, line, reader }: PublicTie): Part => ({
    title: tieText({ name: to === null ? name : nameHere(names.get(to) ?? "", name), what }) || "Somebody",
    text: line,
    note: readerNames[reader],
  });

  function piece(one: PublicPiece, more: Part[] = []): Group {
    const { voice, plan, usage, spoiler } = one;
    return {
      title: one.name,
      kind: lookOf(one),
      off: !usage.enabled,
      pictures: numbers(one.picture),
      parts: [
        ...part("In one line", one.summary, readerNames[spoiler ? "narrator" : "everyone"]),
        ...part("Age", one.age === null ? "" : String(one.age)),
        ...more,
        ...part("Tags", one.tags.join(", ")),
        ...part("Called", voice?.called ?? "", readerNames.everyone),
        ...part("Nicknames", one.nicknames?.join(", ") ?? "", readerNames.everyone),
        ...sections(one.sections),
        ...(one.ties ?? []).map(tied),
        ...words("Comes in when one of these is said", usage.words),
        ...(plan ? planned(plan) : []),
        ...part("Lines that show how they talk", voice?.examples ?? "", readerNames.character),
        ...(voice?.openings ?? []).flatMap(({ title, text, stamp }) => [
          { title: title || "First message", text, note: stampText(stamp) },
        ]),
      ],
    };
  }

  const groups: Group[] = [];
  const cast = new Map<number, string>();
  if (body !== "lorebook" && "character" in body) groups.push(piece(body.character));
  if (body !== "lorebook" && "scene" in body) {
    const { scene } = body;
    const { play } = share;
    groups.push({
      title: scene.name || "A story with no name",
      pictures: [...numbers(scene.picture), ...pagePictures(scene.page)],
      parts: [
        ...part("In one line", scene.summary),
        ...part("Tags", scene.tags.join(", ")),
        ...blocks(scene.page),
        ...sections(scene.sections),
        ...scene.openings.map(({ title, text, stamp }) => ({
          title: title || "A way in",
          text,
          note: stampText(stamp),
        })),
        ...part("How the narrator tells it", scene.narrator.instructions, readerNames.narrator),
        ...part("Author’s note", play?.note?.text ?? "", readerNames.everyone),
        ...part("Your own instructions, at the start", play?.instructions ?? "", readerNames.everyone),
        ...part("Your own instructions, at the end", play?.closing ?? "", readerNames.everyone),
      ],
    });
    if (scene.map) {
      const maps = partsOf(share.story).filter(({ group }) => group === "map");
      groups.push({
        title: "The map",
        map: true,
        pictures: [],
        // The numbers of it stand in the drawing.
        parts: maps.flatMap(({ title, lines }, at) => [
          ...(at ? part("A map inside it", title) : []),
          ...lines.flatMap(({ label, text, drawing }) => (drawing ? [] : part(label, text))),
        ]),
      });
    }
    for (const { piece: one, group } of scene.cast) {
      cast.set(one.number, one.name);
      const name = scene.groups.find(({ number }) => number === group)?.name ?? "";
      groups.push(piece(one, part("Group", name)));
    }
    for (const person of play?.people ?? []) {
      if (person.character !== null) continue;
      groups.push({
        title: person.name || "Whoever opens the link",
        pictures: [],
        parts: [
          {
            title: "Played by a person",
            text: person.name
              ? "Only the name and the age come along."
              : "Whoever opens the link takes this place.",
          },
          ...part("Age", person.age === null ? "" : String(person.age)),
        ],
      });
    }
  }
  for (const book of books) {
    groups.push({
      title: book.name,
      kind: { label: "Lorebook", icon: "book", accent: "gray" },
      pictures: numbers(book.picture),
      parts: [...part("In one line", book.summary), ...part("Tags", book.tags.join(", "))],
    });
    groups.push(...book.pieces.map((one) => piece(one)));
  }

  const people = share.play?.people ?? [];
  function speaker(from: SharedSpeaker, name: string): string {
    if (name) return name;
    if (from === "narrator") return "Narrator";
    if (from === "gone") return "Someone who left";
    const character = "character" in from ? from.character : people[from.person]?.character;
    return (character != null && cast.get(character)) || "Whoever opens the link";
  }
  const messages = (share.play?.messages ?? []).map(({ from, name, text, stamp }) => ({
    name: speaker(from, name),
    stamp: stampText(stamp),
    text,
  }));
  return { groups, messages };
}

/** Where a JSON pointer into the share leads, in words, and the text there. */
export function placeAt(share: Share, pointer: string): { where: string; text: string } {
  let now: unknown = share;
  const names: string[] = [];
  const steps = pointer.split("/").slice(1);
  steps.forEach((step, at) => {
    if (typeof now !== "object" || now === null) return;
    const next = (now as Record<string, unknown>)[step.replaceAll("~1", "/").replaceAll("~0", "~")];
    if (steps[at - 1] === "messages") names.push(`Message ${Number(step) + 1}`);
    else if (typeof next === "object" && next !== null) {
      const { name, title } = next as { name?: unknown; title?: unknown };
      const called = name || title;
      if (typeof called === "string") names.push(steps[at - 1] === "ties" ? `connection to ${called}` : called);
    }
    now = next;
  });
  return { where: names.join(", ") || "The story", text: typeof now === "string" ? now : "" };
}

/** The words around a name in a long text, or the beginning of it. */
export function around(text: string, names: readonly string[]): string {
  const EACH_SIDE = 60;
  const low = text.toLocaleLowerCase();
  const parts = names.flatMap((name) => [name, ...name.split(/[^\p{L}\p{N}]+/u)]);
  const found = parts.filter((one) => one.length > 1).map((one) => low.indexOf(one.toLocaleLowerCase()));
  const at = Math.min(...found.filter((one) => one >= 0));
  const start = Number.isFinite(at) ? Math.max(0, at - EACH_SIDE) : 0;
  const end = start + 2 * EACH_SIDE + 20;
  const line = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${line}${end < text.length ? "…" : ""}`;
}
