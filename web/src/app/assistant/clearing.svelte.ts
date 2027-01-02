import { SvelteSet } from "svelte/reactivity";
import type { Book } from "../../protocol/Book";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import { type Going, planFor } from "../characters/clearing";
import { calledHome, type Home, homesOf, withWhom } from "../characters/homes";
import { wholeText } from "../characters/whole";
import type { Data } from "../data";
import type { Thing } from "./things";

/** One thing on the card. All of it comes from the records, and nothing from the AI. */
export interface Row extends Going {
  /** What it is, in a word. */
  kind: string;
  line: string;
  /** How much is written in it. Two with one name are told apart by that. */
  size: string;
  /** Who is in it, if it is a scene. */
  whom?: string;
  /** Names of the stories and scenes that use it. */
  uses: readonly string[];
  /** What becomes of the limits and wishes of a persona. */
  loses?: string;
  /** All that a person would look at again if it changed. */
  print: string;
}

/** Something for the card. `apart`: a template that was only swept up with a group. */
export interface Named {
  id: string;
  kind: string;
  apart?: boolean;
  /** It is not clear that the person means this one, so it starts without a tick. */
  unsure?: boolean;
}
/** The most things on one card. */
export const MOST = 200;

const count = (many: number, one: string, more = `${one}s`) => `${many.toLocaleString("en")} ${many === 1 ? one : more}`;
const inWords = (texts: readonly string[]) => count(texts.join(" ").split(/\s+/).filter(Boolean).length, "word");
const textIn = ({ sections }: Pick<Piece, "sections">) => sections.map(wholeText);

const WHAT = { character: "character", persona: "character", lorebook: "lorebook", lore: "lore", scene: "scene", chat: "story" } as const;

/** One text of whole sentences: what it is, how much is in it, and its first words. */
function moreOf(kind: string, size: string, line: string, loses = ""): string {
  const what = `${kind.charAt(0).toUpperCase()}${kind.slice(1)}, ${size}.`;
  const first = line.trim() && (/[.!?…]$/u.test(line.trim()) ? line.trim() : `${line.trim()}.`);
  return [what, first, loses].filter(Boolean).join(" ");
}

/** Why it starts without a tick. */
const marksOf = ({ apart, unsure }: { apart?: boolean | undefined; unsure?: boolean | undefined }) => ({ ...(apart ? { apart } : {}), ...(unsure ? { unsure } : {}) });

/** How it stands now. Undefined if it is gone or does not open. */
async function rowOf(data: Data, id: string, kind: string, homes: readonly Home[]): Promise<Row | undefined> {
  const item = await data.get<Thing["content"]>(id);
  if (item?.state !== "open" || !(item.collection in WHAT)) return undefined;
  const collection = item.collection as keyof typeof WHAT;
  const what = WHAT[collection];
  const { content } = item;
  const used = collection === "lore" ? item.parent : id;
  // One that does not open may use it too, and then nothing is deleted.
  const users = what === "story" || what === "scene" ? [] : homes.filter((one) => one.closed || (used && one.uses.has(used)));
  const uses = users.map((one) => calledHome(one, homes));
  let size = "";
  let whom = "";
  let more: unknown;
  if (collection === "lorebook") {
    const entries = await data.list<Piece>("lore", id);
    size = count(entries.length, "entry", "entries");
    more = entries.map((one) => (one.state === "open" ? one.content : one.id));
  } else if (collection === "chat") {
    const length = await data.count("message", id);
    size = count(length, "message");
    more = length;
  } else if (collection === "scene") {
    const scene = content as Scene;
    const home = homes.find((one) => one.id === id);
    whom = home ? withWhom(home) : "";
    size = `${whom ? `${whom}, ` : ""}${inWords([scene.summary, ...textIn(scene)])}`;
  } else {
    const piece = content as Piece;
    size = inWords([piece.summary, ...textIn(piece), piece.voice?.examples ?? "", ...(piece.voice?.openings ?? []).map(({ text }) => text)]);
  }
  const { limits, wishes } = { limits: [], wishes: [], ...content } as Pick<Piece, "limits" | "wishes">;
  // The same as the window on its own page says (`collection/Look.svelte`).
  const stories = users.filter(({ what }) => what === "story").length;
  const stay = limits.length && stories ? `Its limits stay in ${stories === 1 ? "that story" : "those stories"}` : "";
  const loses = wishes.length ? (stay ? `${stay}, and its secret wishes go with it.` : "Its secret wishes go with it.") : stay && `${stay}.`;
  const { name, summary } = content as Piece | Book | Scene | SavedRoleplay;
  return {
    id, name, what, kind, line: summary, size, uses,
    ...(whom ? { whom } : {}),
    ...(collection === "persona" && loses ? { loses } : {}),
    print: JSON.stringify([item.parent, content, more, uses, whom]),
  };
}

