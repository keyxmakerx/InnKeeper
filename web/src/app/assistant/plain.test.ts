import { expect, test } from "vitest";
import { readChanges } from "./plain";


test("a plan can have an end below each of its parts", () => {
  const plan = ["OUTSIDE country", "Gym | east | house", "END", "", "INSIDE Old school", "Hall | large", "AROUND IT", "Yard | well", "END", "", "INSIDE Gym", "Pool | large"];
  const whole = plan.join("\n");
  expect(readChanges([...plan, "END"].join("\n")).changes).toBe(whole);
  expect(readChanges(["PLAN", ...plan, "END", "That is all."].join("\n")).changes).toBe(`PLAN\n${whole}`);
  expect(readChanges("MAP\nadd river\nEND\nIt goes past the inn.")).toEqual({ said: "It goes past the inn.", changes: "add river" });
});
