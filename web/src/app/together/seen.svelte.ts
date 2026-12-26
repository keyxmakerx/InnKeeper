import { forLedger, RoleplayLedger } from "../../engine/ledger";
import type { PageLine } from "../../engine/types/PageLine";
import { wears } from "../../ui/ledger";
import type { Story } from "../chat/story.svelte";

/** A page of the Ledger, for somebody who plays along. */
export interface SeenPage {
  id: string;
  /** Where they are, or were when last seen. */
  place: string;
  lines: readonly PageLine[];
}

/** The Ledger as whom this person plays knows it. What is covered stays out of it. */
export class SeenLedger {
  private core: RoleplayLedger | undefined;

  constructor(private readonly story: Story) {}

  close(): void {
    this.core?.close();
    this.core = undefined;
  }

  readonly pages = $derived.by((): SeenPage[] => {
    const { saved, branch } = this.story;
    this.close();
    if (!saved || saved.ledger.runs === "off") return [];
    const core = new RoleplayLedger(saved.ledger);
    this.core = core;
    core.setChat(0, branch.map(forLedger));
    const here = [saved.playing, ...this.story.stage];
    const others = saved.cast.map(({ piece }) => piece).filter((one) => !here.includes(one));
    return [...here, ...others].flatMap((id) => {
      const page = core.page(id, { character: saved.playing });
      const isHere = here.includes(id);
      if (page.last_seen === null || (!isHere && page.lines.length === 0)) return [];
      const ago = branch.length - 1 - page.last_seen;
      const seen = isHere ? "" : `, ${ago} ${ago === 1 ? "message" : "messages"} ago`;
      return [{ id, place: `${page.place?.place || "Somewhere"}${seen}`, lines: page.lines }];
    });
  });

  /** What somebody does and wears, at a glance. What is secret stays in the Ledger, and
   * so does what they were doing before the two were apart. */
  glance(id: string): { doing?: string; wears?: string } {
    const lines = this.pages.find((one) => one.id === id)?.lines.filter(({ secret }) => !secret) ?? [];
    const doing = lines.find(({ line, last_seen }) => line === "doing" && !last_seen)?.now;
    const worn = lines.flatMap(({ line, now }) =>
      typeof line === "object" && "piece" in line ? [{ id: line.piece, name: line.piece, state: now }] : [],
    );
    return { ...(doing && { doing }), ...(worn.length > 0 && { wears: wears(worn) }) };
  }
}
