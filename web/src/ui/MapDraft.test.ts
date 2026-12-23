import { flushSync, mount, unmount } from "svelte";
import { afterEach, expect, test } from "vitest";
import MapDraft from "./MapDraft.svelte";

let stop = () => {};
afterEach(() => stop());

test("a tick gives whoever holds the list a new one", () => {
  const first = [
    { id: "0", label: "Add river", on: true },
    { id: "1", label: "Scatter pines", on: true },
  ];
  // The holder notices only this, never a change inside.
  const given: (typeof first)[] = [];
  let steps = first;
  const draft = mount(MapDraft, {
    target: document.body,
    props: {
      asked: "A river and a wood",
      get steps() {
        return steps;
      },
      set steps(now) {
        given.push((steps = now));
      },
      onkeep: () => {},
      onundo: () => {},
      onchange: () => {},
    },
  });
  stop = () => void unmount(draft);
  flushSync();
  document.querySelectorAll<HTMLInputElement>("input")[1]!.click();
  flushSync();
  expect(given.map((one) => one.map(({ on }) => on))).toEqual([[true, false]]);
  expect(first.map(({ on }) => on)).toEqual([true, true]);
});
