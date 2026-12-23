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
  return found && `${found.before} > ${found.place}`;
}

test("they can stay when somebody takes them along, and not when they come back to the others", () => {
  const all = [UNA, TOM, SAM];
  expect(taken([all, "Inn"], [all, "Mill"])).toBe("Inn > Mill");
  expect(taken([all, "Inn"], [all])).toBeUndefined();
  // The first place that they hear of is no way that they went.
  expect(taken([[TOM, SAM], "Inn"], [all, "Mill"])).toBeUndefined();
  // Alone at the mill, and then with the others, who have moved on to the harbour.
  expect(taken([all, "Inn"], [[UNA], "Mill"], [[TOM, SAM], "Harbour"], [all, "Harbour"])).toBeUndefined();
  // Tom was with her, so he can have taken her to Sam.
  expect(taken([all, "Inn"], [[UNA, TOM], "Mill"], [[SAM], "Harbour"], [all, "Harbour"])).toBe("Mill > Harbour");
});

test("people whom others play come along only once they are ticked", () => {
  const saved = (may_split: boolean) => ({ may_split, personas: [{ id: UNA, kind: "persona" }, { id: TOM, kind: "player" }] });
  const trip = (may_split: boolean) => {
    const story = { saved: saved(may_split) as unknown as SavedRoleplay, branch: [], stage: [TOM, SAM] };
    let made!: Trip;
    $effect.root(() => void (made = new Trip(story as unknown as Story)))();
    expect(made.goTo("The mill", "loose:mill", "")).toBe("I go to the mill.");
    return made;
  };
  const alone = trip(true);
  expect(alone.way?.with).toEqual([SAM]);
  alone.take(TOM, true);
  expect(alone.way?.with).toEqual([TOM, SAM]);
  // Where the group stays together there is nothing to pick.
  expect(trip(false).way?.with).toEqual([TOM, SAM]);
});
