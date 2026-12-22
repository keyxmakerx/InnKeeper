import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { initSync } from "../../wasm/inn_wasm";
import { Story } from "../chat/story.svelte";
import { ApiError, type Data } from "../data";
import { endAll, running } from "./ending";
import type { Server } from "./parts";
import { type Guest, openInn, reads } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const never = () => Promise.reject(new Error("Nobody hosts here"));

async function say({ store }: Guest, text: string) {
  const story = new Story(store as unknown as Data, store.id);
  await story.open();
  const message = story.message({ from: { persona: story.saved!.playing }, name: story.persona!.name, text });
  await story.save([message], (now) => ({ ...now, newest: message.id }));
}

test("before a new lock, somebody leaves the stories of others and takes back what they asked for", async () => {
  const inn = await openInn();
  const tom = await inn.join("Tom");
  const una = await inn.knock("Una");
  for (const one of [tom, una]) {
    const home = { data: one.own.data, vault: one.vault };
    expect((await running(home.data)).map(({ name }) => name)).toEqual(["The inn at the ford"]);
    await endAll(home, one.server, never);
    expect(await running(home.data)).toEqual([]);
  }
  expect(await inn.desk.knocks()).toEqual([]);
  await inn.shared.refresh();
  expect(inn.shared.state).toBe("waits_for_host");
});

test("the host's stories close, with the last words of the others", async () => {
  const inn = await openInn();
  const tom = await inn.join("Tom");
  await inn.shared.pull();
  await inn.store.meet();
  await tom.shared.pull();
  await say(tom, "Wait for me.");
  const home = { data: inn.data, vault: inn.vault };
  const open = async () => ({ room: { shared: inn.shared, store: inn.store }, close: () => inn.store.close() });
  const offline: Server = { ...inn.server.as("host"), end: () => Promise.reject(new ApiError("offline")) };
  // Without an answer it is not over, and the lock must not change yet.
  await expect(endAll(home, offline, open)).rejects.toMatchObject({ code: "offline" });
  expect(await running(home.data)).toHaveLength(1);

  await endAll(home, inn.server.as("host"), open);
  expect(await running(home.data)).toEqual([]);
  await tom.shared.refresh();
  expect(tom.shared.state).toBe("ended");
  const item = await inn.data.get<SavedRoleplay>(inn.own.id);
  const story = item?.state === "open" ? item.content : undefined;
  expect((await reads(inn.data, story!)).at(-1)).toBe("Tom: Wait for me.");
  expect(story!.personas.some(({ kind }) => kind === "player")).toBe(false);
});
