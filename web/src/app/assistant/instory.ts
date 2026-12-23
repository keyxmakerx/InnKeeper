import { sceneFor, storyMessages } from "../../engine";
import { forLedger, RoleplayLedger } from "../../engine/ledger";
import { messagesHere } from "../../engine/own";
import type { LedgerReader } from "../../engine/types/LedgerReader";
import type { PageLine } from "../../engine/types/PageLine";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { ownOf, isCovered } from "../chat/groups";
import { calledIn, storyOf } from "../chat/scene";
import type { Here, Sources } from "../chat/sources";
import { uncovered } from "../chat/uncovered.svelte";
import type { Data } from "../data";
import { memoriesOf } from "../memory/stored";
import { MemoryPage, type Shown } from "../memory/view";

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
    this.covered = uncovered.always ? () => false : isCovered(story);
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

  /** Whether something of it is covered. The person sees on their screen that it is. */
  get hasCovered(): boolean {
    return this.branch.some(this.covered);
  }

  /** What the person plays knows, once something happened without them. */
  private get eyes(): string | undefined {
    return this.hasCovered ? this.story.playing : undefined;
  }

  /** What is remembered, one line each: first what happened, then what is known. */
  async remembered(data: Pick<Data, "list">): Promise<string[]> {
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
    const lineOf = ({ title, text, when, knows: all, doubtful }: Shown) => {
      const knows = all.filter((id) => seen.includes(id));
      const few = knows.length < seen.length ? `known to ${knows.map(nameOf).join(", ") || "none of the characters"}` : "";
      const more = [when, few, doubtful && "may be out of date"].filter(Boolean).join("; ");
      return `- ${title ? `${title}: ` : ""}${text}${more ? ` (${more})` : ""}`;
    };
    return [...page.story(this.eyes), ...page.facts(this.eyes)].filter(told).map(lineOf);
  }

  /** The Ledger, one line for each person. Undefined if the story keeps none. */
  ledger(): string[] | undefined {
    const { roleplay, same, pieces } = this.here;
    if (roleplay.ledger.runs === "off") return undefined;
    const reader: LedgerReader = this.eyes === undefined ? "narrator" : { character: this.eyes };
    const core = new RoleplayLedger(roleplay.ledger);
    try {
      core.setChat(0, messagesHere([...this.branch], [...same]).map(forLedger));
      const people = new Set([roleplay.playing, ...roleplay.cast.map(({ piece }) => piece)]);
      return [...people].flatMap((id) => {
        // Hidden from whoever plays, so nothing is said of them.
        if (pieces.get(id)?.spoiler !== false) return [];
        const { lines, place } = core.page(id, reader);
        const told = [...(place?.place ? [`at ${place.place}`] : []), ...lines.map(tell)];
        return told.length ? [`- ${calledIn(pieces, id)}: ${told.join("; ")}`] : [];
      });
    } finally {
      core.close();
    }
  }
}

function tell({ line, now, secret, last_seen }: PageLine): string {
  const name = typeof line === "string" ? line : "piece" in line ? `wears ${line.piece}` : line.other;
  const marks = [secret && "secret", last_seen && "when last seen"].filter(Boolean).join(", ");
  return `${name}: ${now}${marks ? ` (${marks})` : ""}`;
}
