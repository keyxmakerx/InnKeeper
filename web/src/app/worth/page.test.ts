import { readFileSync } from "node:fs";
import { flushSync, mount, unmount } from "svelte";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { pretendData } from "../chat/testing";
import { Taste } from "../taste/taste.svelte";
import { isNew, seen } from "./seen.svelte";
import WorthPage from "./WorthPage.svelte";

beforeAll(() => void initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") }));

test("it shows what was noticed, takes the answer, and says when nothing is left", async () => {
  localStorage.clear();
  const { data } = pretendData();
  const taste = new Taste(data);
  await taste.loaded;
  taste.notice({ code: "clues", home: false });
  await vi.waitFor(() => expect(taste.unsaved).toBe(false));
  expect(isNew(taste.waiting)).toBe(true);

  const page = mount(WorthPage, { target: document.body, props: { data } as never });
  await vi.waitFor(() => expect(document.body.textContent).toContain("You seem to enjoy:"));
  expect(document.body.textContent).not.toContain("Nothing waits for you here.");
  const no = [...document.querySelectorAll("button")].find((one) => one.textContent?.includes("Not me"));
  flushSync(() => no!.click());
  expect(document.body.textContent).toContain("Nothing waits for you here.");
  await vi.waitFor(() => expect(taste.waiting).toBeNull());
  await unmount(page);
  expect(seen.at).toBeGreaterThan(0);
  taste.close();
});
