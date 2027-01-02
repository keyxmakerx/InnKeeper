// @vitest-environment node
import { expect, test } from "vitest";
import type { Piece } from "../../../protocol/Piece";
import type { PieceLine } from "../../../ui/PieceList.svelte";
import { loadVault } from "../../data/testing";
import { newPiece } from "../../../engine";
import { Surprises } from "./surprises.svelte";
import { rowOf } from "./values";

loadVault();
const make = (kind: "event" | "place", name: string, spoiler: boolean): Piece => ({ ...newPiece({ built_in: kind }, []), name, summary: `About ${name}`, spoiler });

test("events that are spoilers have no name on the page until the person looks", () => {
  const lore = [make("place", "Cellar", true), make("event", "The fair", false), make("event", "The bell", true)];
  const [cellar, fair, bell] = lore as [Piece, Piece, Piece];
  const surprises = new Surprises(() => lore);
  const names = () => lore.map((one) => surprises.nameOf(one));
  expect(surprises.count).toBe(1);
  expect(names()).toEqual(["Cellar", "The fair", "A surprise (1)"]);
  const row: PieceLine = { ...rowOf(bell, [], "blob:x"), on: true };
  expect(surprises.row(row)).toMatchObject({ id: bell.id, name: "A surprise (1)", on: true });
  expect(JSON.stringify(surprises.row(row))).not.toMatch(/bell|blob/);
  expect([cellar, fair, bell].map(({ id }) => surprises.covers(id))).toEqual([false, false, true]);

  surprises.looked = true;
  expect(names()).toEqual(["Cellar", "The fair", "The bell"]);
  expect(surprises.row(row)).toBe(row);
});
