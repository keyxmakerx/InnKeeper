<script lang="ts">
  import { showsEverything } from "../../engine";
  import Differing from "../../ui/Differing.svelte";
  import Shown from "../characters/Shown.svelte";
  import type { Difference } from "./lines";

  let { all }: { all: readonly Difference[] } = $props();
</script>

<ul>
  {#each all as { key, part, label, before, now, picture, drawing } (key)}
    <li>
      <h4><Shown text="{part}: {label}" /></h4>
      {#if picture}<p>Another picture.</p>
      {:else if drawing}<p>Drawn differently.</p>
      {:else if before !== undefined && now !== undefined}
        <!-- Anything that nobody can see is named. -->
        {#if showsEverything(before) && showsEverything(now)}
          <p><Differing {before} {now} /></p>
        {:else}
          <p class="before"><span>Was</span> <Shown text={before} /></p>
          <p><span>Becomes</span> <Shown text={now} /></p>
        {/if}
      {:else if now !== undefined}<p><span>New</span> <Shown text={now} /></p>
      {:else}<p class="before"><span>Gone</span> <Shown text={before ?? ""} /></p>{/if}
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
    margin-right: 6px;
    font-weight: 700;
  }
</style>
