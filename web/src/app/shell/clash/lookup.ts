import type { Conflict, Data } from "../../data";
import { together } from "./conflicts.svelte";
import { isFields } from "./compare";
import { titleOf } from "./words";

export type Lorebooks = readonly { value: string; label: string }[];

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;
/** So that a list with very many entries does not hold up the page. */
const MOST = 500;

function idsIn(value: unknown, found: Set<string>): void {
  if (found.size >= MOST) return;
  if (typeof value === "string") {
    if (UUID.test(value)) found.add(value);
  } else if (Array.isArray(value)) {
    for (const one of value) idsIn(one, found);
  } else if (isFields(value)) {
    for (const one of Object.values(value)) idsIn(one, found);
  }
}

/** The names of all records that the clashes mention. */
export async function namesFor(
  data: Data,
  conflicts: readonly Conflict[],
): Promise<Map<string, string>> {
  const ids = new Set<string>();
  for (const conflict of conflicts) {
    for (const { path, here, there } of together(conflict)?.clashes ?? []) {
      for (const step of path) if (typeof step !== "string") idsIn(step.entry, ids);
      idsIn([here, there], ids);
    }
  }
  const names = new Map<string, string>();
  for (const id of ids) {
    const item = await data.get(id);
    if (item?.state !== "open") continue;
    const { text } = item.content as { text?: unknown };
    const title = titleOf(item.collection, item.content);
    const says = item.collection === "message" && typeof text === "string" ? text.trim() : "";
    names.set(id, says ? `${title}: ${says.length > 200 ? `${says.slice(0, 200)}…` : says}` : title);
  }
  return names;
}

export async function lorebooks(data: Data): Promise<Lorebooks> {
  const items = await data.list("lorebook");
  return items.flatMap((item) =>
    item.state === "open" ? [{ value: item.id, label: titleOf("lorebook", item.content) }] : [],
  );
}
