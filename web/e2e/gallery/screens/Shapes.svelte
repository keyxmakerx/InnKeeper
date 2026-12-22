<script lang="ts">
  import { onMount } from "svelte";
  import { catalogue, type Entry } from "../../../src/ui/map-things";
  import { themes } from "../../../src/ui/map-themes";
  import Segments from "../../../src/ui/Segments.svelte";
  import { type Solid, solidOn } from "../../../src/ui/solid";
  import ThingPicture from "../../../src/ui/ThingPicture.svelte";

  /** Every thing in every look. Each is made once, out of a few solid shapes. */
  let look = $state<"country" | "city">(location.hash.includes("city") ? "city" : "country");
  let kind = $state<"flat" | "plain" | "rich">(location.hash.includes("rich") ? "rich" : location.hash.includes("plain") ? "plain" : "flat");
  const theme = $derived(themes[look]);
  const shown = $derived(catalogue.filter((one) => one.in.includes(look)));
  const rows = $derived(Array.from({ length: Math.ceil(shown.length / 3) }, (_, row) => shown.slice(row * 3, row * 3 + 3)));
  /** One canvas draws a row of three, because a browser gives a page only a few. */
  let canvas = $state<HTMLCanvasElement>();
  let model: Solid | undefined;
  let broken = $state(false);
  const things = (row: Entry[], at: number) => row.map((one, index) => ({ id: one.id, kind: one.thing === "tall_plant" ? ("trees" as const) : ("other" as const), form: one.id, turn: -0.35, x: (index - 1) * 1.15, y: at * 1.6 }));
  function show() {
    if (!canvas || !model) return;
    const { width, height } = canvas.getBoundingClientRect();
    model.build({ places: [], ways: [], scenery: rows.flatMap(things), rich: kind === "rich", theme }, matchMedia("(prefers-color-scheme: dark)").matches);
    model.draw({ middle: { x: 0, y: ((rows.length - 1) * 1.6) / 2 + 0.35 }, scale: width / 3.8, turn: 0, width, height });
  }
  onMount(() => () => model?.free());
  $effect(() => {
    void [kind, rows, theme];
    if (!canvas) return;
    model ??= solidOn(canvas, show);
    broken = !model;
    show();
  });
</script>

<div class="all">
  <h1>Things for a map</h1>
  <p>Each is made once, from a few solid shapes, and every look is drawn from that. These are the first {catalogue.length}.</p>
  <Segments label="Theme" options={[{ value: "country", label: "Countryside" }, { value: "city", label: "Modern city" }]} bind:value={look} />
  <Segments label="How they are drawn" options={[{ value: "flat", label: "Drawn" }, { value: "plain", label: "3D" }, { value: "rich", label: "Detailed 3D" }]} bind:value={kind} />
  {#if kind === "flat"}
    <ul class="things">
      {#each shown as one (one.id)}
        <li><ThingPicture form={one.id} {theme} />{one.name}</li>
      {/each}
    </ul>
  {:else}
    <canvas bind:this={canvas} style:height="{rows.length * 125 + 60}px" aria-hidden="true"></canvas>
    <p class="names">{shown.map((one) => one.name).join(", ")}</p>
    {#if broken}<p>This browser can’t show it in 3D.</p>{/if}
  {/if}
</div>

<style>
  .all {
    display: grid;
    gap: 12px;
    max-width: 640px;
    padding: 20px 16px 40px;
    margin: 0 auto;
  }
  .things {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 14px 10px;
    font-size: 14px;
    list-style: none;
    text-align: center;
  }
  li {
    display: grid;
    gap: 5px;
  }
  canvas {
    width: 100%;
    border-radius: 14px;
  }
</style>
