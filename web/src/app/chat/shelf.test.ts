import { expect, test } from "vitest";
import { foldersOf, inShelfOrder, NOWHERE, readPlaces, removeStory, savePlace } from "./shelf";
import { pretendData } from "./testing";

const here = { pinned: true, folder: "Inns", archived: false };

test("a place is kept in one record, and other settings are left alone", async () => {
  const { data, store } = pretendData();
  await store.saveAll([{ collection: "settings", content: { about: "ai", default_model: null } }]);
  await savePlace(data, "one", here);
  await savePlace(data, "two", { ...here, archived: true });
  await savePlace(data, "one", { ...here, folder: null });
  expect(store.items.size).toBe(3);
  expect(await readPlaces(data)).toEqual(
    new Map([
      ["one", { ...here, folder: null }],
      ["two", { ...here, archived: true }],
    ]),
  );
});

test("when two devices each made a record, both use and change the same one", async () => {
  const { data, store } = pretendData();
  const made = (id: string, folder: string) => ({
    id,
    collection: "settings" as const,
    content: { about: "story", story: "one", ...here, folder },
  });
  await store.saveAll([made("b", "Later"), made("a", "First")]);
  expect((await readPlaces(data)).get("one")?.folder).toBe("First");
  await savePlace(data, "one", { ...here, folder: "Both" });
  expect((await readPlaces(data)).get("one")?.folder).toBe("Both");
});

test("a deleted story takes its place with it", async () => {
  const { data, store } = pretendData();
  await store.saveAll([{ id: "one", collection: "chat", content: {} }]);
  await savePlace(data, "one", here);
  await savePlace(data, "two", here);
  await removeStory(data, "one");
  expect([...(await readPlaces(data)).keys()]).toEqual(["two"]);
  expect(store.items.has("one")).toBe(false);
});

test("pinned ones stand first, and each folder is named once", () => {
  const rows = [
    { place: NOWHERE, played: 9 },
    { place: here, played: 1 },
    { place: { ...here, folder: "Attics" }, played: 2 },
    { place: here, played: 3 },
  ];
  expect(rows.sort(inShelfOrder).map(({ played }) => played)).toEqual([3, 2, 1, 9]);
  expect(foldersOf(rows.map(({ place }) => place))).toEqual(["Attics", "Inns"]);
});
