<script lang="ts">
  import Icon from "./Icon.svelte";

  /** `waiting`: a change is on this device and the server has not got it yet. */
  let { waiting = false }: { waiting?: boolean } = $props();

  // A moment's wait is normal and no reason to worry anyone.
  const PATIENCE = 4000;
  let late = $state(false);

  $effect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => (late = true), PATIENCE);
    return () => {
      clearTimeout(timer);
      late = false;
    };
  });
</script>

<!-- Only the late words are read aloud by themselves, not every "Saving" and "Saved". -->
<span class={["saved", { late, waiting }]}>
  {#if late}<Icon name="computer" size={14} />
  {:else if waiting}Saving…
  {:else}<Icon name="done" size={14} />Saved{/if}
  <span role="status">{late ? "Kept on this device until the server answers" : ""}</span>
</span>

<style>
  .saved {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--ok);
    font-size: 13px;
    font-weight: 600;
  }
  .waiting {
    color: var(--mut);
  }
  .late {
    color: var(--gold);
  }
  [role]:empty {
    margin-left: -5px; /* takes back the gap */
  }
</style>
