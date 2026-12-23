import { firstMap } from "../../engine/map";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { NewRecord } from "../characters/records";
import { storyRecords } from "../characters/story/testing";

/**
 * A story in which the innkeeper says that she is heading for the pass, and then
 * is not there any more for so many messages.
 */
export async function partedRecords(secret: boolean, after: number) {
  const before = await storyRecords();
  const { id, content } = before.pop()!;
  const story = content as SavedRoleplay;
  const other = story.cast[0]!.piece;
  const map = firstMap(id);
  const ids = Array.from({ length: 2 + after }, () => crypto.randomUUID());
  const messages = ids.map((id, index) => ({
    id,
    after: ids[index - 1] ?? null,
    written: index,
    from: "narrator",
    name: "",
    text: "Rain.",
    revision: 0,
    hidden: false,
    present: { known: index < 2 ? [story.playing, other] : [story.playing] },
    stamp: index ? null : { stamp: { time: "Day 1", place: "The Lantern Inn" }, by_hand: false },
    out_of_character: null,
    ledger: {
      read: 0,
      changes:
        index === 1
          ? [{ whose: other, line: "heading", now: "Greywether Pass", secret, by_hand: false }]
          : [],
    },
  }));
  const records: NewRecord[] = [
    ...before,
    ...messages.map((one) => ({
      id: one.id,
      collection: "message" as const,
      parent: id,
      content: one,
    })),
    // A walk takes some time on it.
    { id: map, collection: "map", parent: id, content: { id: map, name: "", distance: "far" } },
    { id, collection: "chat", parent: null, content: { ...story, newest: ids.at(-1)! } },
  ];
  return { records, story: id, self: story.playing, other };
}
