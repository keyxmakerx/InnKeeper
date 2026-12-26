<script lang="ts">
  import Icon from "./Icon.svelte";

  let { note }: { note?: string } = $props();
</script>

<strong><Icon name="lamp" size={26} /><span>InnKeeper{#if note}<small>{note}</small>{/if}</span></strong>

<style>
  strong {
    display: flex;
    align-items: center;
    gap: 9px;
    color: var(--brand, var(--acc));
    font: 700 22px/1.2 var(--head);
  }
  small {
    margin-left: 8px;
    color: var(--mut);
    font: 600 14px var(--ui);
  }
</style>
