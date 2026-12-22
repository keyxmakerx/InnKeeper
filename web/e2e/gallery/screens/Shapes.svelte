<script lang="ts">
  import { onMount } from "svelte";
  import MapThing from "../../../src/ui/MapThing.svelte";
  import { flat, recipes } from "../../../src/ui/map-things";
  import { styleOf, themes } from "../../../src/ui/map-themes";
  import { type Solid, solidOn } from "../../../src/ui/solid";

  /** The same three things in every look, side by side. */
  const theme = themes.country;
  const things = [{ id: "a", kind: "trees", x: -1.1, y: 0 }, { id: "h", kind: "house", x: 0, y: 0 }, { id: "l", kind: "lamp", x: 1.1, y: 0 }] as const;
  let solids = $state<HTMLCanvasElement[]>([]);
  let broken = $state(false);
  onMount(() => {
    const made: Solid[] = [];
    const show = () => made.forEach((one, rich) => {
      const { width, height } = solids[rich]!.getBoundingClientRect();
      one.build({ places: [], ways: [], scenery: things, rich: !!rich, theme }, matchMedia("(prefers-color-scheme: dark)").matches);
      one.draw({ middle: { x: 0, y: 0 }, scale: width / 3.5, turn: 0, width, height });
    });
    for (const canvas of solids) {
      const one = solidOn(canvas, show);
      if (one) made.push(one);
      else broken = true;
    }
    show();
    return () => made.forEach((one) => one.free());
  });
</script>

<main style={styleOf(theme)}>
  <h1>One thing, every look</h1>
  <p>Each is made once, out of a few solid shapes. The map draws it flat, plain or detailed from that.</p>
  <h2>2D, from its shapes</h2>
  <div class="row">
    {#each [["Tree", recipes.leafy], ["House", recipes.house], ["Street lamp", recipes.lamp]] as const as [name, recipe] (name)}
      <figure><svg viewBox="-80 -160 160 180" aria-hidden="true">{#each flat(recipe) as { d, colour }, index (index)}<path {d} style:fill="var(--m-{colour})" />{/each}</svg><figcaption>{name}</figcaption></figure>
    {/each}
  </div>
  <h2>2D, drawn by hand</h2>
  <div class="row">
    {#each ["trees", "house"] as const as kind (kind)}<figure><svg viewBox="-32 -32 64 56" aria-hidden="true"><MapThing {kind} /></svg></figure>{/each}
  </div>
  <h2>Plain 3D</h2>
  <canvas bind:this={solids[0]}></canvas>
  <h2>Detailed 3D</h2>
  <canvas bind:this={solids[1]}></canvas>
  {#if broken}<p>This browser can’t show it in 3D.</p>{/if}
</main>

<style>
  main {
    display: grid;
    gap: 10px;
    max-width: 640px;
    padding: 20px 16px 40px;
    margin: 0 auto;
  }
  h2 {
    margin-top: 10px;
    font-size: 18px;
  }
  .row {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    padding: 12px;
    background: var(--m-land);
    border-radius: 12px;
  }
  figure {
    margin: 0;
    text-align: center;
  }
  figcaption {
    font-size: 14px;
  }
  svg {
    width: 100%;
  }
  figure > svg > path {
    stroke: light-dark(#fffc, #0009);
    stroke-width: 4px;
    stroke-linejoin: round;
    paint-order: stroke;
  }
  canvas {
    width: 100%;
    height: 170px;
    border-radius: 12px;
  }
</style>
