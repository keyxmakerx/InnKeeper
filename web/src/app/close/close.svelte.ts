import { openClose, saveClose as checked } from "../../engine/saved";
import type { CloseChoices } from "../../protocol/CloseChoices";
import type { CloseLimits } from "../../protocol/CloseLimits";
import type { CloseMenu } from "../../protocol/CloseMenu";
import type { CloseMenus } from "../../protocol/CloseMenus";
import type { ClosePerson } from "../../protocol/ClosePerson";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { StoryClose } from "../../protocol/StoryClose";
import type { Data } from "../data";

/** What the user set in the menus NSFW and Edge, in one encrypted record. It is not the one
 * of the levels: a page from before would take it out there without knowing. */
interface Saved {
  about: "close";
  form: 1;
  menus: CloseMenus;
}

type Records = Pick<Data, "get" | "list" | "save" | "remove" | "idFor">;
type Change = (menus: CloseMenus) => CloseMenus;
/** Why nothing of the menus counts right now. A newer InnKeeper wrote them, or they don't open. */
export type CloseProblem = "newer" | "unread";

/** `CLOSE_LIMITS` in inn-protocol. */
export const CLOSE_LIMITS: CloseLimits = {
  fields: 12, sent: 4, field_name: 40, field: 200, themes: 20, theme: 90, person: 300, word: 40,
};

/** Nothing chosen: as what stands above it, and at the top as the app does by itself. */
export const NO_CHOICES: Readonly<CloseChoices> = {
  first_move: null, pace: null, detail: null, afterwards: null, leads: null, checks_in: null,
};
const emptyMenu = (): CloseMenu => ({ choices: { ...NO_CHOICES }, fields: [], themes: [] });
export const emptyMenus = (): CloseMenus => ({ word: "", nsfw: emptyMenu(), edge: emptyMenu() });

const isOurs = (content: unknown): content is Partial<Saved> =>
  (content as Partial<Saved> | null)?.about === "close";
/** Every device makes the same record. See `idOf` of the levels. */
const idOf = (data: Records) => data.idFor("close");

async function others(data: Records) {
  const own = await idOf(data);
  return (await data.list("settings")).flatMap((one) =>
    one.id !== own && one.state === "open" && isOurs(one.content) ? [one] : [],
  );
}

async function found(data: Records): Promise<CloseMenus | CloseProblem> {
  const own = await data.get(await idOf(data));
  if (own) return own.state === "open" ? opened(own.content) : "unread";
  const brought = await others(data);
  if (!brought.length) return emptyMenus();
  // Of several, nobody can tell which one the user wrote last. The user relies on their own
  // word, so they are told that it is not known.
  return brought.length === 1 ? opened(brought[0]!.content) : "unread";
}

function opened(content: unknown): CloseMenus | CloseProblem {
  if (!isOurs(content)) return "unread";
  if (content.form !== 1) return "newer";
  try {
    return openClose(JSON.stringify(content.menus ?? null));
  } catch {
    return "unread";
  }
}

/** Both menus, all empty if nothing was ever set. Null if they don't open, and then the
 * user's own word doesn't work either, which a page has to say. */
export async function readClose(data: Records): Promise<CloseMenus | null> {
  const menus = await found(data);
  return typeof menus === "string" ? null : menus;
}

/** Changes what is stored now. Fails, and writes nothing, where it does not open. */
export async function saveClose(data: Records, change: Change): Promise<void> {
  const now = await found(data);
  if (typeof now === "string") throw new Error("the menus do not open");
  await write(data, change(now));
}

/** Begins anew where the menus don't open. Never over those of a newer InnKeeper. */
export async function beginAnew(data: Records): Promise<void> {
  if ((await found(data)) === "unread") await write(data, emptyMenus());
}

async function write(data: Records, menus: CloseMenus): Promise<void> {
  const content: Saved = { about: "close", form: 1, menus: JSON.parse(checked(menus)) as CloseMenus };
  await data.save({ id: await idOf(data), collection: "settings", content });
  // Or what was taken out would count again after the next change of the lock.
  for (const { id } of await others(data)) await data.remove(id);
}

/** After the last letter, before it is saved. */
const REST_MS = 600;

/** The menus, in step with other devices until `close`. */
export class OwnClose {
  /** All empty until they are read, and where they don't open. */
  menus: Readonly<CloseMenus> = $state.raw(emptyMenus());
  ready = $state(false);
  /** Nothing of the menus counts, and the user's own word is not known. */
  problem: CloseProblem | undefined = $state();
  /** Some settings are locked since the user started fresh. They don't say what they are. */
  hasLocked = $state(false);
  unsaved = $state(false);
  /** What was changed here and is not saved yet, in its order. */
  private waiting: readonly Change[] = $state.raw([]);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private queue: Promise<void> = Promise.resolve();
  /** The newest look at what is stored. An older one that ends later does not count. */
  private looks = 0;
  private looking: Promise<void>;
  readonly close: () => void;

