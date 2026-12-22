// @vitest-environment node
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Item } from "./index";
import { Device, TestServer } from "./testing";

let server: TestServer;

beforeAll(async () => {
  server = await TestServer.start({ INNKEEPER_USER_STORAGE_MB: "3" });
}, 300_000);
afterAll(() => server.stop());

const content = (item: Item | undefined) => (item?.state === "open" ? item.content : item?.state);

test("a server restored from an old backup loses nothing the browser still has", async () => {
  const person = await server.signUp();
  const { data } = await Device.open(person);
  const [kept, edited, deleted] = await data.saveAll([
    { collection: "chat", content: "kept" },
    { collection: "chat", content: "old text" },
    { collection: "chat", content: "deleted later" },
  ]);
  await data.sync();
  await server.backUp();

  await data.save({ id: edited!, collection: "chat", content: "new text" });
  await data.remove(deleted!);
  const added = await data.save({ collection: "message", parent: kept!, content: "added" });
  await data.sync();
  await server.restore();

  // Sync stops, and everything can still be read.
  await expect(data.sync()).rejects.toMatchObject({ code: "restored" });
  await expect(data.sync()).rejects.toMatchObject({ code: "restored" });
  expect(content(await data.get(edited!))).toBe("new text");
  expect(content(await data.get(added))).toBe("added");
  const offline = await data.save({ collection: "chat", content: "written meanwhile" });

  await data.resend();
  expect(await data.get(kept!)).toMatchObject({ content: "kept", synced: true });
  const conflicts = await data.conflicts();
  expect(conflicts).toHaveLength(2);
  const about = (id: string) => conflicts.find((conflict) => conflict.id === id);
  expect(content(about(edited!)?.mine)).toBe("new text");
  expect(content(about(edited!)?.theirs)).toBe("old text");
  expect(about(deleted!)?.mine).toBeUndefined();
  expect(content(about(deleted!)?.theirs)).toBe("deleted later");
  await data.pick(edited!, "mine");
  await data.sync();

  const other = await Device.open(person);
  await other.data.sync();
  expect(content(await other.data.get(added))).toBe("added");
  expect(content(await other.data.get(offline))).toBe("written meanwhile");
  expect(content(await other.data.get(edited!))).toBe("new text");
  expect((await other.data.list("chat")).map(content)).toContain("old text");
  data.close();
  other.data.close();
}, 60_000);

test("a restore is noticed even after other changes have passed the old number", async () => {
  const person = await server.signUp();
  const { data } = await Device.open(person);
  await data.sync();
  const id = await data.save({ collection: "chat", content: "one" });
  await data.sync();
  await server.backUp();
  for (const text of ["two", "three"]) {
    await data.save({ id, collection: "chat", content: text });
    await data.sync();
  }
  await server.restore();

  const other = await Device.open(person);
  await other.data.sync();
  await other.data.saveAll([1, 2, 3].map((n) => ({ collection: "chat", content: n })));
  await other.data.save({ id, collection: "chat", content: "elsewhere" });
  await other.data.sync();

  await expect(data.sync()).rejects.toMatchObject({ code: "restored" });
  await data.resend();
  const [conflict] = await data.conflicts();
  expect(content(conflict?.mine)).toBe("three");
  expect(content(conflict?.theirs)).toBe("elsewhere");
  data.close();
  other.data.close();
}, 60_000);

test("when storage is full, deleting something lets the rest through", async () => {
  const { data } = await Device.open(await server.signUp());
  const big = (letter: string) => ({
    collection: "lorebook" as const,
    content: letter.repeat(900_000),
  });
  const [first] = await data.saveAll([big("a"), big("b")]);
  await data.sync();
  await data.saveAll([big("c"), big("d")]);
  await expect(data.sync()).rejects.toMatchObject({ code: "storage_full" });
  expect(data.problem).toBe("storage_full");

  await data.saveAll([big("e")]);
  await data.remove(first!);
  await expect(data.sync()).rejects.toMatchObject({ code: "storage_full" });
  // The deletion made room for two of the three.
  expect(await data.unsent()).toBe(1);
  data.close();
}, 60_000);
