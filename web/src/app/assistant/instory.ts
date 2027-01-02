import { sceneFor, storyMessages } from "../../engine";
import { forLedger, RoleplayLedger } from "../../engine/ledger";
import { messagesHere } from "../../engine/own";
import type { LedgerReader } from "../../engine/types/LedgerReader";
import type { LedgerPage } from "../../engine/types/LedgerPage";
import type { PageLine } from "../../engine/types/PageLine";
import type { LedgerLine } from "../../protocol/LedgerLine";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { ownOf, isCovered } from "../chat/groups";
import { calledIn, storyOf } from "../chat/scene";
import { isOn } from "../chat/talk-starts";
import { isThere } from "../chat/ledger.svelte";
import type { Here, Sources } from "../chat/sources";
import { uncovered } from "../chat/uncovered.svelte";
import type { Data } from "../data";
import { memoriesOf } from "../memory/stored";
import { MemoryPage, type Shown } from "../memory/view";

const coveredIn = (story: SavedRoleplay) => (uncovered.always ? () => false : isCovered(story));

/** What the person plays knows, once something happened without them. */
export const eyesOf = (story: SavedRoleplay, branch: readonly SavedMessage[]): string | undefined =>
  branch.some(coveredIn(story)) ? story.playing : undefined;

export interface At {
  /** The last message then. On another branch it is gone. */
  newest: string | undefined;
  /** Whom the person played, and who had gone off on their own. */
  apart: string;
}
export const whereIs = (story: SavedRoleplay, branch: readonly SavedMessage[]): At => ({
  newest: branch.at(-1)?.id,
  apart: [story.playing, ...story.elsewhere.map(({ id }) => id)].join(),
});

/**
 * One story as it stands on the branch that the person plays, for an AI that is
 * nobody in it. What is covered for the person is not told here either.
 */
export class InStory {
  private readonly covered: (message: SavedMessage) => boolean;

  constructor(
    private readonly story: SavedRoleplay,
    private readonly branch: readonly SavedMessage[],
    private readonly here: Here,
    private readonly own: Sources["own"],
  ) {
    this.covered = coveredIn(story);
  }

  get books(): Here["books"] {
    return this.here.books;
  }

  /** Somebody or some lore as it is in this story. Undefined if it does not open, or
   * turned out to be another. */
  piece(id: string): Piece | undefined {
    const lore = this.here.books.flatMap(({ pieces }) => pieces);
    const piece = this.here.pieces.get(id) ?? lore.find((one) => one.id === id);
    return piece?.id === id ? piece : undefined;
  }

  /** Whether it has a version of its own here, and whether an AI wrote some of that. */
  ownOf(id: string): { byAi: boolean } | undefined {
    const versions = this.own.filter((one: OwnPiece) => one.piece === id && one.state === "holds" && !("short" in one.now));
    return versions.length ? { byAi: versions.some(({ by }) => by === "ai") } : undefined;
  }

  /** The messages that a request may hold which is nobody's voice, oldest first:
   * nothing hidden, nothing covered and nothing out of character. */
  messages(): SavedMessage[] {
    const { roleplay, pieces, books } = this.here;
    const branch = [...this.branch];
    const scene = sceneFor(storyOf({ roleplay, branch, pieces, books }, 0), "outside");
    return scene ? storyMessages(scene).map((at) => branch[at]!).filter((one) => !this.covered(one)) : [];
  }

  ageOf(id: string): number | null {
    return this.piece(id)?.age ?? null;
  }

  /** An AI plays them, and a feeling that is noted does nothing yet, because the story
   * has moods switched off. */
  lacksMoods(id: string): boolean {
    const { roleplay } = this.here;
    return !isOn(roleplay, "moods") && roleplay.cast.some(({ piece }) => piece === id);
  }

  /** Whether something of it is covered. The person sees on their screen that it is. */
  get hasCovered(): boolean {
    return this.branch.some(this.covered);
  }

  /** Those whom the person knows of, by what they are called here and by their names. */
  people(): { id: string; name: string; names: string[] }[] {
    const { roleplay, pieces } = this.here;
    return [...new Set([roleplay.playing, ...roleplay.cast.map(({ piece }) => piece)])].flatMap((id) => {
      const piece = pieces.get(id);
      if (piece?.spoiler !== false) return [];
      const name = calledIn(pieces, id) ?? piece.name;
      return [{ id, name, names: [name, piece.name, roleplay.playing === id ? "you" : ""].filter(Boolean) }];
    });
  }

  /** What the person plays knows, once something happened without them. */
  get eyes(): string | undefined {
    return eyesOf(this.story, this.branch);
  }

  /** The messages as they were told, covered ones too. */
  get told(): SavedMessage[] {
    return messagesHere([...this.branch], [...this.here.same]);
  }

  /** Where the story is, for what is drafted now and kept later. */
  get at(): At {
    return whereIs(this.story, this.branch);
  }