  constructor(private readonly data: Records & Pick<Data, "subscribe" | "problem">) {
    const stop = data.subscribe((changes) => {
      if (data.problem === "closed") return this.forget(stop);
      if (changes.some(({ collection }) => collection === "settings")) this.looking = this.look();
    });
    this.close = () => {
      void this.flush();
      this.forget(stop);
    };
    this.looking = this.look();
  }

  /** What is stored has been read, or can't be. */
  get loaded(): Promise<void> {
    return this.looking;
  }

  /** Something would be lost if the browser closed now. */
  get isWaiting(): boolean {
    return this.waiting.length > 0;
  }

  /** A change goes by the ids of what it changes, and made twice it does the same as once:
   * it is made again on what is stored, which another device may have changed meanwhile,
   * or which has it already. What is new goes in through `added`. */
  change(change: Change): void {
    if (!this.ready || this.problem) return;
    this.waiting = [...this.waiting, change];
    this.menus = change(this.menus);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), REST_MS);
  }

  /** Saves what was changed now. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.queue = this.queue.then(async () => {
      const those = this.waiting;
      if (!those.length) return;
      try {
        await saveClose(this.data, (menus) => those.reduce((now, change) => change(now), menus));
        // They can have gone on meanwhile.
        this.waiting = this.waiting.slice(those.length);
        this.unsaved = false;
      } catch {
        this.unsaved = true;
      }
    });
    return this.queue;
  }

  private forget(stop: () => void): void {
    stop();
    clearTimeout(this.timer);
    this.looks += 1;
    this.looking = Promise.resolve();
    this.menus = emptyMenus();
    this.ready = false;
  }

  private async look(): Promise<void> {
    const mine = ++this.looks;
    const now = await found(this.data).catch((): CloseProblem => "unread");
    const all = await this.data.list("settings").catch(() => []);
    if (mine !== this.looks) return this.looking;
    this.hasLocked = all.some(({ state }) => state === "locked");
    this.problem = typeof now === "string" ? now : undefined;
    const stored = typeof now === "string" ? emptyMenus() : now;
    this.menus = this.waiting.reduce((menus, change) => change(menus), stored);
    this.ready = true;
  }
}

/** A list with something new at its end, unless it is there already or there is no room. */
export const added = <T extends { id: string }>(all: readonly T[], one: T, most: number): T[] =>
  all.length < most && !all.some(({ id }) => id === one.id) ? [...all, one] : [...all];

/** What differs in one story, with everything in it also where nothing was set. */
export const closeOf = ({ close }: Pick<SavedRoleplay, "close">): StoryClose => ({
  choices: { ...NO_CHOICES, ...close?.choices },
  people: close?.people ?? [],
  themes: close?.themes ?? [],
});

/** The part of a story that holds it, for `edit`. Undefined where nothing is left, because
 * an older InnKeeper can't open a story that names it. */
export function closePart({ choices, people, themes }: StoryClose): Pick<SavedRoleplay, "close"> {
  const told = people.filter(({ may_begin, text }) => may_begin !== null || text.trim());
  const isEmpty = Object.values(choices).every((one) => one === null) && !told.length && !themes.length;
  return { close: isEmpty ? undefined : { choices, people: told, themes } };
}

export function withClose(roleplay: SavedRoleplay, close: StoryClose): SavedRoleplay {
  const { close: _, ...rest } = roleplay;
  const part = closePart(close);
  return part.close ? { ...rest, ...part } : rest;
}

/** What one of the people is like when close, and whether they may begin. */
export function withPersonClose(close: StoryClose, piece: string, part: Partial<Omit<ClosePerson, "piece">>): StoryClose {
  const now = close.people.find((one) => one.piece === piece) ?? { piece, may_begin: null, text: "" };
  return { ...close, people: [...close.people.filter((one) => one !== now), { ...now, ...part }] };
}

/** For somebody who is taken out. Or they would still be allowed to begin when they come back. */
export function closeWithout(roleplay: Pick<SavedRoleplay, "close">, piece: string): Partial<SavedRoleplay> {
  if (!roleplay.close?.people.some((one) => one.piece === piece)) return {};
  const close = closeOf(roleplay);
  return closePart({ ...close, people: close.people.filter((one) => one.piece !== piece) });
}

/** The user's answer to a theme of "Ask me first". Those of themes that are in neither menu
 * any more go first, or a long story could one day not be saved. */
export function withAnswer(close: StoryClose, menus: CloseMenus | null, id: string, yes: boolean): StoryClose {
  const there = menus && new Set([...menus.nsfw.themes, ...menus.edge.themes].map((one) => one.id));
  const kept = close.themes.filter((one) => one.id !== id && (!there || there.has(one.id)));
  return { ...close, themes: [...kept, { id, yes }].slice(-2 * CLOSE_LIMITS.themes) };
}
