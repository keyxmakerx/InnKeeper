<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import Fold from "../../../ui/Fold.svelte";
  import { lookOf } from "../../../ui/ground";
  import type { MapTheme } from "../../../ui/map-themes";
  import ThingPicture from "../../../ui/ThingPicture.svelte";
  import type { Theirs } from "./others";

  type Props = {
    theirs: readonly Theirs[];
    /** Somebody searched for them, so they show at once. */
    isFound: boolean;
    theme: MapTheme;
    pictures: Readonly<Record<string, string>>;
    /** These show now, so their pictures are wanted. */
    onshow: (theirs: readonly Theirs[]) => void;
    onchoose: (theirs: Theirs) => void;
  };
  /** What a person made for the maps of their other stories. */
  let { theirs, isFound, theme, pictures, onshow, onchoose }: Props = $props();

  const title = "From your other stories";
  const AT_ONCE = 12;
  let open = $state(false);
  let most = $state(AT_ONCE);
  const shown = $derived(open || isFound ? theirs.slice(0, most) : []);
  $effect(() => onshow(shown));
</script>

{#snippet all()}
  <div class="grid">
    {#each shown as one (one.key)}
      <button type="button" onclick={() => onchoose(one)}>
        <ThingPicture {...lookOf(one.own.made, pictures)} {theme} />
        {one.own.name}
        <small>{one.story || "A story without a name"}</small>
      </button>
    {/each}
  </div>
  {#if theirs.length > shown.length}
    <div class="more"><Button small onclick={() => (most += 2 * AT_ONCE)}>More</Button></div>
  {/if}
{/snippet}

{#if isFound}
  <section>
    <h3>{title}</h3>
    {@render all()}
  </section>
{:else}
  <Fold {title} count={theirs.length} bind:open>
    <p>You get a copy, so nothing changes there.</p>
    {@render all()}
  </Fold>
{/if}

<style>
  h3 {
    margin-bottom: 8px;
    font-size: 19px;
  }
  p {
    margin-bottom: 8px;
    color: var(--mut);
    font-size: 15px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(82px, 1fr));
    gap: 8px;
  }
  .grid button {
    display: grid;
    align-content: start;
    justify-items: center;
    gap: 4px;
    min-width: 0;
    padding: 4px 4px 7px;
    border-radius: var(--r);
    font-size: 14px;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
  .grid button:hover {
    background: color-mix(in srgb, var(--acc) 14%, var(--soft));
  }
  small {
    display: -webkit-box;
    overflow: hidden;
    color: var(--mut);
    font-size: 13px;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .more {
    margin-top: 8px;
    text-align: center;
  }
</style>
