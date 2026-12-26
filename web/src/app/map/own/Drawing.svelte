<script lang="ts">
  import type { MapPoint } from "../../../protocol/MapPoint";
  import { colourOf, type MapTheme } from "../../../ui/map-themes";
  import Icon from "../../../ui/Icon.svelte";
  import Segments from "../../../ui/Segments.svelte";
  import Slider from "../../../ui/Slider.svelte";
  import Colours from "../Colours.svelte";
  import { cornersOf, type Outline, seen, starts } from "./making";
  import Shown from "./Shown.svelte";

  type Props = { outline: Outline; theme: MapTheme; onchange: (outline: Outline) => void };
  /** Something cut out along the line that a finger draws. */
  let { outline, theme, onchange }: Props = $props();
  const id = $props.id();

  const LARGE = 4095;
  let sheet: SVGSVGElement;
  let line = $state.raw<MapPoint[]>();
  let isLost = $state(false);

  function pointOf(event: PointerEvent): MapPoint {
    const { left, top, width } = sheet.getBoundingClientRect();
    const near = (value: number) => Math.round(Math.max(0, Math.min(1, value / width)) * LARGE);
    return [near(event.clientX - left), near(event.clientY - top)];
  }
  function begin(event: PointerEvent) {
    if (!event.isPrimary || event.button) return;
    sheet.setPointerCapture(event.pointerId);
    line = [pointOf(event)];
    isLost = false;
  }
  function move(event: PointerEvent) {
    if (!line || !event.isPrimary) return;
    // A quick finger passes many points between two pictures of the screen.
    const all = event.getCoalescedEvents?.() ?? [];
    const next = [...line];
    for (const point of (all.length ? all : [event]).map(pointOf)) {
      const [x, y] = next.at(-1)!;
      if (Math.hypot(point[0] - x, point[1] - y) > 24) next.push(point);
    }
    line = next;
  }
  function end(event: PointerEvent) {
    if (!line || !event.isPrimary) return;
    const points = cornersOf(line);
    line = undefined;
    // What was there stays if this was only a tap.
    if (points) onchange({ ...outline, points });
    else isLost = true;
  }

  const path = (points: readonly MapPoint[]) => `M${points.map(([x, y]) => `${x} ${y}`).join("L")}`;
  const fill = $derived(colourOf(outline.colour) ?? "var(--m-wall)");
</script>

<div class="work">
  <div>
    <div class="over">
    <svg
      bind:this={sheet}
      class="sheet"
      viewBox="0 0 {LARGE} {LARGE}"
      role="img"
      aria-label={outline.points.length ? "Your drawing" : "An empty sheet"}
      aria-describedby="{id}-how"
      onpointerdown={begin}
      onpointermove={move}
      onpointerup={end}
      onpointercancel={() => (line = undefined)}
    >
      {#if outline.points.length}
        <path class={["cut", { old: line }]} d="{path(outline.points)}z" style:fill />
      {/if}
      {#if line}<path class="line" d={path(line)} />{/if}
    </svg>
    {#if !outline.points.length && !line}<span aria-hidden="true"><Icon name="edit" size={26} />Draw here</span>{/if}
    </div>
    <p id="{id}-how" role="status">
      {isLost
        ? "That was too small. Draw all the way around, and lift only then."
        : "Draw around it in one line. Another line takes its place."}
    </p>
  </div>
  <Shown look={seen({ outline })} {theme} />
</div>
<div class="starts" role="group" aria-label="Begin with one of these">
  {#each starts as { name, points } (name)}
    <button type="button" aria-label={name} title={name} onclick={() => onchange({ ...outline, points: [...points] })}>
      <svg viewBox="0 0 {LARGE} {LARGE}" aria-hidden="true"><path class="cut" d="{path(points)}z" style:fill /></svg>
    </button>
  {/each}
</div>
<Segments
  label="How it is put there"
  options={[
    { value: "up", label: "Stands up" },
    { value: "flat", label: "Lies on the ground" },
  ]}
  bind:value={() => (outline.upright ? "up" : "flat"), (value) => onchange({ ...outline, upright: value === "up" })}
/>
<Colours label="Colour" usual="Plain" {theme} value={outline.colour} onchange={(colour) => onchange({ ...outline, colour })} />
<Slider
  label="How thick in 3D"
  min={1}
  max={100}
  value={outline.thick}
  oninput={(event) => onchange({ ...outline, thick: Number(event.currentTarget.value) })}
/>

<style>
  .work {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(100px, 27%);
    gap: 10px;
    --along: row;
  }
  .sheet {
    display: block;
    width: 100%;
    aspect-ratio: 1;
    border-radius: var(--r);
    background: var(--m-land);
    cursor: crosshair;
    touch-action: none;
  }
  .over {
    position: relative;
  }
  .over span {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 6px;
    color: var(--ink);
    pointer-events: none;
  }
  .cut {
    stroke: light-dark(#fffc, #0009);
    stroke-width: 2px;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .old {
    opacity: 0.3;
  }
  .line {
    fill: none;
    stroke: var(--m-trunk);
    stroke-width: 4px;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  p {
    padding-top: 6px;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.35;
  }
  .starts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  button {
    width: 52px;
    padding: 5px;
    border-radius: var(--r);
    background: var(--m-land);
  }
  button:hover {
    outline: 2px solid var(--edge);
  }
  button svg {
    display: block;
    width: 100%;
  }
  .work + .starts {
    margin-top: -4px;
  }
</style>
