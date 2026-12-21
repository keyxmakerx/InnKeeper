export type Toast = { id: number; text: string; undo?: () => void };

let count = 0;

export const toasts = $state<{ now: Toast | undefined }>({ now: undefined });

/**
 * Says briefly that something was done, in place of the last one. Never the
 * only place for anything the person must read. Needs one `Toasts` on the page.
 */
export function toast(text: string, undo?: () => void): void {
  toasts.now = { id: ++count, text, undo };
}
