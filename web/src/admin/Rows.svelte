<script lang="ts" generics="Item extends { id: string }">
  import type { Snippet } from "svelte";

  type Props = {
    /** Read aloud, such as "Open invites". */
    label: string;
    items: readonly Item[];
    row: Snippet<[Item]>;
  };

  let { label, items, row }: Props = $props();
</script>

<!-- Lines with something to read at the start and to press at the end. -->
<ul aria-label={label}>
  {#each items as item (item.id)}<li>{@render row(item)}</li>{/each}
</ul>

<style>
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 16px;
    min-height: 44px;
    padding: 8px 0;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  li:last-child {
    border-bottom: 1px solid var(--line);
  }
  li > :global(:first-child) {
    overflow-wrap: anywhere;
  }
  li :global(.when) {
    margin-left: auto;
    color: var(--mut);
  }
  @media (max-width: 640px) {
    li:has(:global(.when)) > :global(:first-child) {
      flex-basis: 100%;
    }
    /* It wraps in itself, so that a longer one leaves the button beside it. */
    li :global(.when) {
      flex: 1 1 140px;
      margin: 0;
    }
  }
</style>
