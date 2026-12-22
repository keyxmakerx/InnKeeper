<script lang="ts">
  import { dissolve } from "./motion";
  import { toasts } from "./toasts.svelte.ts";

  let held = $state(false);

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

<div class="place" role="status">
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
        {#if toasts.now.undo}<button type="button" onclick={undo}>Undo</button>{/if}
      </div>
    {/key}
  {/if}
</div>

<style>
  /* Lets presses through to what it covers, apart from its own button. */
  .place {
    position: fixed;
    inset: 14px 16px auto;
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
