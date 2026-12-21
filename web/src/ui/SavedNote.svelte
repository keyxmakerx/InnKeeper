<script lang="ts">
  import Icon from "./Icon.svelte";

  /** `waiting`: a change is on this device and the server has not got it yet. */
  let { waiting = false }: { waiting?: boolean } = $props();

  // A moment's wait is normal and not worth a word.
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

<span class={{ late }} role="status">
  {#if late}<Icon name="computer" size={14} />Kept on this device until the server answers
  {:else}<Icon name="done" size={14} />Saved{/if}
</span>

<style>
  span {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--ok);
    font-size: 13px;
    font-weight: 600;
  }
  .late {
    color: var(--gold);
  }
</style>
