import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stayAwake } from "./awake";

const release = vi.fn(async () => {});
const request = vi.fn(async () => ({ release }) as unknown as WakeLockSentinel);
const settle = () => vi.advanceTimersByTimeAsync(0);
const look = (hidden: boolean) => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { wakeLock: { request } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  request.mockClear();
  release.mockClear();
});

test("the screen stays lit until the end, and again after the page was away", async () => {
  const end = stayAwake();
  await settle();
  expect(request).toHaveBeenCalledExactlyOnceWith("screen");
  look(true);
  expect(request).toHaveBeenCalledTimes(1);
  look(false);
  expect(request).toHaveBeenCalledTimes(2);
  await settle();
  end();
  expect(release).toHaveBeenCalledTimes(1);
  look(false);
  expect(request).toHaveBeenCalledTimes(2);
});

test("a yes that comes too late, and an answer that never ends, leave nothing lit", async () => {
  stayAwake()();
  await settle();
  expect(release).toHaveBeenCalledTimes(1);
  stayAwake();
  await settle();
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(release).toHaveBeenCalledTimes(2);
});

test("a browser that cannot or will not is no problem", async () => {
  request.mockRejectedValueOnce(new DOMException("Low battery", "NotAllowedError"));
  stayAwake()();
  vi.stubGlobal("navigator", {});
  stayAwake()();
  await settle();
});
