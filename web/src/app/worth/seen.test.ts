import { expect, test, vi } from "vitest";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { isNew, openWith, seen } from "./seen.svelte";

const own = (part: Partial<OwnPiece>) =>
  ({ state: "waits", piece: "marta", now: { piece: {} }, from: null, written: 1, ...part }) as OwnPiece;
const waiting = (at: number) => ({ code: "clues", home: true, at });

test("only what waits on this branch counts, and nothing while the group is apart", () => {
  const all = [
    own({ from: "here" }),
    own({ from: "elsewhere" }),
    own({ state: "holds" }),
    own({ piece: "gone" }),
    own({ now: { same_as: "gone" } }),
    own({ now: { short: {} } as OwnPiece["now"] }),
  ];
  const branch = [{ id: "here" }] as SavedMessage[];
  const story = {
    own: all,
    branch,
    unsure: false,
    pieces: ["marta"],
    // As in a real story, it needs the story.
    pieceHere(id: string) {
      return this.pieces.includes(id) ? ({ id } as Piece) : undefined;
    },
  };
  expect(openWith(story, false)).toEqual([all[0]]);
  expect(openWith(story, true)).toEqual([]);
  expect(openWith({ ...story, unsure: true }, false)).toEqual([]);
});

test("the dot is for what came since the page was open, and the device keeps only that time", () => {
  localStorage.clear();
  expect(isNew(null)).toBe(false);
  expect(isNew(waiting(5))).toBe(true);
  expect(isNew(null, [own({})])).toBe(true);
  vi.setSystemTime(1000);
  seen.now();
  expect(isNew(waiting(5), [own({ written: 900 })])).toBe(false);
  expect(isNew(waiting(1001))).toBe(true);
  expect(Object.values({ ...localStorage })).toEqual(["1000"]);
  vi.useRealTimers();
});
