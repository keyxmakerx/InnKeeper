import { emptyMessage, openMessage, openRoleplay } from "../../../engine/saved";
import type { LedgerChange } from "../../../protocol/LedgerChange";
import type { Piece } from "../../../protocol/Piece";
import type { Present } from "../../../protocol/Present";
import type { SavedMessage } from "../../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { Section } from "../../../protocol/Section";
import type { Speaker } from "../../../protocol/Speaker";
import { newPersona } from "../../characters/personas";
import { isPerson, speakerId } from "../../chat/story.svelte";
import type { Aside, NewIds, PlayerMessage, Rules, TogetherCast } from "../parts";

/** Stands in for the engine's part until it is there: what may leave the host's
 * browser, field by field, and what is taken in from others. */

const open = (sections: readonly Section[]) =>
  sections.filter(({ reader }) => reader === "everyone").map(({ title, text }) => ({ title, text }));

const presentAs = (present: Present, ids: NewIds): Present =>
  present === "unknown" ? present : { known: present.known.flatMap((one) => ids(one) ?? []) };

const linesAs = (lines: readonly LedgerChange[], ids: NewIds): LedgerChange[] =>
  lines.flatMap((line) => {
    const whose = ids(line.whose);
    return whose ? [{ whose, line: line.line, now: line.now, secret: line.secret, by_hand: false }] : [];
  });

const asideOf = ({ out_of_character }: SavedMessage): Aside =>
  out_of_character && (out_of_character.reader === "everyone" ? "everyone" : "narrator");

function fields(given: unknown, names: readonly string[]): Record<string, unknown> {
  if (typeof given !== "object" || given === null || Array.isArray(given)) throw new TypeError("Not an object");
  if (Object.keys(given).some((name) => !names.includes(name))) throw new TypeError("Unknown field");
  return given as Record<string, unknown>;
}

const LONGEST = 50_000;

/** Somebody's piece as the others see it. */
function pieceOf({ id, name, summary, age, accent, sections }: TogetherCast): Piece {
  const about = sections.map(({ title, text }, n): Section => ({
    id: `${id.slice(0, -2)}${(n % 256).toString(16).padStart(2, "0")}`,
    title,
    text,
    reader: "everyone",
    locked: false,
    place: null,
  }));
  return { ...newPersona(name, ""), id, summary, age, accent, sections: about };
}

