import { flushSync, mount, unmount } from "svelte";
import { expect, test, vi } from "vitest";
import type { Data } from "../data";
import SyncNotice from "./SyncNotice.svelte";

test("says why something is still there, until it was read", async () => {
  const forgetUndeletable = vi.fn(async () => {});
  const data = { forgetUndeletable } as unknown as Data;
  const props = { data, problem: null, undeletable: 1 };
  const notice = mount(SyncNotice, { target: document.body, props });
  flushSync();
  expect(document.body.textContent).toContain("This could not be deleted yet");
  expect(document.body.textContent).toContain("locked with another key");
  document.querySelector("button")!.click();
  expect(forgetUndeletable).toHaveBeenCalledOnce();
  await unmount(notice);
});
