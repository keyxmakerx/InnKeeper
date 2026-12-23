import { expect, test } from "vitest";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Story } from "../chat/story.svelte";
import { Trip } from "./trip.svelte";

const [UNA, TOM, SAM] = ["una", "tom", "sam"];

/** What Una's screen makes of these: who heard each, and where it was if it says so. */
function taken(...lines: [people: string[], place?: string][]) {
  const branch = lines.map(([known, place], at) => ({
    id: String(at),
    from: "narrator",
    hidden: false,
    present: { known },
    stamp: place ? { stamp: { time: "", place }, by_hand: false } : null,
  }));
  const saved = { playing: UNA, may_split: true, personas: [{ id: UNA, kind: "persona" }], elsewhere: [], cast: [] };
  const story = { saved: saved as unknown as SavedRoleplay, branch: branch as unknown as SavedMessage[], stage: [] };
  let found: Trip["taken"];
  const stop = $effect.root(() => void (found = new Trip(story as unknown as Story).taken));
  stop();
  return found?.place;
}

test("they can stay when somebody takes them along, and not when they come back to the others", () => {
  const all = [UNA, TOM, SAM];
  expect(taken([all, "Inn"], [all, "Mill"])).toBe("Mill");
  expect(taken([all, "Inn"], [all])).toBeUndefined();
  // The first place that they hear of is no way that they went.
  expect(taken([[TOM, SAM], "Inn"], [all, "Mill"])).toBeUndefined();
  // Alone at the mill, and then with the others, who have moved on to the harbour.
  expect(taken([all, "Inn"], [[UNA], "Mill"], [[TOM, SAM], "Harbour"], [all, "Harbour"])).toBeUndefined();
  // Tom was with her, so he can have taken her to Sam.
  expect(taken([all, "Inn"], [[UNA, TOM], "Mill"], [[SAM], "Harbour"], [all, "Harbour"])).toBe("Harbour");
});
