import { EngineError } from "../../engine";
import type { Copied } from "../../engine/types/Copied";
import type { Book } from "../../protocol/Book";
import type { Collection } from "../../protocol/Collection";
import type { Item } from "../data";

/** One record to save, in the shape that `Data.saveAll` takes. */
export interface NewRecord {
  id: string;
  collection: Collection;
  parent: string | null;
  content: unknown;
}

/** The records of a copied item, to be saved in one go. What others point to
    comes first, because records are sent in this order. What comes along with a scene
    or a map belongs to it, and one's templates stay as they are. A copy counts as made now. */
export function recordsOf({ subject, books, kinds }: Copied): NewRecord[] {
  const for_story = subject === "map" || (subject !== "lorebook" && "scene" in subject);
  const record =
    (collection: Collection, parent: string | null = null) =>
    <T extends { id: string }>(content: T): NewRecord => ({ id: content.id, collection, parent, content });

  const records = [
    ...kinds.map(record("kind")),
    ...books.flatMap(({ book, pieces }) => [
      record("lorebook")({ ...book, for_story }),
      ...pieces.map(record("lore", book.id)),
    ]),
  ];
  if (subject === "lorebook" || subject === "map") return records;
  const made = Date.now();
  if ("character" in subject) return [...records, record("character")({ ...subject.character, made })];
  const [scene, cast] = subject.scene;
  return [...records, ...cast.map((one) => record("character")({ ...one, for_story, made })), record("scene")({ ...scene, made })];
}

/** What opens of these. The rest is damaged, or a newer version of the app wrote it. */
export function readable<T>(items: readonly Item[], open: (saved: unknown) => T): T[] {
  return items.flatMap((item) => {
    if (item.state !== "open") return [];
    try {
      return [open(item.content)];
    } catch (error) {
      if (error instanceof EngineError) return [];
      throw error;
    }
  });
}

/** A lorebook with nothing in it yet. */
export const emptyBook = (): Book => ({
  id: crypto.randomUUID(),
  name: "",
  summary: "",
  picture: null,
  tags: [],
  creator: "",
  look_back: null,
  kept: {},
  drafted_from_private: false,
  drafted_from_outside: false,
  for_story: false,
});
