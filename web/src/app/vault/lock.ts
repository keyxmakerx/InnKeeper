const CHANNEL = "innkeeper-vault";
const listeners = new Set<() => void>();
let channel: BroadcastChannel | undefined;
let count = 0;

function listen(): void {
  if (channel) return;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = lockThisTab;
}

/** Hears about locking in this tab and in every other one. Returns how to stop. */
export function onLock(listener: () => void): () => void {
  listen();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Rises with every lock, to notice one that came while something was opening. */
export function lockCount(): number {
  listen();
  return count;
}

export function lockAllTabs(): void {
  lockThisTab();
  // A channel does not hear its own messages, but this one is a second channel,
  // so this tab's listeners may run twice. Locking twice is harmless.
  const sender = new BroadcastChannel(CHANNEL);
  sender.postMessage("lock");
  sender.close();
}

function lockThisTab(): void {
  count += 1;
  for (const listener of [...listeners]) listener();
}
