// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { checkShare, copyShare, EngineError, makeShare } from "../../engine";
import { saveMessage, saveRoleplay } from "../../engine/saved";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Share } from "../../protocol/Share";
import { initSync } from "../../wasm/inn_wasm";
import { newPersona } from "../characters/personas";
import { storyRecords } from "../characters/story/testing";
import { openShare, sealShare } from "../vault/share";
import { type Gathered, writtenAs } from "./gather";

beforeAll(() => {
  initSync({ module: readFileSync(resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm")) });
});

const ticked = {
  explicit: false,
  adults_in_messages: false,
  without_my_name: true,
  note: false,
  instructions: false,
};

async function shared() {
  const records = await storyRecords();
  const of = (collection: string) =>
    records.flatMap((one) => (one.collection === collection ? [one.content as Piece] : []));
  const story = records.at(-1)!.content as SavedRoleplay;
  const [marta] = of("character");
  const message = (from: SavedMessage["from"], name: string, text: string) =>
    ({
      id: crypto.randomUUID(),
      after: null,
      written: 1,
      from,
      name,
      text,
      hidden: false,
      present: { known: [story.playing, marta!.id] },
      out_of_character: null,
    }) as unknown as SavedMessage;
  const messages = [
    message({ character: marta!.id }, "Marta Quill", "You look cold, Robin."),
    message({ persona: story.playing }, "Robin", "Frozen."),
  ];
  const what = { story: { story, cast: of("character"), personas: of("persona"), messages } };
  return { ...makeShare(what, [], [], of("character"), ticked), records };
}

test("a story goes through a link and comes out as the receiver's own", async () => {
  const { share, pictures, records, my_names, name_left } = await shared();
  expect(pictures).toEqual([]);
  expect(my_names).toEqual(["Robin"]);
  expect(name_left).toEqual([]);
  const { without_age, messages } = checkShare(share);
  expect(messages).toBe(2);
  expect(without_age).toBeGreaterThan(0);
  const text = JSON.stringify(share);
  expect(text).not.toContain("Robin");
  for (const { id } of records) expect(text).not.toContain(id);

  const { secret, blob } = await sealShare(new TextEncoder().encode(text));
  const opened = JSON.parse(new TextDecoder().decode(await openShare(secret, blob))) as Share;
  checkShare(opened);
  const quinn = newPersona("Quinn", "");
  const { play } = copyShare(opened, quinn, []);
  saveRoleplay(play!.story);
  play!.messages.forEach((one) => saveMessage(one));
  expect(play!.messages.map(({ name, text }) => [name, text])).toEqual([
    ["Marta Quill", "You look cold, Quinn."],
    ["Quinn", "Frozen."],
  ]);
  expect(play!.story).toMatchObject({ playing: quinn.id, readers: [] });
});

test("it says whose words others wrote, also after they have left", () => {
  const ids = ["left", "player", "character", "persona"].map((kind) => ({ id: crypto.randomUUID(), kind }));
  const messages = ids.map(({ id, kind }) => ({ from: { persona: id }, name: kind, hidden: false, out_of_character: null }));
  const all = { what: { story: { personas: ids } }, messages } as unknown as Gathered;
  expect(writtenAs(all)).toEqual({ others: ["left", "player"], played: ["character"] });
});

test("a share that says it is sexual needs every age", async () => {
  const { share } = await shared();
  expect(() => checkShare({ ...share, explicit: true })).toThrow(EngineError);
  expect(() => checkShare({ ...share, more: 1 } as Share)).toThrow("bad_input");
});
