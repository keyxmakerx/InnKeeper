<script lang="ts">
  import type { Kind, Scenery } from "./map";
  import { colourOf, type MapTheme, styleOf } from "./map-themes";
  import { flat, frameOf, recipeFor, recipes } from "./map-things";
  import MapThing from "./MapThing.svelte";

  /** One thing for a map, for choosing it. It stands on the ground of this map, so that a white house shows too. */
  let { kind = "other", form, colour, made, theme }: Pick<Scenery, "form" | "colour" | "made"> & { kind?: Kind; theme: MapTheme } = $props();
  const entry = $derived(made ? undefined : recipeFor({ kind, form }, theme));
  const recipe = $derived(made && "solids" in made ? made.solids : entry && recipes[entry.id]);
  const tall = $derived(made && "solids" in made ? (made.tall ?? 1) : 1);
  const own = $derived(entry && colourOf(colour));
</script>

<svg viewBox={recipe?.length ? frameOf(recipe, tall) : "-32 -30 64 56"} style={styleOf(theme)} aria-hidden="true">
  {#if recipe}
    <g transform={tall === 1 ? undefined : `scale(1 ${tall})`} style={own ? `--m-${entry?.tint}: ${own}` : undefined}>{#each flat(recipe) as { d, colour }, index (index)}<path {d} style:fill={colourOf(colour) ?? "var(--m-wall)"} />{/each}</g>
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
    border-radius: var(--r);
    background: var(--under, var(--m-land));
  }
  path {
    stroke: light-dark(var(--m-trunk), #0009);
    stroke-width: 1.2px;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
</style>
