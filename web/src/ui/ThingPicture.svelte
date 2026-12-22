<script lang="ts">
  import type { Kind } from "./map";
  import { colourOf, type MapTheme, styleOf } from "./map-themes";
  import { flat, frameOf, recipeFor, recipes } from "./map-things";
  import MapThing from "./MapThing.svelte";

  /** One thing for a map, for choosing it. It stands on the ground of this map, so that a white house shows too. */
  let { kind = "other", form, theme }: { kind?: Kind; form?: string; theme: MapTheme } = $props();
  const recipe = $derived.by(() => {
    const entry = recipeFor({ kind, form }, theme);
    return entry && recipes[entry.id];
  });
</script>

<svg viewBox={recipe ? frameOf(recipe) : "-32 -30 64 56"} style={styleOf(theme)} aria-hidden="true">
  {#if recipe}
    {#each flat(recipe) as { d, colour }, index (index)}<path {d} style:fill={colourOf(colour)} />{/each}
  {:else}
    <MapThing {kind} {form} tree={theme.tree} house={theme.house} />
  {/if}
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    aspect-ratio: 1.12;
    padding: 6px;
    border-radius: 11px;
    background: var(--m-land);
  }
  path {
    stroke: light-dark(var(--m-trunk), #0009);
    stroke-width: 1.2px;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
</style>
