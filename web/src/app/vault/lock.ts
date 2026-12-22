const CHANNEL = "innkeeper-vault";

/** The ids of the vaults to lock, or nothing for all of them. */
type Locked = readonly string[] | undefined;

const listeners = new Set<(vaults: Locked) => void>();
let channel: BroadcastChannel | undefined;
let count = 0;

function listen(): BroadcastChannel {
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = ({ data }: MessageEvent<Locked>) => lockThisTab(data);
  }
  return channel;
}

/**
 * Hears about locking in this tab and in every other one. It gets the ids of the
 * vaults that locked, or nothing if all did. Returns how to stop.
 */
export function onLock(listener: (vaults: Locked) => void): () => void {
  listen();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let opened: ((vault: string) => void) | undefined;

/** For `device.ts`: hears about every vault that opens in this tab. */
export function onOpen(listener: (vault: string) => void): void {
  opened = listener;
}

/** Every open vault announces itself, so that none goes without an idle limit. */
export const announceOpen = (vault: string): void => opened?.(vault);

/** Rises with every lock, to notice one that came while something was opening. */
export function lockCount(): number {
  listen();
  return count;
}

export function lockAllTabs(vaults?: readonly string[]): void {
  lockThisTab(vaults);
  // A channel does not hear its own messages.
  listen().postMessage(vaults);
}

function lockThisTab(vaults: Locked): void {
  count += 1;
  for (const listener of [...listeners]) listener(vaults);
}
