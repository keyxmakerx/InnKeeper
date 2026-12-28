/** An answer takes about a minute. If one hangs, the phone may go to sleep all the same. */
const LONGEST = 5 * 60_000;

/**
 * Keeps the screen lit while the AI writes, because a phone that goes dark drops the
 * connection. Ends with the function it gives. A browser that cannot do it, or will not
 * because the battery is low, just goes dark as always.
 */
export function stayAwake(): () => void {
  let lock: WakeLockSentinel | undefined;
  let isOver = false;
  const ask = async () => {
    if (isOver || document.hidden) return;
    try {
      const got = await navigator.wakeLock.request("screen");
      // It can take a moment, and may not be needed by then.
      if (isOver) await got.release();
      else lock = got;
    } catch {
      // Nothing to tell the person.
    }
  };
  // The browser lets go of it whenever the page is out of sight.
  document.addEventListener("visibilitychange", ask);
  const end = () => {
    isOver = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", ask);
    void lock?.release().catch(() => {});
    lock = undefined;
  };
  const timer = setTimeout(end, LONGEST);
  void ask();
  return end;
}
