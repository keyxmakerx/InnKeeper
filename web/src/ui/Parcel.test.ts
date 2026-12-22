import { flushSync, mount, unmount } from "svelte";
import { afterEach, expect, test } from "vitest";
import Parcel from "./Parcel.svelte";

let stop = () => {};
afterEach(() => stop());

test("two lines with the same words both show", () => {
  // The same lorebook brought in twice: one name, and as many entries.
  const lines = [
    { text: "3 characters", on: true },
    { text: "Greywether Pass, 7 entries of lore", on: true },
    { text: "Greywether Pass, 7 entries of lore", on: false },
  ];
  const parcel = mount(Parcel, {
    target: document.body,
    props: { kind: "A story", title: "Snowed In at the Lantern", lines, facts: ["Opens once", "Opens once"] },
  });
  stop = () => void unmount(parcel);
  flushSync();
  const shown = [...document.querySelectorAll("li")].map((one) => one.textContent?.trim());
  expect(shown).toHaveLength(3);
  expect(shown.filter((one) => one?.includes("Greywether Pass"))).toHaveLength(2);
  // What stays behind is said in words too, not only by its mark.
  expect(shown[2]).toContain("Stays behind");
  expect(shown[1]).not.toContain("Stays behind");
});
