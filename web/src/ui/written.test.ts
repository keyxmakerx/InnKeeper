import { describe, expect, test } from "vitest";
import { byDay, type WrittenThen } from "./written";

const now = new Date(2026, 11, 22, 21, 0).getTime();
const at = (...when: [number, number, number, number]): WrittenThen => {
  const time = new Date(...when).getTime();
  return { id: String(time), about: "lore", icon: "place", title: "Lore", text: "", at: time };
};

describe("byDay", () => {
  test("names the days and puts the newest first", () => {
    const early = at(2026, 11, 22, 0);
    const late = at(2026, 11, 22, 20);
    const days = byDay([at(2025, 11, 22, 9), early, at(2026, 11, 21, 23), at(2026, 10, 3, 9), late], now, "en");
    expect(days.map(({ day }) => day)).toEqual(["Today", "Yesterday", "November 3", "December 22, 2025"]);
    expect(days[0]?.items).toEqual([late, early]);
  });

  test("has no days without changes", () => expect(byDay([], now)).toEqual([]));
});
