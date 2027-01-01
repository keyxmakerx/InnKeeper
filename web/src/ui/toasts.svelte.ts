export type Toast = { id: number; text: string; undo?: () => void; label?: string };

let count = 0;

export const toasts = $state<{ now: Toast | undefined }>({ now: undefined });

/**
 * Says briefly that something was done, in place of the last one. It can offer one thing to
 * press, which is Undo unless it is called something else. Never the
 * only place for anything the person must read. Needs one `Toasts` on the page.
 */
export function toast(text: string, undo?: () => void, label = "Undo"): void {
  toasts.now = { id: ++count, text, undo, label };
}
