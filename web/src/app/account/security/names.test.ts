import { expect, test } from "vitest";
import type { Change, Draft, Item } from "../../data";
import { deviceName, Names, type Store } from "./names.svelte";

function store() {
  const items = new Map<string, Item<never>>();
  const heard = new Set<(changes: Change[]) => void>();
  const found: Store = {
    list: async <T>() => [...items.values()] as Item<T>[],
    save: async ({ id = crypto.randomUUID(), content }: Draft) => {
      items.set(id, { id, collection: "settings", parent: null, synced: false, state: "open", content: content as never });
      for (const tell of heard) tell([{ id, collection: "settings", parent: null }]);
      return id;
    },
    remove: async (id) => void items.delete(id),
    subscribe: (listener) => {
      heard.add(listener);
      return () => heard.delete(listener);
    },
  };
  return { items, found };
}

test("names are kept one by one and leave other settings alone", async () => {
  const { items, found } = store();
  await found.save({ id: "ai", collection: "settings", content: { about: "ai" } });
  const names = new Names(found);
  await names.set("phone", { name: "Safari on an iPhone" });
  await names.set("key", { name: "Blue key", credential: "abc" });
  await names.set("key", { name: "Old blue key" });
  expect(names.of("key")).toMatchObject({ name: "Old blue key", credential: "abc" });
  expect(items.size).toBe(3);
  await names.keepOnly(async () => {
    // Another device names itself while the lists are on their way.
    await names.set("laptop", { name: "Firefox on Linux" });
    return ["phone"];
  });
  await names.read();
  expect(names.of("key")).toBeUndefined();
  expect(names.of("phone")?.name).toBe("Safari on an iPhone");
  expect(names.of("laptop")?.name).toBe("Firefox on Linux");
  expect(items.has("ai")).toBe(true);
});

test("tells devices apart", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15";
  expect(deviceName(mac, 0)).toBe("Safari on a Mac");
  expect(deviceName(mac, 5)).toBe("Safari on an iPad");
  expect(deviceName("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0", 0)).toBe("Firefox on Linux");
  expect(
    deviceName("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0", 0),
  ).toBe("Edge on Windows");
  expect(
    deviceName("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36", 5),
  ).toBe("Chrome on Android");
  expect(deviceName("curl", 0)).toBe("A browser");
});
