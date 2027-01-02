// @vitest-environment node
import { describe, expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { loadVault } from "../data/testing";
import { YOU } from "./ledger.svelte";
import { playInn } from "./testing";

loadVault();

type Inn = Awaited<ReturnType<typeof playInn>>;
const contentOf = <T>(inn: Inn, id: string) => (inn.store.items.get(id) as unknown as { content: T }).content;
const put = (inn: Inn, id: string, content: object) => void inn.store.items.set(id, { ...inn.store.items.get(id)!, content } as never);

const own = (inn: Inn) => {
  for (const [id, item] of inn.store.items) if (item.state === "open" && "creator" in (item.content as object)) put(inn, id, { ...(item.content as object), creator: "" });
};
/** What the story is, and whether its outfits are marked. */
const STORIES: [string, (inn: Inn) => unknown, boolean][] = [
  ["a ready-made one of ours", () => {}, false],
  ["one of one's own", own, false],
  ["one that others play in", (inn) => (own(inn), (inn.options.isShared = () => true)), true],
  ["one with somebody from the library", (inn) => (own(inn), put(inn, inn.who.Osric.character, { ...contentOf<Piece>(inn, inn.who.Osric.character), creator: "Gull" })), true],
  ["one with a note that does not open", (inn) => inn.store.items.set("note", { id: "note", collection: "settings", parent: null, state: "unreadable" } as never), true],
];

describe.each(STORIES)("in %s", (_, make, isMarked) => {
  test.each(["a character", "the persona"])("an outfit from the Ledger leaves the right mark on %s", async (who) => {
    const inn = await playInn();
    await make(inn);
    const { ledger, story } = inn.playing;
    const isYou = who === "the persona";
    const id = isYou ? contentOf<SavedRoleplay>(inn, story.id).playing : inn.who.Marta.character;
    // A version of its own gets the outfit too.
    await story.changeHere(id, (now) => ({ ...now, creator: contentOf<Piece>(inn, id).creator }));
    expect(story.own.some(({ piece }) => piece === id)).toBe(true);
    await ledger.saveOutfit(isYou ? YOU : id, { id: crypto.randomUUID(), name: "Road", pieces: [{ id: "a", name: "Cloak", state: "worn" }] });
    expect(ledger.problem).toBeUndefined();
    for (const one of [contentOf<Piece>(inn, id), story.pieceHere(id)!]) {
      expect(one.voice!.ledger.outfits).toMatchObject([{ name: "Road" }]);
      expect(one).toMatchObject({ drafted_from_outside: isMarked, drafted_from_private: false });
    }
  });
});