export const pretendRules: Rules = {
  story: ({ name, sections, narrator, stamps, playing }, ids, so_far) => ({
    name,
    sections: open(sections),
    so_far,
    narrator: narrator.style !== "none",
    stamps,
    persona: ids(playing) ?? null,
  }),
  cast: ({ name, summary, age, accent, sections }, id, player, place) => ({
    id, player, name, summary, age, accent, sections: open(sections), place,
  }),
  met: ({ cast }, branch) => {
    const seen = new Set(branch.flatMap(({ present }) => (present === "unknown" ? [] : present.known)));
    return cast.map(({ piece }) => piece).filter((one) => seen.has(one));
  },
  message(message, ids, isAnswerToOthers) {
    const { from, name, text, model, hidden } = message;
    const aside = asideOf(message);
    if (hidden) return "kept_back";
    if (aside === "narrator" && !isAnswerToOthers) return "kept_back";
    const as: Speaker =
      typeof from === "string" ? from : isPerson(from) ? { persona: ids(speakerId(from)) ?? "" } : { character: ids(speakerId(from)) ?? "" };
    return { from: as, name, text, aside, by_ai: model !== null, notes: this.notes(message, ids).open };
  },
  notes({ present, stamp, ledger }, ids) {
    const whose = new Set(ledger.changes.filter(({ secret }) => secret).map((line) => line.whose));
    return {
      open: { present: presentAs(present, ids), stamp: stamp?.stamp ?? null, ledger: linesAs(ledger.changes.filter(({ secret }) => !secret), ids) },
      secret: [...whose].map((persona) => ({
        persona,
        ledger: linesAs(ledger.changes.filter((line) => line.secret && line.whose === persona), ids),
      })),
    };
  },
  bring: (persona, id, agreed) => ({
    persona: { ...pieceOf({ ...persona, id, player: null, place: "stage" }), sections: persona.sections.filter(({ reader }) => reader !== "nobody") },
    agreed,
  }),
  takeMessage(given): PlayerMessage {
    const { text, aside } = fields(given, ["text", "aside"]);
    if (typeof text !== "string" || text.trim() === "" || text.length > LONGEST) throw new TypeError("No text");
    if (aside !== null && aside !== "everyone" && aside !== "narrator") throw new TypeError("No such reader");
    return { text, aside };
  },
  takeBrought(given, id) {
    const { persona, agreed } = fields(given, ["persona", "agreed"]);
    const { name, summary, age, accent, sections } = persona as Piece;
    const { services, explicit } = fields(agreed, ["services", "explicit"]);
    if (typeof name !== "string" || !name.trim() || !Array.isArray(services) || typeof explicit !== "boolean") throw new TypeError("Not a persona");
    return {
      persona: { ...pieceOf({ id, player: null, name, summary, age, accent, sections: [], place: "stage" }), sections },
      agreed: { services: services.map(String), explicit },
    };
  },
  viewStory({ id, story, cast, mine, newest }) {
    const pieces = cast.map((one) => (one.id === mine.id ? { ...mine.piece, id: mine.id } : pieceOf(one)));
    if (!cast.some((one) => one.id === mine.id)) pieces.push({ ...mine.piece, id: mine.id });
    const people = cast.filter(({ player }) => player !== null).map((one) => one.id);
    const roleplay = {
      ...emptyRoleplay(id),
      name: story.name,
      sections: pieceOf({ id, player: null, name: "", summary: "", age: null, accent: null, sections: story.sections, place: "stage" }).sections,
      cast: cast
        .filter((one) => one.id !== mine.id)
        .map((one) => ({ piece: one.id, place: one.place, muted: one.player !== null, group: null, voice: VOICE })),
      personas: [...new Set([mine.id, ...people])].map((one) => ({ id: one, kind: "persona" as const })),
      playing: mine.id,
      stamps: story.stamps,
      newest,
    };
    roleplay.narrator.style = story.narrator ? roleplay.narrator.style : "none";
    return { roleplay, pieces };
  },
  viewMessage: ({ id, after, written, message, secret }) =>
    openMessage(
      JSON.stringify({
        ...emptyOf(id),
        after,
        written,
        from: message.from,
        name: message.name,
        text: message.text,
        hidden: false,
        present: message.notes.present,
        stamp: message.notes.stamp && { stamp: message.notes.stamp, by_hand: false },
        out_of_character: message.aside && { reader: message.aside === "everyone" ? "everyone" : { only: "narrator" }, standing: false },
        ledger: { read: 0, changes: [...message.notes.ledger, ...secret] },
      }),
    ),
};

const VOICE = { model: null, length: null, settings: {} } as SavedRoleplay["voice"];

const emptyOf = (id: string): SavedMessage =>
  emptyMessage({
    id, after: null, written: 0, from: "narrator", name: "", text: "", revision: 0, hidden: false, present: "unknown", stamp: null,
    out_of_character: null, events: [], ledger: { read: null, changes: [] }, mark: null, model: null, ended: "complete", opening: null,
    begins_stretch: false, picture: null,
  });

let template: ((id: string) => SavedRoleplay) | undefined;
/** Tests give a story of the app's own making, so that no field is forgotten here. */
export const useTemplate = (story: SavedRoleplay): void => {
  const bare = JSON.stringify({ ...story, cast: [], openings: [], groups: [], books: [], adjusted: [], readers: [], nudges: [], note: null, picture: null, scene: null, summary: "", instructions: "", closing: "", background_model: null });
  template = (id) => openRoleplay(JSON.stringify({ ...JSON.parse(bare), id }));
};
const emptyRoleplay = (id: string): SavedRoleplay => {
  if (!template) throw new Error("No template");
  return template(id);
};
