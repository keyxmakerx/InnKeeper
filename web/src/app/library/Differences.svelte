<script lang="ts">
  import Shown from "../characters/Shown.svelte";
  import type { Difference } from "./lines";

  let { all }: { all: readonly Difference[] } = $props();
</script>

<ul>
  {#each all as { key, part, label, before, now, picture } (key)}
    <li>
      <h4><Shown text="{part}: {label}" /></h4>
      {#if picture}<p>Another picture.</p>
      {:else}
        {#if before !== undefined}
          <p class="before"><span>{now === undefined ? "Goes" : "Was"}</span> <Shown text={before} /></p>
        {/if}
        {#if now !== undefined}
          <p><span>{before === undefined ? "New" : "Becomes"}</span> <Shown text={now} /></p>
        {/if}
      {/if}
    </li>
  {/each}
</ul>

<style>
  ul {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  h4,
  p {
    margin: 0 0 4px;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  h4 {
    font-size: 16px;
  }
  .before {
    color: var(--mut);
  }
  span {
    display: inline-block;
    min-width: 66px;
    font-weight: 700;
  }
</style>
