import { newPiece } from "../../../engine";
import { openRoleplay } from "../../../engine/saved";
import type { NewRecord } from "../records";
import { recordsOf } from "../records";
import { copyExample, examples } from "../examples";
import { newPersona } from "../personas";

/** The first example as a story that is ready to play. The story comes last. */
export async function storyRecords(crowd = 0): Promise<NewRecord[]> {
  const copied = await copyExample(examples[0]!, []);
  if (typeof copied.subject === "string" || !("scene" in copied.subject)) throw new Error("a scene");
  const [scene, cast] = copied.subject.scene;
  const robin = newPersona("Robin", "A traveller with wet boots.");
  const others = Array.from({ length: crowd }, (_, n) => ({
    ...newPiece({ built_in: "person" }, []),
    name: `Guest ${n + 1}`,
    summary: "Came in from the snow.",
  }));
  const id = crypto.randomUUID();
  const story = openRoleplay(
    JSON.stringify({
      id,
      name: scene.name,
      summary: scene.summary,
      sections: scene.sections,
      openings: scene.openings,
      cast: [
        ...cast.map((piece) => ({ piece: piece.id, place: "stage" })),
        ...others.map((piece) => ({ piece: piece.id, place: "nearby" })),
      ],
      books: scene.books,
      narrator: scene.narrator,
      personas: [{ id: robin.id, kind: "persona" }],
      playing: robin.id,
      seed: 1,
    }),
  );
  return [
    ...recordsOf(copied),
    ...others.map((piece) => ({ id: piece.id, collection: "character" as const, parent: null, content: piece })),
    { id: robin.id, collection: "persona", parent: null, content: robin },
    { id, collection: "chat", parent: null, content: story },
  ];
}
