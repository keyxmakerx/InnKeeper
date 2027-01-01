import type { Piece } from "../../../protocol/Piece";
import { fieldName, type Names, valueText } from "../../shell/clash/words";
import { same } from "./merge";

/** One part of a piece that says something else in the story than in the original. */
export interface Differs {
  id: string;
  name: string;
  before: string;
  now: string;
  /** Not written by anybody, such as "Another picture", so no word of it is marked. */
  plain?: boolean;
}

/** What no version holds, or what nobody sees. */
const UNSEEN = new Set<string>([
  "id", "sections", "voice", "limits", "wishes", "drafted_from_private", "drafted_from_outside", "for_story", "shipped", "made", "kept",
]);

/** Only what is different, field by field and section by section. */
export function differs(before: Piece, now: Piece, names: Names): Differs[] {
  const found: Differs[] = [];
  const look = (id: string, name: string, was: unknown, is: unknown, field?: string) => {
    if (same(was ?? null, is ?? null)) return;
    if (field === "picture") {
      const said = [was ? "A picture" : "No picture", is ? (was ? "Another picture" : "A picture") : "No picture"];
      found.push({ id, name, before: said[0]!, now: said[1]!, plain: true });
      return;
    }
    const [one, two] = [valueText(was, names, field), valueText(is, names, field)];
    found.push({ id, name, before: one, now: one === two ? `Another one: ${two}` : two });
  };
  const fields = (at: string, was: object, is: object, title = "") => {
    const [one, two] = [was, is] as [Record<string, unknown>, Record<string, unknown>];
    for (const field of new Set([...Object.keys(one), ...Object.keys(two)])) {
      if (UNSEEN.has(field)) continue;
      look(`${at}${field}`, `${title}${fieldName(field)}`, one[field], two[field], field);
    }
  };
  fields("", before, now);
  fields("voice/", before.voice ?? {}, now.voice ?? {});
  const [old, fresh] = [before, now].map(({ sections }) => new Map(sections.map((one) => [one.id, one])));
  for (const id of new Set([...fresh!.keys(), ...old!.keys()])) {
    const [was, is] = [old!.get(id), fresh!.get(id)];
    const title = (is ?? was)!.title.trim() || "Untitled section";
    look(`${id}/text`, title, was?.text, is?.text);
    if (was && is) fields(`${id}/`, { ...was, text: "" }, { ...is, text: "" }, `${title}: `);
  }
  const order = (piece: Piece, other: Map<string, unknown>) =>
    piece.sections.filter(({ id }) => other.has(id)).map(({ id }) => id);
  if (!same(order(before, fresh!), order(now, old!))) {
    const titles = ({ sections }: Piece) => sections.map(({ title }) => title || "Untitled section").join(", ");
    found.push({ id: "order", name: "Order of the sections", before: titles(before), now: titles(now) });
  }
  return found;
}
