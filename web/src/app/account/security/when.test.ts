import { expect, test } from "vitest";
import { when } from "./when";

test("says when in words", () => {
  const now = new Date(2026, 11, 22, 14, 30).getTime();
  const at = (...date: [number, number, number, number, number]) =>
    when(new Date(...date).getTime() / 1000, now);
  expect(at(2026, 11, 22, 14, 26)).toBe("just now");
  expect(at(2026, 11, 22, 14, 10)).toBe("20 minutes ago");
  expect(at(2026, 11, 22, 9, 5)).toMatch(/^today at 9:05\sAM$/);
  expect(at(2026, 11, 21, 23, 59)).toBe("yesterday");
  expect(at(2026, 11, 20, 23, 59)).toBe("December 20");
  expect(at(2025, 11, 20, 9, 0)).toBe("December 20, 2025");
  // A clock that is a little behind.
  expect(at(2026, 11, 22, 14, 33)).toBe("just now");
});
