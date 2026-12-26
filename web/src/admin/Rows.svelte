<script lang="ts" generics="Item extends { id: string }">
  import type { Snippet } from "svelte";
  import Icon from "../ui/Icon.svelte";
  import type { IconName } from "../ui/icons";

  type Props = {
    /** Read aloud, such as "Open invites". */
    label: string;
    items: readonly Item[];
    icon?: IconName;
    /** What it is first, then how it stands with the class `when`, then what to press. */
    row: Snippet<[Item]>;
    /** Makes the whole line lead somewhere. Then `row` has nothing to press. */
    onopen?: (item: Item) => void;
    /** Read aloud before such a line, such as "Manage". */
    verb?: string;
  };

  let { label, items, icon, row, onopen, verb }: Props = $props();
</script>

{#snippet line(item: Item)}
  {#if icon}<span class="icon"><Icon name={icon} size={20} /></span>{/if}
  {@render row(item)}
{/snippet}

<!-- Lines with something to read at the start and to press at the end. -->
<ul aria-label={label} class={{ icons: icon }}>
  {#each items as item (item.id)}
    <li>
      {#if onopen}
        <button type="button" class="line" onclick={() => onopen(item)}>
          <span class="unseen">{verb}</span>
          {@render line(item)}
          <span class="arrow"><Icon name="next" /></span>
        </button>
      {:else}
        <div class="line">{@render line(item)}</div>
      {/if}
    </li>
  {/each}
</ul>

<style>
  li {
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .line {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-auto-columns: auto;
    align-items: center;
    column-gap: 10px;
    width: 100%;
    min-height: 56px;
    padding: 9px 4px;
    color: inherit;
    text-align: left;
  }
  .icons .line {
    grid-template-columns: 24px minmax(0, 1fr);
  }
  /* Whatever is there to press stands at the end, over both lines. */
  .line > :global(*) {
    grid-row: 1 / span 2;
  }
  .line > :global(span:not(.icon, .arrow, .unseen, .when)) {
    grid-column: 1;
    font: 600 var(--label-size) / 1.35 var(--knob-font);
    overflow-wrap: anywhere;
  }
  .line:has(:global(.when)) > :global(span:not(.icon, .arrow, .unseen, .when)) {
    grid-row: 1;
  }
  .line > :global(.when) {
    grid-row: 2;
    grid-column: 1;
    color: var(--mut);
    font-size: 13.5px;
    line-height: 1.4;
  }
  .icons .line > :global(span:not(.icon, .arrow, .unseen)) {
    grid-column: 2;
  }
  /* A list inside a line, such as several shares of one sender. */
  .line > :global(ul) {
    grid-row: 3;
    grid-column: 1 / -1;
  }
  .icon,
  .arrow {
    display: grid;
    color: var(--mut);
  }
  button:hover > :global(span:not(.icon, .arrow, .unseen, .when)) {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
</style>
