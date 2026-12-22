<script lang="ts">
  import Icon from "./Icon.svelte";

  type Props = {
    /** From the largest to the one that is open. */
    maps: readonly { id: string; name: string }[];
    onpick: (id: string) => void;
  };
  let { maps, onpick }: Props = $props();
  let line = $state<HTMLElement>();
  $effect(() => {
    void maps;
    // The end is what one looks at.
    if (line) line.scrollLeft = line.scrollWidth;
  });
</script>

<!-- Which map lies in which. -->
{#if maps.length > 1}
  <nav aria-label="Where this map lies" bind:this={line}>
    <ol>
      {#each maps as one, index (one.id)}
        <li>
          {#if index < maps.length - 1}<button type="button" onclick={() => onpick(one.id)}>{one.name}</button><Icon name="next" size={14} />
          {:else}<b aria-current="page">{one.name}</b>{/if}
        </li>
      {/each}
    </ol>
  </nav>
{/if}

<style>
  nav {
    overflow-x: auto;
    scrollbar-width: none;
  }
  ol {
    display: flex;
    width: max-content;
  }
  li {
    display: flex;
    align-items: center;
    color: var(--mut);
    white-space: nowrap;
  }
  button,
  b {
    min-height: 44px;
    padding: 0 8px;
    font: 600 17px/44px var(--head);
  }
  button {
    color: var(--mut);
  }
  button:hover {
    color: var(--ink);
    text-decoration: underline;
    text-underline-offset: 4px;
  }
  button:focus-visible {
    outline-offset: -4px;
  }
  b {
    color: var(--ink);
  }
</style>
