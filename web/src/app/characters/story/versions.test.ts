// @vitest-environment node
import { expect, test } from "vitest";
import type { OwnPiece } from "../../../protocol/OwnPiece";
import type { Piece } from "../../../protocol/Piece";
import { person } from "../../assistant/testing";
import { loadVault } from "../../data/testing";
import { inVersion, isOriginal } from "./versions";

loadVault();

test("a version that says the same as its original is none, whichever of them came with the app", () => {
  const original = person("Marta");
  const version = (piece: Piece) => ({ now: { piece }, own_picture: false, from: null, by: "person" }) as unknown as OwnPiece;
  const shipped = { ...original, shipped: true };
  for (const [here, there] of [[shipped, original], [original, shipped], [shipped, shipped]] as const) {
    expect(isOriginal(version(inVersion(here)), there)).toBe(true);
    expect(isOriginal(version({ ...inVersion(here), summary: "Another." }), there)).toBe(false);
  }
  // What a story holds of them still says it.
  expect(inVersion(shipped).shipped).toBe(true);
});
