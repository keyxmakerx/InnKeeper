import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { openRoleplay } from "../../engine/saved";
import { initSync } from "../../wasm/inn_wasm";
import { beginFrom, beginOwn, copyPicture, draftsOf, openingMessage, openingText } from "./begin";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

test("a story keeps the scene's summary and openings, and skips who has left", async () => {
  const { scene, persona, pieces, who } = await playInn();
  const marta = who.Marta.character;
  const opening = { ...scene.openings[0]!, speaker: marta, stage: [marta] };
  const openings = [opening, ...scene.openings.slice(1)];

  const made = beginFrom({ ...scene, openings }, persona, opening, pieces);
  expect(made.first?.from).toEqual({ character: marta });
  // As it comes back from the store.
  const stored = openRoleplay(JSON.stringify(draftsOf(made)[0]!.content));
  expect(stored).toMatchObject({ summary: scene.summary, openings });
  expect(scene.summary).not.toBe("");

  const cast = scene.cast.filter(({ piece }) => piece !== marta);
  const without = beginFrom({ ...scene, openings, cast }, persona, opening, pieces);
  expect(without.first).toMatchObject({ from: "narrator", name: "" });
  expect(without.first?.present).toMatchObject({ known: expect.not.arrayContaining([marta]) });
});

test("a story takes over the note of its scene", async () => {
  const { scene, persona, pieces } = await playInn();
  const note = { text: "Slow, and with dry humour.", below: 4 };
  const { roleplay } = beginFrom({ ...scene, note }, persona, undefined, pieces);
  expect(openRoleplay(JSON.stringify(roleplay)).note).toEqual(note);
  expect(beginFrom(scene, persona, undefined, pieces).roleplay.note).toBeNull();
});

test("whoever picks an opening reads what the story then says", async () => {
  const { scene, persona, pieces, who } = await playInn();
  const cast = [...pieces.values()];
  const opening = {
    ...scene.openings[0]!,
    text: "{{char}} nods at {{user}}. The door is {{random:red,blue,green,black}}.",
    speaker: who.Marta.character,
  };
  for (const seed of [1, 2, 3, 4]) {
    const read = openingText({ seed }, opening, persona, cast).text;
    expect(read).toMatch(/^Marta Quill nods at Sam\. The door is (red|blue|green|black)\.$/);
    expect(beginFrom(scene, persona, opening, pieces, null, seed).first?.text).toBe(read);
  }
  // Nobody has been picked yet.
  expect(openingText({ seed: 1 }, opening, undefined, cast).text).toContain("nods at [your name].");
});

test("the usual scene director comes along, and may not read anything yet", async () => {
  const { scene, persona, pieces, decider } = await playInn();
  const { roleplay } = beginFrom(scene, persona, undefined, pieces, decider.ref);
  expect(roleplay.director.model).toEqual(decider.ref);
  expect(roleplay.readers).toEqual([]);
  expect(beginFrom(scene, persona, undefined, pieces).roleplay.director.model).toBeNull();
  const own = beginOwn("Two", persona, [], decider.ref);
  expect([own.director.model, own.readers]).toEqual([decider.ref, []]);
});

test("a story takes a copy of its scene's picture, unless it has one by then", async () => {
  const { scene, persona, pieces } = await playInn();
  const made = beginFrom(scene, persona, scene.openings[0]!, pieces).roleplay;
  const bytes = new Uint8Array([1, 2, 3]);
  const store = (content: unknown, state = "open") => ({
    loadPicture: vi.fn(async () => bytes),
    savePicture: vi.fn(async () => "copy"),
    get: vi.fn(async () => ({ state, content })),
    save: vi.fn(async () => {}),
  });
  type Store = Parameters<typeof copyPicture>[0];
  const waiting = new AbortController().signal;

  const plain = store(made);
  await copyPicture(plain as unknown as Store, "of-the-scene", made, waiting);
  expect(plain.loadPicture).toHaveBeenCalledWith("of-the-scene");
  // The copy belongs to the story, so the scene can lose its own.
  expect(plain.savePicture).toHaveBeenCalledWith(made.id, bytes);
  expect(plain.save).toHaveBeenCalledWith(
    expect.objectContaining({ id: made.id, collection: "chat", content: { ...made, picture: "copy" } }),
  );

  const chosen = store({ ...made, picture: "theirs" });
  await copyPicture(chosen as unknown as Store, "of-the-scene", made, waiting);
  expect(chosen.save).not.toHaveBeenCalled();

  const locked = store(made, "locked");
  await copyPicture(locked as unknown as Store, "of-the-scene", made, waiting);
  expect(locked.save).not.toHaveBeenCalled();

  // Once the wait is over the story is being played, and its page saves it.
  const late = store(made);
  const over = new AbortController();
  late.get.mockImplementation(async () => {
    over.abort();
    return { state: "open", content: made };
  });
  await copyPicture(late as unknown as Store, "of-the-scene", made, over.signal);
  expect(late.save).not.toHaveBeenCalled();

  // A picture that does not load leaves the story as it was.
  const gone = store(made);
  gone.loadPicture.mockRejectedValue(new Error("gone"));
  await expect(copyPicture(gone as unknown as Store, "of-the-scene", made, waiting)).resolves.toBeUndefined();
  expect(gone.save).not.toHaveBeenCalled();
});

test("a story of one's own takes the greetings and lorebooks of who is in it", async () => {
  const { persona, pieces, who } = await playInn();
  const greeting = (title: string, text: string, group = false) => ({ id: crypto.randomUUID(), title, text, group, stamp: null });
  const greeted = (id: string, openings: ReturnType<typeof greeting>[]) => {
    const piece = pieces.get(id)!;
    return { ...piece, voice: { ...piece.voice!, openings } };
  };
  const marta = greeted(who.Marta.character, [
    greeting("At the door", "{{char}} nods at {{user}}."),
    greeting("", "Everybody looks up.", true),
    greeting("Blank", "  "),
  ]);
  const osric = greeted(who.Osric.character, []);

  const alone = beginOwn(" The long night ", persona, [marta]);
  expect(alone).toMatchObject({ name: "The long night", scene: null, newest: null, playing: persona.id });
  expect(alone.openings.map(({ title, speaker }) => [title, speaker])).toEqual([["At the door", marta.id]]);
  expect(alone.cast).toMatchObject([{ piece: marta.id, place: "stage" }]);
  expect(alone.readers).toEqual([]);

  const both = beginOwn("Two", persona, [marta, osric]);
  expect(both.openings).toHaveLength(2);
  const present = { known: [persona.id, marta.id] };
  const first = openingMessage(both, both.openings[0]!, persona, [marta, osric], present);
  expect(first).toMatchObject({ from: { character: marta.id }, text: "Marta Quill nods at Sam.", present, after: null });

  // Everybody on stage goes into each request in full.
  const crowd = Array.from({ length: 6 }, () => ({ ...osric, id: crypto.randomUUID() }));
  const places = beginOwn("Many", persona, crowd).cast.map(({ place }) => place);
  expect(places).toEqual(["stage", "stage", "stage", "stage", "nearby", "nearby"]);

  expect(beginOwn("Nobody", persona, [])).toMatchObject({ cast: [], openings: [] });
  for (const mark of ["drafted_from_private", "drafted_from_outside"] as const) {
    expect(beginOwn("Drafted", persona, [marta])[mark]).toBe(false);
    expect(beginOwn("Drafted", persona, [{ ...marta, [mark]: true }])[mark]).toBe(true);
  }
});
