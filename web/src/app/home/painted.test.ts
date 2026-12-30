// @vitest-environment node
import { describe, expect, it } from "vitest";
import { painted, placeFor } from "./painted";

const idOf = (name: string, about: string) => placeFor(name, about)?.id;

describe("a painted scene for a new story", () => {
  it.each([
    ["The Shop on Candle Row", "A bookshop that only opens at night", "street"],
    ["Low Tide", "A small harbour town in autumn, where the ferry has stopped", "harbour"],
    ["The Fifth Chair", "Dinner on a night train through the mountains", "train"],
    ["Lamps in the Sand", "A desert market under a red moon", "market"],
    ["Quiet Orbit", "An old space station with four people left", "station"],
    ["Last Orders", "A neon bar on a space station", "bar"],
    ["The Ringmaster’s Gate", "A circus that comes for one night a year", "circus"],
    ["Beneath the Mill", "Three friends in a dungeon full of old gold", "vault"],
    ["House Arden", "A manor in the fog, and a family that doesn’t eat", "manor"],
    ["The Dragon’s Library", "Your first night at work. The books bite.", "library"],
    ["Broken Masts", "A stormy coast, and a lighthouse that went dark", "wave"],
    ["The Copper Kettle", "A tavern at a crossroads", "hall"],
    ["Snow on the Pass", "A mountain inn in a storm that will not stop", "inn"],
    ["Warm Bread", "A bakery by the sea, in the first week of summer", "hall"],
    ["Fifteen Thousand Candles", "Two keepers in a lighthouse", "harbour"],
    ["The Lighthouse Bakery", "Somebody new asks for work", "hall"],
    ["The Last Crossing", "The ferry leaves at nine", "harbour"],
    ["The Quay", "A landing in the fog", "harbour"],
    ["Salt", "A fishing village where nobody fishes any more", "harbour"],
  ])("%s: %s", (name, about, id) => {
    expect(idOf(name, about)).toBe(id);
  });

  it.each([
    ["The Circus", "An advertising agency in its last week"],
    ["Night Shift", "A hospital where the lifts stop at three"],
    ["Overdue", "A library in a small town, just before it closes"],
    ["Platform Nine", "A train station at midnight"],
    ["Old Friends", "Two sisters who harbour a secret"],
    ["The View", "An office above the harbour"],
    ["Between Two Doors", "A tavern with a door to a circus"],
    ["The Far Port", "A harbour town on another planet"],
    ["Quiet", "The village after the circus left"],
    ["Market Day", "A supermarket on the last day of the month"],
    ["Ein Abend", "Eine Buchhandlung, die nur nachts öffnet"],
    ["One of Its Kind", "She has no peer, and he docks their pay"],
    ["", ""],
  ])("stays plain where it is not clear. %s: %s", (name, about) => {
    expect(idOf(name, about)).toBeUndefined();
  });

  it("knows all of them", () => {
    const words = ["an inn", "a bookshop", "a bazaar", "a harbour", "a manor", "a space station", "a circus", "a night train", "a dungeon", "a neon bar", "a dragon library", "a shipwreck", "a tavern"];
    expect(new Set(words.map((one) => idOf("", one)))).toEqual(new Set(painted.map(({ id }) => id)));
  });
});
