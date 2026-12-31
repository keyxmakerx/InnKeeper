import type { Piece } from "../../../protocol/Piece";
import type { Data, Item } from "../../data";
import { StoriesClosed } from "../removing";
import { whatStoriesUse } from "../using";
import { homesIn, isOriginal, lyingItems } from "./lying";
import { DAYS, deleteForGood, keepForStories, leaveCasts } from "./throwing";

const DAY = 86_400_000;
const isHome = (item: Item | undefined) => item?.collection === "chat" || item?.collection === "scene";

/** Deletes for good what has lain in the trash can long enough, by the server's clock. Only
 * call it after a sync that worked: another device may have brought something back. */
export async function clearOld(data: Data): Promise<void> {
  const now = data.serverNow();
  if (now === null) return;
  const all = await data.lying();
  const idsOf = (some: typeof all) => some.flatMap(({ trash }) => trash.things.flatMap(({ id, sum }) => (sum === 0 ? [] : [id])));
  // Deleted before any server had said what time it is.
  const begins = idsOf(all.filter(({ trash }) => trash.at === null));
  const old = idsOf(all.filter(({ trash }) => trash.at !== null && now - trash.at >= DAYS * DAY));
  if (old.length === 0) return begins.length ? data.layAnew(begins) : undefined;
  // Another device went on with it after it was deleted. Nobody has decided about that.
  const changed = await data.changedLying();
  const again = old.filter((id) => changed.has(id));
  if (begins.length + again.length) await data.layAnew([...begins, ...again]);
  // What was thrown away twice counts from the later day.
  const later = new Set(idsOf(all.filter(({ trash }) => trash.at === null || now - trash.at < DAYS * DAY)));
  const goes = new Set(old.filter((id) => !changed.has(id) && !later.has(id)));
  const items = await lyingItems(all, data);
  for (const { id, uses, closed } of await homesIn(data, items)) {
    if (goes.has(id)) continue;
    for (const one of uses) goes.delete(one);
    // It may need anybody.
    if (closed) for (const one of [...goes]) if (!isHome(items.get(one))) goes.delete(one);
  }
  for (const id of goes) {
    try {
      await keepForStories(data, id);
    } catch (error) {
      // A story that may use it does not open, so a person has to decide.
      if (!(error instanceof StoriesClosed)) throw error;
      goes.delete(id);
    }
  }
  // Whoever stays needs their lorebooks.
  for (const [id, item] of items) {
    if (goes.has(id) || (item.collection !== "character" && item.collection !== "persona")) continue;
    if (item.state === "open") for (const book of (item.content as Piece).voice?.books ?? []) goes.delete(book);
    else for (const one of [...goes]) if (["lorebook", "lore"].includes(items.get(one)?.collection ?? "")) goes.delete(one);
  }
  if (goes.size) await deleteForGood(data, [...goes]);
}

/** Stories that another device began with somebody who lies in the trash can by now keep a
 * copy of them, as those did that were there before. */
async function keepForNew(data: Data): Promise<void> {
  const items = await lyingItems(await data.lying(), data);
  if (![...items.values()].some(({ collection }) => collection !== "chat" && collection !== "scene")) return;
  const stories = await whatStoriesUse(data);
  for (const id of items.keys()) {
    const needs = stories.some(({ uses, own, unsure }) => !unsure && uses.has(id) && !own.some((one) => isOriginal(one) && (one.piece === id || one.book === id)));
    if (needs) await keepForStories(data, id).catch((error: unknown) => {
      if (!(error instanceof StoriesClosed)) throw error;
    });
  }
}

/** Looks after the trash can while the app is open. */
export function keepTrash(data: Data): () => void {
  let [isStopped, isWaiting, isCleared] = [false, false, false];
  let queue: Promise<unknown> = Promise.resolve();
  /** The stories that were looked at. Playing in one changes nothing here. */
  const known = new Set<string>();
  let isNew = true;
  const run = (what: () => Promise<unknown>) => {
    // What fails now is done with the next change, or the next time.
    queue = queue.then(() => (isStopped || data.problem === "closed" ? undefined : what())).catch(() => undefined);
  };
  const look = () => {
    if (isWaiting) return;
    isWaiting = true;
    // Changes come in bursts, and one look afterwards is enough.
    setTimeout(() => {
      isWaiting = false;
      run(async () => {
        if ((await data.lying()).length === 0) return;
        await leaveCasts(data);
        if (!isNew) return;
        isNew = false;
        await keepForNew(data);
      });
    }, 300);
  };
  const forget = data.subscribe((changes) => {
    const chats = changes.flatMap(({ id, collection }) => (collection === "chat" && !known.has(id) ? [id] : []));
    for (const id of chats) known.add(id);
    if (chats.length) isNew = true;
    if (chats.length || changes.some(({ collection }) => collection === "scene" || collection === "settings")) look();
    // An empty list comes after each sync. This one worked if there is no problem.
    if (!changes.length && !isCleared && data.problem === null && data.serverNow() !== null) {
      isCleared = true;
      run(() => clearOld(data));
    }
  });
  look();
  return () => {
    isStopped = true;
    forget();
  };
}
