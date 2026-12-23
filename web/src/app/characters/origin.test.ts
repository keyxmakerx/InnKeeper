import { expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import { whereFrom } from "./origin";
import { newPersona } from "./personas";

const named = (id: string, name: string, part: Partial<Piece> = {}): Piece => ({ ...newPersona(name, ""), id, ...part });
const holds = (name: string, ...ids: string[]) => ({
  name,
  cast: ids.map((piece) => ({ piece, importance: null, group: null })),
});

test("those with the same name are told apart by where they came from", () => {
  const all = [
    named("a", "Marta Quill", { creator: "Ada" }),
    named("b", "Marta Quill", { creator: "Ada" }),
    named("c", "marta quill ", { creator: "Ada", kept: { source: {} } }),
    named("d", "Marta Quill"),
    named("e", "Marta Quill", { creator: "Ada" }),
    named("f", "Osric Vane", { creator: "Ada" }),
  ];
  const found = whereFrom(all, [holds("Snowed In", "b", "f"), holds("The Long Ferry", "b", "e")]);
  expect(Object.fromEntries(found)).toEqual({
    a: "Made by Ada",
    b: "In “Snowed In”",
    c: "From a file",
    d: "In no story yet",
    e: "In “The Long Ferry”",
  });
});

test("the same place twice gets numbers, which stay in another order", () => {
  const all = [named("b", "Marta Quill"), named("a", "Marta Quill"), named("c", "Marta Quill", { creator: "Ada" })];
  const once = whereFrom(all, [{}]);
  expect(Object.fromEntries(once)).toEqual({
    a: "1 of 2: In no story yet",
    b: "2 of 2: In no story yet",
    c: "Made by Ada",
  });
  expect(new Map(whereFrom(all.toReversed(), [{}]))).toEqual(new Map(once));
});
