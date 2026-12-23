<script lang="ts">
  import type { Kind, Scenery } from "./map";
  import { colourOf, type MapTheme, styleOf } from "./map-themes";
  import { flat, frameOf, recipeFor, recipes } from "./map-things";
  import MapThing from "./MapThing.svelte";

  /** One thing for a map, for choosing it. It stands on the ground of this map, so that a white house shows too. */
  let { kind = "other", form, colour, made, theme }: Pick<Scenery, "form" | "colour" | "made"> & { kind?: Kind; theme: MapTheme } = $props();
  const entry = $derived(made ? undefined : recipeFor({ kind, form }, theme));
  const recipe = $derived(entry && recipes[entry.id]);
  const own = $derived(entry && colourOf(colour));
</script>

<svg viewBox={recipe ? frameOf(recipe) : "-32 -30 64 56"} style={styleOf(theme)} aria-hidden="true">
  {#if recipe}
    <g style={own ? `--m-${entry?.tint}: ${own}` : undefined}>{#each flat(recipe) as { d, colour }, index (index)}<path {d} style:fill={colourOf(colour)} />{/each}</g>
  {:else}
    <MapThing {kind} {form} {colour} {made} tree={theme.tree} house={theme.house} />
  {/if}
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    aspect-ratio: 1.12;
    padding: 6px;
    border-radius: 11px;
    background: var(--under, var(--m-land));
  }
  path {
    stroke: light-dark(var(--m-trunk), #0009);
    stroke-width: 1.2px;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
</style>
