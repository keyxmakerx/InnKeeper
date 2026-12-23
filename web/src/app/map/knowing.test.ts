import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import { newPiece } from "../../engine";
import { openMap, openMessage } from "../../engine/saved";
import type { MapPlace } from "../../protocol/MapPlace";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { initSync } from "../../wasm/inn_wasm";
import { placesOf, withOwn } from "./knowing";

beforeAll(() => {
  initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") });
});

const persona = crypto.randomUUID();
const marta = crypto.randomUUID();
const piece = (name: string, more: Partial<Piece> = {}): Piece => ({
  ...newPiece({ built_in: "place" }, []),
  name,
  ...more,
});
function message(text: string, place = "", more: Partial<SavedMessage> = {}): SavedMessage {
  return openMessage(
    JSON.stringify({
      id: crypto.randomUUID(),
      after: null,
      written: 1,
      from: "narrator",
      name: "",
      text,
      revision: 0,
      hidden: false,
      present: { known: [persona] },
      stamp: place ? { stamp: { time: "Day 1", place }, by_hand: false } : null,
      out_of_character: null,
      ...more,
    }),
  );
}
const alone = { present: { known: [marta] } } satisfies Partial<SavedMessage>;
const names = ({ places }: { places: { place: MapPlace }[] }) => places.map(({ place }) => place);

test("the persona knows the open places from the start, and the others once they were there", () => {
  const inn = piece("The inn");
  const branch = [message("Rain.", "The  Inn"), message("Wind.", "Old Harbour")];
  const { known, here, last, names: spoken } = placesOf({ persona, branch, lore: [inn] });
  expect(known.places).toEqual([
    { place: `piece:${inn.id}`, been: true, open: true, near: null },
    { place: "loose:old harbour", been: true, open: true, near: `piece:${inn.id}` },
  ]);
  expect(known.ways).toEqual([[`piece:${inn.id}`, "loose:old harbour"]]);
  expect(here).toBe("loose:old harbour");
  expect(last.get("loose:old harbour")).toBe("Day 1");
  expect(spoken.get("loose:old harbour")).toBe("Old Harbour");
});

test("a place where only somebody else was stays hidden, also once it lies on a map", () => {
  const branch = [
    message("Rain.", "The inn"),
    message("Marta hides the key.", "The crypt", alone),
    message("She is back.", "The inn"),
    message("Nobody knows who was there.", "The cave", { present: "unknown" }),
  ];
  const map = openMap(
    JSON.stringify({
      id: crypto.randomUUID(),
      name: "",
      spots: [{ place: "loose:the crypt", at: [5, 5] }, { place: "loose:my tower", at: [9, 9] }],
      thought_of: ["loose:my tower"],
    }),
  );
  const { known, all, here } = placesOf({ persona, branch, lore: [] });
  // The tower is the user's own idea.
  const shown = withOwn(known, [map]);
  expect(names(shown)).toEqual(["loose:the inn", "loose:my tower"]);
  expect(JSON.stringify(shown)).not.toMatch(/crypt|cave/);
  expect(here).toBe("loose:the inn");
  expect(names(withOwn(all, [map]))).toEqual([
    "loose:the inn",
    "loose:the crypt",
    "loose:the cave",
    "loose:my tower",
  ]);
  // It stays once somebody else goes there, and what was taken back goes, though both
  // still lie on the map.
  branch.push(message("Marta climbs.", "My tower", alone));
  const later = placesOf({ persona, branch, lore: [] }).known;
  expect(names(withOwn(later, [map]))).toEqual(["loose:the inn", "loose:my tower"]);
  const rewound = placesOf({ persona, branch: branch.slice(0, 1), lore: [] });
  expect(names(withOwn(rewound.all, [map]))).toEqual(["loose:the inn", "loose:my tower"]);
});

test("a hidden piece shows once somebody names it to the persona, and no sooner", () => {
  const crypt = piece("Crypt", { spoiler: true });
  const inn = piece("Inn", { links: [crypt.id] });
  const lore = [crypt, inn];
  const see = (...branch: SavedMessage[]) => placesOf({ persona, branch, lore }).known;
  const hidden = see(
    message("They encrypted it. Cryptic!", "Inn"),
    message("Meet me in the crypt.", "Inn", alone),
  );
  expect(hidden).toEqual({
    places: [{ place: `piece:${inn.id}`, been: true, open: true, near: null }],
    ways: [],
  });
  const told = see(message("There is a crypt, below.", "Inn"));
  expect(told.places[1]).toEqual({
    place: `piece:${crypt.id}`,
    been: false,
    open: false,
    near: `piece:${inn.id}`,
  });
  expect(told.ways).toEqual([[`piece:${inn.id}`, `piece:${crypt.id}`]]);
});
