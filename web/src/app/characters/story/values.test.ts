// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { newPiece } from "../../../engine";
import { openRoleplay } from "../../../engine/saved";
import type { Plan } from "../../../protocol/Plan";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import { initSync } from "../../../wasm/inn_wasm";
import type { TurnOrder } from "../../../protocol/TurnOrder";
import { turnNames } from "../../../ui/TurnOrder.svelte";
import { turnsOf } from "../../chat/turns";
import { inherited, rows, settingsOf, toSettings } from "./settings";
import { adjust, namingOf, peopleIn, planValue, putInGroup, toPlan, toSections, toUsage, usageIn, usageValue } from "./values";

let story: SavedRoleplay;
const ids = Array.from({ length: 5 }, () => crypto.randomUUID());

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
  story = openRoleplay(
    JSON.stringify({
      id: ids[0],
      name: "Inn",
      cast: [{ piece: ids[1] }, { piece: ids[2] }],
      personas: [{ id: ids[3], kind: "persona" }],
      playing: ids[3],
      seed: 1,
    }),
  );
});

test("words for a picture say whom they name, and never who is a spoiler", () => {
  const person = (name: string, more = {}) => ({ ...newPiece({ built_in: "person" }, []), name, ...more });
  const inn = { ...newPiece({ built_in: "place" }, []), name: "Lantern", voice: null };
  const all = [person("Marta Quill"), person("Osric"), person("Pim", { spoiler: true }), inn];
  const people = peopleIn(all, []);
  expect(people).toEqual(all.slice(0, 3));
  expect(namingOf("A woman in a grey coat by the Lantern", people)).toBeUndefined();
  expect(namingOf(" ", people)).toBeUndefined();
  expect(namingOf("Osric beside Marta", people)).toBe("This names Marta Quill and Osric");
  expect(namingOf("Osric beside Pim", people)).toBe("This holds somebody’s name");
});

test("a plan keeps what the screen does not show", () => {
  const words = newPiece({ built_in: "event" }, []).usage.words;
  const plan: Plan<string> = {
    starts: [
      { words: { ...words, any: ["storm"], exact_case: true } },
      { after_event: { event: ids[1]!, outcome: ids[2]! } },
      { chance: { percent: 5 } },
      { at_time: { day: 3, time: { part: "evening" } } },
      { at_time: { day: null, time: { clock: { hour: 9, minute: 5 } } } },
      { at_time: { day: 2, time: null } },
      { sometime: { since: 14, from: 25, until: 80 } },
    ],
    lasts: 12,
    outcomes: [{ id: ids[4]!, point: "It ends", watched: true, fact: "", unnoticed: true }],
    again: { after_pause: { messages: 60 } },
  };
  const value = planValue(plan);
  expect(toPlan(value, plan)).toEqual(plan);
  // Also times that the screen has made anew.
  const times = { ...value, starts: value.starts.slice(3).map((one) => ({ ...one })) };
  expect(toPlan(times, plan).starts).toEqual(plan.starts.slice(3));
  // Without the first, the others are what they were.
  const fewer = { ...value, starts: value.starts.slice(1) };
  expect(toPlan(fewer, plan).starts).toEqual(plan.starts.slice(1));
  const starts = [{ type: "words" as const, words: ["rain"] }, ...value.starts.slice(1)];
  expect(toPlan({ ...value, starts }, plan).starts[0]).toEqual({
    words: { ...words, any: ["rain"], exact_case: true },
  });
  expect(toPlan({ starts: [], outcomes: [] }, plan)).toEqual({
    starts: [],
    lasts: null,
    outcomes: [],
    again: "never",
  });
});

test("the story can use a piece in its own way", () => {
  const piece = { ...newPiece({ built_in: "place" }, []), id: ids[1]! };
  const usage = toUsage({ ...usageValue(piece.usage), always: true }, piece.usage);
  const changed = { ...story, ...adjust(story, piece.id, { usage }) };
  expect(usageIn(changed, piece).always).toBe(true);
  const again = { ...changed, ...adjust(changed, piece.id, { importance: "minor" }) };
  expect(again.adjusted).toEqual([{ piece: piece.id, importance: "minor", usage }]);
});

test("groups come and go with the people in them", () => {
  const one = { ...story, ...putInGroup(story, ids[1]!, " Guests ") };
  expect(one.groups.map(({ name }) => name)).toEqual(["Guests"]);
  const two = { ...one, ...putInGroup(one, ids[2]!, "Guests") };
  expect(two.groups).toHaveLength(1);
  const three = { ...two, ...putInGroup(two, ids[1]!, "") };
  expect(three.groups).toHaveLength(1);
  expect({ ...three, ...putInGroup(three, ids[2]!, "") }.groups).toEqual([]);
});

test("a section keeps its place", () => {
  const [section] = newPiece({ built_in: "place" }, []).sections;
  const before = [{ ...section!, place: "end" as const }];
  expect(toSections([{ ...section!, text: "New" }], before)).toEqual([
    { ...section, text: "New", place: "end" },
  ]);
});

test("a locked text stays, whatever sends another", () => {
  const [section] = newPiece({ built_in: "place" }, []).sections;
  const before = [{ ...section!, text: "Mine", locked: true }];
  const [kept] = toSections([{ ...before[0]!, title: "Other", text: "Other" }], before);
  expect(kept).toEqual(before[0]);
  const [open] = toSections([{ ...before[0]!, locked: false }], before);
  expect(open).toMatchObject({ text: "Mine", locked: false });
});

test("a new story has the usual settings, and what is set comes back", () => {
  // The usual values stand in settings.ts too, so they must be the core's.
  expect(settingsOf(story)).toEqual({});
  expect(toSettings({}, story)).toEqual({
    voice: story.voice,
    turns: story.turns,
    talk: story.talk,
    stamps: story.stamps,
  });
  expect(rows.map(({ id }) => id).sort()).toEqual(Object.keys(inherited).sort());
  const values = { length: "short", order: "list", most: 5, talk: 10, pause: 0, stamps: "off" };
  expect(settingsOf({ ...story, ...toSettings(values, story) })).toEqual(values);
});

test("who speaks next is called the same as while playing", () => {
  const row = rows.find(({ id }) => id === "order");
  const options = row?.type === "choice" ? row.options : [];
  const playing = options.map(({ value }) => turnNames[turnsOf(value as TurnOrder)]);
  expect(options.map(({ label }) => label)).toEqual(playing);
});
