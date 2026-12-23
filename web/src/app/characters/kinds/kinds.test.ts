// @vitest-environment node
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { checkKind, newPiece, openKind } from "../../../engine";
import { Device, loadVault, TestServer } from "../../data/testing";
import { lookOf, partOf, rowOf } from "../story/values";
import { Kinds } from "./kinds.svelte";
import { blankKind, withSort } from "./values";

let server: TestServer;
beforeAll(async () => {
  loadVault();
  server = await TestServer.start();
}, 300_000);
afterAll(() => server.stop());

const spell = () => ({ ...blankKind(), name: "Spell", people: false });

test("a person without a colour of their own is grey, as on the stage", () => {
  const person = newPiece({ built_in: "person" }, []);
  expect(rowOf(person, [], undefined).accent).toBe("gray");
  expect(rowOf({ ...person, accent: "pink" }, [], undefined).accent).toBe("pink");
  const place = newPiece({ built_in: "place" }, []);
  expect(rowOf(place, [], undefined).accent).toBe(lookOf(place, []).accent);
});

test("a new kind can be saved once it has a name", () => {
  expect(() => checkKind(blankKind())).toThrow("no_name");
  expect(() => checkKind(spell())).not.toThrow();
  expect(openKind(spell())).toMatchObject({ name: "Spell", accent: "teal", icon: "star" });
});

test("what a kind does in a story decides what a new one of it holds", () => {
  const kind = spell();
  const made = (sort: "lore" | "speaks" | "happens") =>
    newPiece({ own: kind.id }, [{ ...kind, starts_with: withSort(kind.starts_with, sort) }]);
  expect(made("lore")).toMatchObject({ voice: null, plan: null });
  expect(made("speaks").voice).not.toBeNull();
  expect(partOf(made("happens"))).toBe("events");
  const always = { ...kind.starts_with, usage: { ...kind.starts_with.usage, always: true } };
  expect(withSort(always, "speaks").usage.always).toBe(false);
  expect(withSort(always, "lore").usage.always).toBe(true);
});

test("a change made elsewhere arrives, and is joined with one made here", async () => {
  const { data } = await Device.open(await server.signUp());
  const [here, there] = [new Kinds(data), new Kinds(data)];
  const kind = spell();
  await here.save(kind);
  await vi.waitFor(() => expect(there.all).toMatchObject([{ name: "Spell" }]));
  await there.save({ ...kind, accent: "pink" }, kind);
  // This form was opened before that.
  await here.save({ ...kind, name: "Charm" }, kind);
  expect(here.all).toMatchObject([{ name: "Charm", accent: "pink" }]);

  const piece = newPiece({ own: kind.id }, here.all);
  expect(lookOf(piece, here.all)).toMatchObject({ label: "Charm", accent: "pink" });
  await there.remove(kind.id);
  await vi.waitFor(() => expect(here.all).toEqual([]));
  expect(lookOf(piece, here.all).label).toBe("Other");

  await here.save(kind);
  here.close();
  expect(here.all).toEqual([]);
  there.close();
});
