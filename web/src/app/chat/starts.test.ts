import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { initSync } from "../../wasm/inn_wasm";
import { newPersona } from "../characters/personas";
import { beginFrom, draftsOf } from "./begin";
import { playAs } from "./personas";
import { withOutfit } from "./starts";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

/** Somebody who begins every story with this line. */
function beginning(piece: Piece, now: string): Piece {
  const { voice, ...rest } = withOutfit(piece, { id: crypto.randomUUID(), name: "Road", pieces: [] });
  const lines = [{ line: { other: "Carries" }, now, secret: false }];
  return { ...rest, voice: { ...voice!, ledger: { ...voice!.ledger, lines } } };
}

test("a story begins with a copy of everyone's own page", async () => {
  const inn = await playInn();
  const marta = inn.who.Marta.character;
  const pieces = new Map(inn.pieces);
  pieces.set(marta, beginning(pieces.get(marta)!, "a ring of keys"));
  const persona = beginning(inn.persona, "a letter");
  const { roleplay } = beginFrom(inn.scene, persona, inn.scene.openings[0], pieces);
  expect(roleplay.ledger.starts.map(({ whose, now }) => [whose, now])).toEqual([
    [persona.id, "a letter"],
    [marta, "a ring of keys"],
  ]);
});

test("a story knows what the assistant had read when it drafted its texts", async () => {
  const { scene, persona, pieces, who } = await playInn();
  const marta = pieces.get(who.Marta.character)!;
  const marks = ["drafted_from_private", "drafted_from_outside"] as const;
  const marked = (from: typeof scene, piece: Piece) => {
    const made = beginFrom(from, persona, from.openings[0], new Map([...pieces, [piece.id, piece]]));
    const story = draftsOf(made)[0]!.content as SavedRoleplay;
    return marks.filter((mark) => story[mark]);
  };
  expect(marked(scene, marta)).toEqual([]);
  for (const mark of marks) {
    expect(marked({ ...scene, [mark]: true }, marta)).toEqual([mark]);
    // Marta's own record carries the mark, and the story only if it copies something of it.
    const drafted = { ...marta, [mark]: true };
    expect(marked(scene, drafted)).toEqual([]);
    expect(marked(scene, beginning(drafted, "a ring of keys"))).toEqual([mark]);
  }
});

test("whoever joins later brings their page, once", async () => {
  const { story, store } = await playInn();
  const other = beginning(newPersona("Ada", "Short."), "a lantern");
  await store.save({ id: other.id, collection: "persona", parent: null, content: other });
  const first = story.saved!.playing;
  await story.trySave([], (now) => playAs(now, other.id));
  await story.trySave([], (now) => playAs(now, first));
  await story.trySave([], (now) => playAs(now, other.id));
  expect(story.saved!.ledger.starts).toMatchObject([{ whose: other.id, now: "a lantern" }]);
});