  /** What is remembered, one line each: first what happened, then what is known. */
  async remembered(data: Pick<Data, "list">): Promise<{ line: string; of: Shown }[]> {
    const { roleplay, same } = this.here;
    const held = await memoriesOf(data, this.story);
    const cast = roleplay.cast.map(({ piece }) => piece);
    const personas = [...ownOf(roleplay)];
    const page = new MemoryPage({ memories: held(this.branch, same), branch: this.branch, cast, personas });
    /** Not a word about somebody who is hidden from whoever plays. */
    const seen = cast.filter((id) => this.here.pieces.get(id)?.spoiler === false);
    const told = ({ withheld, unreadable, wording: { known_by } }: Shown) => {
      if (withheld || unreadable) return false;
      // `knows` is only about the cast, and would not say so of somebody who left it.
      if (known_by === "everyone" || !known_by.only.length) return true;
      return known_by.only.some((id) => seen.includes(id) || personas.includes(id));
    };
    const nameOf = (id: string) => calledIn(this.here.pieces, id) ?? "";
    const lineOf = (of: Shown) => {
      const { title, text, when, knows: all, doubtful } = of;
      const knows = all.filter((id) => seen.includes(id));
      const few = knows.length < seen.length ? `known to ${knows.map(nameOf).join(", ") || "none of the characters"}` : "";
      const more = [when, few, doubtful && "may be out of date"].filter(Boolean).join("; ");
      return { line: `${title ? `${title}: ` : ""}${text}${more ? ` (${more})` : ""}`, of };
    };
    return [...page.story(this.eyes), ...page.facts(this.eyes)].filter(told).map(lineOf);
  }

  /** The Ledger, one line for each person. Undefined if the story keeps none. */
  ledger(): string[] | undefined {
    return this.pages()?.map(({ name, page: { lines, place } }) => {
      const told = [...(place?.place ? [`at ${place.place}`] : []), ...lines.map(tell)];
      return told.length ? `- ${name}: ${told.join("; ")}` : "";
    }).filter(Boolean);
  }

  /** Those at the newest message of whom nothing was ever noted that they wear, while
   * somebody else wears something. Only what the person sees counts, so that what is hidden
   * changes nothing here. What was taken off, removed or locked is known. */
  unclothed(): string[] {
    const { ledger, clothes_left = [] } = this.here.roleplay;
    const pages = this.pages();
    if (!pages?.some(({ page }) => page.lines.some(({ line }) => isClothes(line)))) return [];
    const { eyes } = this;
    const open = new Set(this.branch.filter((one) => !this.covered(one)).map(({ id }) => id));
    const told = this.told.filter(({ id }) => open.has(id));
    const seen = [...ledger.starts, ...told.flatMap((one) => one.ledger.changes)].filter(({ secret, whose }) => !secret || eyes === undefined || eyes === whose);
    const known = new Set([...ledger.kept, ...seen].flatMap(({ line, whose }) => (isClothes(line) ? [whose] : [])));
    return pages.flatMap(({ id, page }) =>
      known.has(id) || clothes_left.includes(id) || page.lines.some(({ line }) => isClothes(line)) || !isThere(told, id) ? [] : [id],
    );
  }

  /** What those at the newest message wear now, without what is off, out of date or a secret.
   * Nobody of whom the person does not want to be asked. */
  dressed(): { id: string; name: string; place: string; clothes: { name: string; state: string }[] }[] {
    const { clothes_left = [] } = this.here.roleplay;
    return (this.pages() ?? []).flatMap(({ id, name, page }) => {
      if (clothes_left.includes(id) || !isThere(this.told, id)) return [];
      const clothes = page.lines.flatMap(({ line, now, secret, last_seen }) =>
        typeof line === "object" && "piece" in line && !secret && !last_seen && now !== "off" ? [{ name: line.piece, state: now }] : [],
      );
      return clothes.length ? [{ id, name, place: page.place?.place ?? "", clothes }] : [];
    });
  }

  /** The Ledger's page of each person. */
  pages(): { id: string; name: string; page: LedgerPage }[] | undefined {
    const { roleplay } = this.here;
    if (roleplay.ledger.runs === "off") return undefined;
    const reader: LedgerReader = this.eyes === undefined ? "narrator" : { character: this.eyes };
    const core = new RoleplayLedger(roleplay.ledger);
    try {
      core.setChat(0, this.told.map(forLedger));
      return this.people().map(({ id, name }) => ({ id, name, page: core.page(id, reader) }));
    } finally {
      core.close();
    }
  }
}

export const isClothes = (line: LedgerLine): boolean => line === "clothing" || (typeof line === "object" && "piece" in line);

/** As an AI reads it, and as it says which line it means. */
export const lineName = (line: LedgerLine): string =>
  typeof line === "string" ? line : "piece" in line ? `wears ${line.piece}` : line.other;

function tell({ line, now, secret, last_seen, locked }: PageLine): string {
  const name = lineName(line);
  const marks = [secret && "secret", last_seen && "when last seen", locked && "locked"].filter(Boolean).join(", ");
  return `${name}: ${now}${marks ? ` (${marks})` : ""}`;
}
