// @vitest-environment node
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import { Device, loadVault, TestServer } from "../data/testing";
import { type Marked, marked, takeMarkOff } from "./drafted";
import { newPersona } from "./personas";

let server: TestServer;
beforeAll(async () => {
  loadVault();
  server = await TestServer.start();
}, 300_000);
afterAll(() => server.stop());

test("the marks go only for the text that the user has read", async () => {
  const { data } = await Device.open(await server.signUp());
  const marks = { drafted_from_private: true, drafted_from_outside: true };
  const piece: Piece = { ...newPersona("Wren", "Keeps the lamps."), ...marks };
  const record = { collection: "character", parent: null, content: piece } as const satisfies Marked;
  await data.save({ id: piece.id, ...record });
  expect(marked([record, { ...record, content: newPersona("Ivo", "") }])).toEqual([record]);

  // More was written since the screen showed it.
  const later = { ...piece, summary: "Lost a brother." };
  await data.save({ id: piece.id, ...record, content: later });
  expect(await takeMarkOff(data, record)).toBe(false);
  expect(await data.get(piece.id)).toMatchObject({ content: later });

  expect(await takeMarkOff(data, { ...record, content: later })).toBe(true);
  expect(await data.get(piece.id)).toMatchObject({
    content: { ...later, drafted_from_private: false, drafted_from_outside: false },
  });
});
