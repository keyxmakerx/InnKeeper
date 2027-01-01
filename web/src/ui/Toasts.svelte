<script lang="ts">
  import { dissolve } from "./motion";
  import { toasts } from "./toasts.svelte.ts";

  let held = $state(false);
  let place: HTMLElement | undefined;
  let leaving: MutationObserver | undefined;

  // An open window makes everything outside of it unreachable, so what is said
  // while one is open is said inside it, and stays when that window closes.
  function stand(home: Element) {
    if (!place) return;
    const open = [...document.querySelectorAll("dialog[open]")].at(-1);
    const into = open ?? home;
    if (place.parentElement !== into) into.append(place);
    // Above the window's edge, and above whatever opened before.
    if (place.matches(":popover-open")) place.hidePopover();
    place.showPopover?.();
    if (open) leaving?.observe(document.body, { subtree: true, childList: true, attributeFilter: ["open"] });
    else leaving?.disconnect();
  }

  function lasting(node: HTMLElement) {
    place = node;
    const home = node.parentElement!;
    // A window can also be gone at once with what it stood in, and take this with it.
    leaving = new MutationObserver(() => {
      if (!node.closest("dialog[open]") || !node.isConnected) stand(home);
    });
    $effect.pre(() => {
      if (toasts.now) stand(home);
    });
    return () => {
      leaving?.disconnect();
      place = undefined;
    };
  }

  // Longer when there is something to press. It waits while pointed at or focused.
  $effect(() => {
    const now = toasts.now;
    if (!now || held) return;
    const timer = setTimeout(() => (toasts.now = undefined), now.undo ? 10_000 : 5_000);
    return () => clearTimeout(timer);
  });

  function undo() {
    const now = toasts.now;
    toasts.now = undefined;
    held = false;
    now?.undo?.();
  }
</script>

<div class="place" role="status" popover="manual" {@attach lasting}>
  {#if toasts.now}
    {#key toasts.now.id}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="toast"
        out:dissolve
        onpointerenter={() => (held = true)}
        onpointerleave={() => (held = false)}
        onfocusin={() => (held = true)}
        onfocusout={() => (held = false)}
      >
        {toasts.now.text}
        {#if toasts.now.undo}<button type="button" onclick={undo}>{toasts.now.label ?? "Undo"}</button>{/if}
      </div>
    {/key}
  {/if}
</div>

<style>
  /* Lets presses through to what it covers, apart from its own button. */
  .place {
    position: fixed;
    inset: 14px 16px auto;
    width: auto;
    height: auto;
    margin: 0;
    padding: 0;
    overflow: visible;
    border: 0;
    background: none;
    z-index: 9;
    display: grid;
    justify-items: center;
    pointer-events: none;
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 14px;
    min-height: 44px;
    padding: 4px 16px;
    border-radius: var(--r);
    background: var(--ink);
    color: var(--bg);
    font-weight: 600;
    box-shadow: var(--high);
    animation: drop 0.32s var(--ease);
  }
  button {
    min-height: 36px;
    font-weight: 700;
    text-decoration: underline;
    pointer-events: auto;
  }
  button:focus-visible {
    outline-color: currentColor;
  }
  @keyframes drop {
    from {
      opacity: 0;
      translate: 0 -12px;
    }
  }
  @media (max-width: 640px) {
    .place {
      inset: auto 12px 122px;
    }
  }
</style>
