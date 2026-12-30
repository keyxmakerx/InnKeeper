<script lang="ts">
  import IconButton from "./IconButton.svelte";

  type Props = {
    /** Undefined while it is not marked. Empty when it is, without a reason. */
    reason: string | undefined;
    reasons: readonly { value: string; label: string }[];
    onchange: (reason: string | undefined) => void;
  };

  let { reason, reasons, onchange }: Props = $props();
  const marked = $derived(reason !== undefined);
</script>

<!-- Marks a message as worth remembering. Saying why is up to the person. -->
<IconButton
  icon="pin"
  label="Worth remembering"
  size={21}
  pressed={marked}
  onclick={() => onchange(marked ? undefined : "")}
/>
{#if marked}
  <div role="group" aria-label="Why, if you like">
    {#each reasons as one (one.value)}
      <button
        type="button"
        aria-pressed={one.value === reason}
        onclick={() => onchange(one.value === reason ? "" : one.value)}>{one.label}</button
      >
    {/each}
  </div>
{/if}

<style>
  div {
    display: flex;
    flex: 1 0 100%;
    flex-wrap: wrap;
    gap: 6px;
    order: 1;
    padding: 4px 9px 8px;
  }
  button {
    min-height: 32px;
    padding: 0 10px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    font-size: 14px;
    line-height: 1.3;
  }
  button:hover {
    background: var(--soft);
  }
  button[aria-pressed="true"] {
    border-color: var(--mark);
    background: var(--mark);
    color: var(--onmark);
    font-weight: 600;
  }
  @media (max-width: 640px) {
    button {
      min-height: 44px;
    }
  }
</style>
