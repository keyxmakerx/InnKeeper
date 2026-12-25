<script lang="ts">
  /** What it means, for a screen reader. Leave it out if the button says it already. */
  let { says }: { says?: string } = $props();
</script>

<!-- Soft, so that it is seen by whoever looks and pulls nobody away. It stands still. -->
<span class="dot" aria-hidden="true"></span>
{#if says}<span class="unseen">. {says}</span>{/if}

<style>
  .dot {
    position: absolute;
    top: 8px;
    right: 8px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--brass);
    opacity: 0.85;
  }
</style>
