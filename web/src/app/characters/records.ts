import type { Copied } from "../../engine/types/Copied";
import type { Collection } from "../../protocol/Collection";

/** One record to save, in the shape that `Data.saveAll` takes. */
export interface NewRecord {
  id: string;
  collection: Collection;
  parent: string | null;
  content: unknown;
}

/** The records of a copied item, to be saved in one go. What others point to
    comes first, because records are sent in this order. */
export function recordsOf({ subject, books, kinds }: Copied): NewRecord[] {
  const record =
    (collection: Collection, parent: string | null = null) =>
    (content: { id: string }): NewRecord => ({ id: content.id, collection, parent, content });

  const records = [
    ...kinds.map(record("kind")),
    ...books.flatMap(({ book, pieces }) => [
      record("lorebook")(book),
      ...pieces.map(record("lore", book.id)),
    ]),
  ];
  if (subject === "lorebook") return records;
  if ("character" in subject) return [...records, record("character")(subject.character)];
  const [scene, cast] = subject.scene;
  return [...records, ...cast.map(record("character")), record("scene")(scene)];
}
