// @vitest-environment node
import { expect, test } from "vitest";
import { loadVault } from "../data/testing";
import { sceneOf } from "./scene";
import { isOn, TALK_STARTS } from "./talk-starts";
import { playInn } from "./testing";

loadVault();

test("the page says of an untouched story what the engine does", async () => {
  const { story, who } = await playInn();
  const moment = story.moment(story.saved!.newest)!;
  const roleplay = {
    ...moment.roleplay,
    ledger: { ...moment.roleplay.ledger, runs: "by_itself" as const },
    short_lines: null,
    skip_dull: null,
    traits: null,
    moods: null,
  };
  const pieces = new Map(moment.pieces);
  const marta = pieces.get(who.Marta.character)!;
  const [first, ...rest] = marta.sections;
  pieces.set(marta.id, { ...marta, sections: [{ ...first!, reader: "everyone", traits: [{ name: "Blunt", text: "Says it straight." }] }, ...rest] });
  const scene = sceneOf({ ...moment, roleplay, pieces }, who.Marta, 1);
  expect({
    short_lines: scene.short_lines,
    skip_dull: scene.skip_dull,
    traits: JSON.stringify(scene).includes("Says it straight."),
    moods: !!scene.moods,
  }).toEqual(TALK_STARTS);
  expect(isOn({ ...roleplay, moods: true, skip_dull: false }, "moods")).toBe(true);
  expect(isOn({ ...roleplay, moods: true, skip_dull: false }, "skip_dull")).toBe(false);
});
