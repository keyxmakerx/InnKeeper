import { expect, test } from "vitest";
import type { Item } from "../data";
import { goneOf } from "./cast";

test("nobody counts as deleted before the server was asked", async () => {
  const here = new Set(["vera"]);
  let isOnline = true;
  const data = {
    get: async <T>(id: string) => (here.has(id) ? ({ id } as Item<T>) : undefined),
    // Tom was only not on this device yet.
    sync: async () => {
      if (!isOnline) throw new Error("not connected");
      here.add("tom");
    },
  };
  isOnline = false;
  expect(await goneOf(data, ["vera", "tom", "ivo"])).toEqual([]);
  isOnline = true;
  expect(await goneOf(data, ["vera", "tom", "ivo"])).toEqual(["ivo"]);
});