/**
 * A card with what the person may want to delete. The AI only said which things: the card
 * is written from the records, and nothing goes before the person looked through all of it
 * in the window that everything is deleted in, where they can leave single things out.
 */
export class Clearing {
  rows = $state.raw<readonly Row[]>([]);
  /** They are not what they were when the card was made. */
  readonly changed = new SvelteSet<string>();
  /** What only the stories and scenes among them have. The window lists it with them. */
  along = $state.raw<readonly string[]>([]);
  /** The app looked it up. Then the card also says when there was nothing. */
  isGroup = false;
  /** Those that the person wants to keep. They may belong to something on the card. */
  stays: readonly string[] = [];
  /** How many more there were than a card holds. */
  left = 0;
  /** The person decided, or wrote something else. */
  isOver = $state(false);
  /** Names of those that are gone. */
  gone = $state.raw<readonly string[]>([]);
  /** How many went that belonged to them. */
  goneAlong = $state(0);
  /** They do not lie in the trash can. */
  isForGood = $state(false);
  busy = $state(false);
  hasFailed = $state(false);

  private constructor(
    private readonly data: Data,
    /** Text by somebody else may have led here, which the card then says. */
    readonly careful: boolean,
  ) {}

  static async of(data: Data, things: readonly Named[], careful: boolean, isGroup = false, stays: readonly string[] = []): Promise<Clearing | undefined> {
    const card = new Clearing(data, careful);
    card.stays = stays;
    const homes = await homesOf(data);
    const rows = await Promise.all(things.slice(0, MOST).map(({ id, kind }) => rowOf(data, id, kind, homes)));
    card.rows = rows.flatMap((one, at) => (one ? [{ ...one, ...marksOf(things[at]!) }] : []));
    card.left = Math.max(0, things.length - MOST);
    if (card.rows.some(({ what }) => what === "scene" || what === "story")) {
      const { along } = await planFor(data, card.rows.filter(({ apart, unsure }) => !apart && !unsure));
      // A lorebook stays with somebody who stays.
      const goes = along.filter(({ id, of }) => ![id, ...of].some((one) => stays.includes(one)));
      card.along = goes.map(({ name }) => name || "No name");
    }
    card.isGroup = isGroup;
    return card.rows.length || isGroup ? card : undefined;
  }

  /**
   * Reads all of it again. If something changed since, or is gone, the card shows that, and
   * the person looks and presses once more.
   */
  private async isAsShown(): Promise<boolean> {
    const homes = await homesOf(this.data);
    const now = await Promise.all(this.rows.map((row) => rowOf(this.data, row.id, row.kind, homes)));
    let isSame = true;
    this.changed.clear();
    this.rows = this.rows.flatMap((row, at) => {
      const fresh = now[at];
      if (fresh?.print === row.print) return [row];
      isSame = false;
      if (!fresh) return [];
      this.changed.add(row.id);
      return [{ ...fresh, ...marksOf(row) }];
    });
    return isSame && this.rows.length > 0;
  }

  /** What the window opens with. Undefined if the person has to look at the card again. */
  async toLookThrough(): Promise<readonly Going[] | undefined> {
    if (this.busy || this.isOver) return undefined;
    this.busy = true;
    this.hasFailed = false;
    try {
      return (await this.isAsShown()) ? this.rows.map(({ id, name, what, kind, size, line, loses, apart, unsure }) => ({ id, name, what, ...marksOf({ apart, unsure }), more: moreOf(kind, size, line, loses) })) : undefined;
    } catch {
      this.hasFailed = true;
      return undefined;
    } finally {
      this.busy = false;
    }
  }

  went(id: string, forGood = false): void {
    this.isForGood = forGood;
    const row = this.rows.find((one) => one.id === id);
    if (row) this.gone = [...this.gone, row.name || "No name"];
    else this.goneAlong++;
    this.rows = this.rows.filter((one) => one.id !== id);
  }

  close(): void {
    this.isOver = true;
  }
}
