import { expect, test } from "vitest";
import { History } from "./history.svelte";

test("each change is a step, and undoing walks back through them", () => {
  const history = new History<string>();
  expect(history.at).toBeUndefined();
  history.add("name", "a");
  history.add("importance", "b");
  expect(history.at).toBe("importance");
  expect(history.undo()).toBe("b");
  expect(history.at).toBe("name");
  expect(history.undo()).toBe("a");
  expect(history.undo()).toBeUndefined();
});

test("typing in one place is one step, until something else happens", () => {
  const history = new History<string>();
  history.add("look", "", true);
  history.add("look", "c", true);
  history.add("look", "co", true);
  expect(history.undo()).toBe("");
  expect(history.at).toBeUndefined();

  history.add("look", "1", true);
  history.add("look", "2"); // the assistant's text, kept
  history.add("look", "3", true);
  expect([history.undo(), history.undo(), history.undo()]).toEqual(["3", "2", "1"]);
});

test("a change from elsewhere goes into every step", () => {
  const history = new History<string>();
  history.add("a", "1");
  history.add("b", "2");
  history.rewrite((before) => `${before}!`);
  expect(history.at).toBe("b");
  expect([history.undo(), history.undo()]).toEqual(["2!", "1!"]);
});

test("the oldest steps are let go", () => {
  const history = new History<number>();
  for (let i = 0; i < 150; i++) history.add("n", i);
  let last: number | undefined;
  for (let i = 0; i < 100; i++) last = history.undo();
  expect(last).toBe(50);
  expect(history.at).toBeUndefined();
});
