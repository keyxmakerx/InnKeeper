<script lang="ts">
  import type { Scenery } from "../../../ui/map";
  import type { MapTheme } from "../../../ui/map-themes";
  import MapThing from "../../../ui/MapThing.svelte";
  import { boxAround } from "./build";
  import Turning from "./Turning.svelte";

  type Props = { look: Partial<Scenery>; theme: MapTheme };
  /** How it will look on both kinds of map. */
  let { look, theme }: Props = $props();
  let flatOnly = $state(false);

  const size = $derived(look.size ?? 1);
  /** How wide and how high the drawing is, in its own measure. */
  const room = $derived.by(() => {
    const { made } = look;
    if (made && "solids" in made) {
      if (!made.solids.length) return { wide: 44, high: 44 };
      const { low, high } = boxAround(made.solids);
      return { wide: Math.max(-low[0], high[0]) * 0.76, high: high[1] * 0.38 * (made.tall ?? 1) };
    }
    if (made && "outline" in made) {
      const [xs, ys] = [made.outline.map(({ x }) => x), made.outline.map(({ y }) => y)];
      return { wide: 2 * 0.38 * Math.max(20, ...xs), high: -0.38 * Math.min(-20, ...ys) };
    }
    return { wide: 44, high: made ? 44 : 36 };
  });
  const view = $derived.by(() => {
    const [wide, high] = [room.wide * size, room.high * size];
    const all = 16 + Math.max(wide, high) * 1.06;
    // It stands on 15 below its middle.
    return [-all / 2, 15 * size - high / 2 - all / 2, all, all].join(" ");
  });
  const isPicture = $derived(!!look.made && "src" in look.made);
</script>

<div class="shown">
  <figure>
    <svg viewBox={view} aria-hidden="true">
      <g transform="scale({size})">
        <MapThing kind={look.kind ?? "other"} form={look.form} colour={look.colour} made={look.made} tree={theme.tree} house={theme.house} />
      </g>
    </svg>
    <figcaption>On the map</figcaption>
  </figure>
  <!-- A picture looks the same there. -->
  {#if !flatOnly && !isPicture}
    <figure>
      <Turning {look} {theme} onflat={() => (flatOnly = true)} />
      <figcaption>In 3D</figcaption>
    </figure>
  {/if}
</div>

<style>
  .shown {
    display: grid;
    grid-auto-columns: minmax(0, 1fr);
    grid-auto-flow: var(--along, column);
    align-content: start;
    gap: 10px;
  }
  figure {
    min-width: 0;
    margin: 0;
  }
  svg {
    display: block;
    width: 100%;
    aspect-ratio: 1;
    border-radius: var(--r);
    background: var(--m-land);
  }
  figcaption {
    padding-top: 3px;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.3;
    text-align: center;
  }
</style>
