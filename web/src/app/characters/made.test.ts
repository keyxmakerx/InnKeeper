// @vitest-environment node
import { expect, test } from "vitest";
import { newPiece, openPiece, openScene } from "../../engine";
import { loadVault } from "../data/testing";
import { withWhom } from "./homes";
import { whenMade, withCapital } from "./made";
import { recordsOf } from "./records";
import { newPlayed, newThing } from "./thing.svelte";

await loadVault();

test("a date is told by the reader's clock, and what is older says none", () => {
  const now = new Date(2027, 0, 3, 9, 30).getTime();
  expect(whenMade(new Date(2027, 0, 3, 0, 5).getTime(), now)).toBe("made today at 00:05");
  expect(whenMade(new Date(2027, 0, 2, 23, 55).getTime(), now)).toBe("made yesterday at 23:55");
  expect(whenMade(new Date(2026, 11, 31, 14, 5).getTime(), now)).toBe("made on 31 December 2026 at 14:05");
  expect(whenMade(undefined, now)).toBe("");
  expect([withCapital("made today at 00:05"), withCapital("")]).toEqual(["Made today at 00:05", ""]);
  expect(withWhom({ what: "scene", people: ["Vera"] })).toBe("with Vera");
  expect(withWhom({ what: "scene", people: [], made: new Date(2020, 1, 2, 8, 0).getTime() })).toBe("with nobody in it, made on 2 February 2020 at 08:00");
});

test("whoever is new has a date, a copy has its own, and lore has none", () => {
  const start = Date.now();
  const isNow = (content: unknown) => expect((content as { made?: number }).made).toBeGreaterThanOrEqual(start);
  isNow(newPlayed());
  isNow(newThing("character").content);
  // It stays with them once they were saved and opened.
  isNow(openPiece(JSON.parse(JSON.stringify(newPlayed()))));
  expect(newPiece({ built_in: "place" }, []).made).toBeUndefined();

  const scene = openScene({ id: crypto.randomUUID(), name: "The Quay", made: 5 });
  expect(scene.made).toBe(5);
  const records = recordsOf({
    subject: { scene: [scene, [{ ...newPlayed(), made: 5 }]] },
    books: [{ book: newThing("lorebook").content as never, pieces: [newPiece({ built_in: "rule" }, [])] }],
    kinds: [], pictures: [],
  } as never);
  for (const { collection, content } of records) {
    if (collection === "scene" || collection === "character") isNow(content);
    else expect(content).not.toHaveProperty("made");
  }
});
