<script lang="ts">
  // A button and not a link, so the address stays free for the app's own pages.
  let { to }: { to: () => HTMLElement } = $props();
</script>

<button type="button" onclick={() => to().focus()}>Skip to the page</button>

<style>
  button {
    position: absolute;
    top: 8px;
    left: 8px;
    z-index: 5;
    min-height: 44px;
    padding: 0 18px;
    border-radius: var(--r);
    background: var(--ink);
    color: var(--bg);
    font-weight: 700;
  }
  button:not(:focus) {
    clip-path: inset(50%);
    pointer-events: none;
  }
</style>
