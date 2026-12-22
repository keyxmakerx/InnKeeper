import { expect, test } from "vitest";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { Tree } from "./tree";

const message = (id: string, after: string | null, written: number) =>
  ({ id, after, written }) as SavedMessage;
const ids = (messages: readonly SavedMessage[]) => messages.map(({ id }) => id).join("");

test("a branch, its versions, and where each goes on", () => {
  const tree = new Tree([
    message("c", "b", 3),
    message("a", null, 1),
    message("b", "a", 2),
    message("x", "a", 4),
    message("y", "x", 5),
  ]);
  expect(ids(tree.branch("c").messages)).toBe("abc");
  expect(ids(tree.versions({ after: "a" }))).toBe("bx");
  expect(tree.end("a")).toBe("y");
  expect(tree.end("b")).toBe("c");
  expect(tree.latest()).toBe("y");
  tree.put(message("b", "a", 9));
  expect(ids(tree.versions({ after: "a" }))).toBe("xb");
  tree.remove("a");
  expect(tree.branch("c")).toMatchObject({ whole: false });
  expect(ids(tree.branch("c").messages)).toBe("bc");
});

test("a circle in damaged data ends", () => {
  const tree = new Tree([message("a", "b", 1), message("b", "a", 2)]);
  expect(tree.branch("a").whole).toBe(false);
  expect(tree.end("a")).toBe("a");
});
