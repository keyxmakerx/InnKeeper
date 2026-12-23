import { flushSync, mount, unmount } from "svelte";
import { afterEach, expect, test, vi } from "vitest";
import type { SessionInfo } from "../../../protocol/SessionInfo";
import { ApiFailure, endOtherSessions, endSession } from "../api";
import Devices from "./Devices.svelte";
import type { Names } from "./names.svelte";

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  endSession: vi.fn(async () => {}),
  endOtherSessions: vi.fn(async () => {}),
}));

let stop = () => {};
afterEach(() => {
  stop();
  vi.clearAllMocks();
});

const place = (id: string): SessionInfo => ({ id, current: id === "here", created_at: 0, last_seen_at: 0, trusted: false });
const settle = async () => {
  await new Promise((done) => setTimeout(done));
  flushSync();
};

/** `saved` lets what follows a sign-out come to its end. */
function show() {
  const waiting: (() => void)[] = [];
  const onchange = () => new Promise<void>((done) => void waiting.push(done));
  const names = { of: (id: string) => ({ name: id }) } as unknown as Names;
  const props = { list: ["here", "phone", "tablet"].map(place), names, onchange };
  const page = mount(Devices, { target: document.body, props });
  stop = () => void unmount(page);
  flushSync();
  const press = (name: string) => {
    const buttons = [...document.querySelectorAll("button")];
    buttons.find((one) => (one.getAttribute("aria-label") ?? one.textContent!).trim() === name)!.click();
    flushSync();
  };
  return { press, saved: async () => (waiting.shift()!(), settle()) };
}

test("a press waits for the one before it and is never lost", async () => {
  const { press, saved } = show();
  press("Sign out phone");
  await settle();
  press("Sign out everywhere else");
  press("Sign out everywhere else");
  await settle();
  expect(endOtherSessions).not.toHaveBeenCalled();
  await saved();
  expect(endOtherSessions).toHaveBeenCalledOnce();
  await saved();
  expect(endOtherSessions).toHaveBeenCalledOnce();
  press("Sign out everywhere else");
  await settle();
  expect(endOtherSessions).toHaveBeenCalledTimes(2);
});

test("what failed is still said after the next one went well", async () => {
  vi.mocked(endSession).mockRejectedValueOnce(new ApiFailure("internal"));
  const { press, saved } = show();
  press("Sign out phone");
  press("Sign out tablet");
  await settle();
  await saved();
  expect(endSession).toHaveBeenCalledTimes(2);
  expect(document.querySelector(".notice")).not.toBeNull();
});
