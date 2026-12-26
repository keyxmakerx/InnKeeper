<script lang="ts">
  import type { MapSolid } from "../../../protocol/MapSolid";
  import Button from "../../../ui/Button.svelte";
  import IconButton from "../../../ui/IconButton.svelte";
  import { colourOf, type MapTheme } from "../../../ui/map-themes";
  import Segments from "../../../ui/Segments.svelte";
  import Slider from "../../../ui/Slider.svelte";
  import Colours from "../Colours.svelte";
  import {
    added,
    behindFirst,
    boxAround,
    copied,
    dragged,
    drawn,
    frame,
    kinds,
    leaning,
    leant,
    measured,
    MOST,
    nameOf,
    sized,
    type View,
  } from "./build";
  import { seen } from "./making";
  import Shown from "./Shown.svelte";

  type Props = { solids: MapSolid[]; theme: MapTheme; onchange: (solids: MapSolid[]) => void };
  /** Something put together out of simple shapes. */
  let { solids, theme, onchange }: Props = $props();
  const id = $props.id();

  let view = $state<View>("front");
  // One goes on with what lies on top. Of something with many parts nobody knows which that is.
  // svelte-ignore state_referenced_locally
  let picked = $state<number | undefined>(solids.length < 4 ? solids.length - 1 : undefined);
  let colouring = $state(false);
  let sizing = $state(false);
  const one = $derived(picked === undefined ? undefined : solids[picked]);

  // One movement, or one slider, is one step back.
  let before = $state.raw<{ solids: MapSolid[]; of: string }[]>([]);
  function change(next: MapSolid[], of: string = crypto.randomUUID()) {
    if (before.at(-1)?.of !== of) before = [...before.slice(-60), { solids, of }];
    onchange(next);
    settle();
  }
  function undo() {
    const last = before.at(-1);
    if (!last) return;
    before = before.slice(0, -1);
    onchange(last.solids);
    settle();
    if (picked !== undefined && picked >= last.solids.length) picked = last.solids.length - 1;
  }
  const put = (solid: MapSolid, of?: string) =>
    change(solids.map((each, index) => (index === picked ? solid : each)), of);
  function add(solid: MapSolid) {
    const next = [...solids, solid];
    change(next);
    picked = next.length - 1;
  }
  function takeOff() {
    const next = solids.filter((_, index) => index !== picked);
    const before = Math.max(0, picked! - 1);
    change(next);
    picked = next.length ? before : undefined;
  }

  // What the stage shows. It keeps still while something is dragged.

  let stage = $state<SVGSVGElement>();
  let [width, height] = $state([1, 1]);
  type Held = {
    from: DOMPoint;
    solid: MapSolid;
    others: MapSolid[];
    by: "place" | "corner";
    of: string;
  };
  let held = $state.raw<Held>();

  function fitting() {
    const least = 170;
    const { low, high } = solids.length ? boxAround(solids) : { low: [0, 0, 0], high: [0, 0, 0] };
    const [left, right] = view === "side" ? [low[2]!, high[2]!] : [low[0]!, high[0]!];
    const [top, foot] = view === "above" ? [low[2]!, high[2]!] : [-high[1]!, 0];
    const wide = Math.max(least, (right - left) * 1.5, (foot - top) * 1.45);
    return {
      x: (left + right) / 2 - wide / 2,
      y: (top + foot) / 2 - wide * (view === "above" ? 0.5 : 0.48),
      wide,
      box: { low: [left, top], high: [right, view === "above" ? foot : -Infinity] } as const,
    };
  }
  // svelte-ignore state_referenced_locally
  let room = $state.raw(fitting());
  /** Looks from further away or nearer, but only when it has to, or it would jump after each step. */
  function settle() {
    if (held) return;
    const next = fitting();
    const { x, y, wide } = room;
    const { low, high } = next.box;
    const edge = wide * 0.05;
    const isIn = low[0] > x + edge && high[0] < x + wide - edge && low[1] > y + edge && high[1] < y + wide - edge;
    if (!isIn || next.wide < wide * 0.6) room = next;
  }
  /** So much is one pixel. */
  const fine = $derived(room.wide / Math.max(1, Math.min(width, height)));
  const order = $derived(behindFirst(solids, view));
  const around = $derived(one && frame(one, view));
  const isStraight = $derived(!!one && !one.turn.some(Boolean));

  const pointOf = ({ clientX, clientY }: PointerEvent) =>
    new DOMPoint(clientX, clientY).matrixTransform(stage!.getScreenCTM()!.inverse());

  function begin(event: PointerEvent) {
    if (!event.isPrimary || event.button || !(event.target instanceof Element)) return;
    const on = event.target.closest("[data-part]")?.getAttribute("data-part");
    if (!on) return void (picked = undefined);
    if (on !== "corner") picked = Number(on);
    const solid = solids[picked ?? -1];
    if (!solid) return;
    stage!.setPointerCapture(event.pointerId);
    held = {
      from: pointOf(event),
      solid,
      others: solids.filter((_, index) => index !== picked),
      by: on === "corner" ? "corner" : "place",
      of: crypto.randomUUID(),
    };
  }
  function move(event: PointerEvent) {
    if (!held || !event.isPrimary) return;
    const { from, solid, others, by, of } = held;
    const to = pointOf(event);
    const [right, down] = [to.x - from.x, to.y - from.y];
    // A finger is never quite still.
    if (before.at(-1)?.of !== of && Math.hypot(right, down) < 4 * fine) return;
    if (by === "place") return put(dragged(solid, view, right, -down, others), of);
    const { wide, high } = frame(solid, view);
    put(sized(solid, view, wide + 2 * right, high - down * (view === "above" ? 2 : 1)), of);
  }
  function letGo() {
    held = undefined;
    settle();
  }
  function key(event: KeyboardEvent, index: number) {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (event.key === "Enter" || event.key === " ") picked = index;
    else if (event.key === "Delete" || event.key === "Backspace") {
      picked = index;
      takeOff();
    } else if (by) {
      const far = event.shiftKey ? 20 : 5;
      picked = index;
      put(dragged(solids[index]!, view, by[0]! * far, by[1]! * far), `keys ${index} ${view}`);
    } else return;
    event.preventDefault();
  }

  const measures = [
    { label: "Wide", axis: 0 },
    { label: "Tall", axis: 1 },
    { label: "Deep", axis: 2 },
  ] as const;
  /** Thick enough to be seen on a button. */
  const sample = (solid: MapSolid["solid"]) => {
    const one = added(solid);
    return measured(one, 1, Math.max(10, one.size[1]));
  };
  const colourSeen = (colour: string) => colourOf(colour) ?? "var(--m-wall)";
</script>

<div class="line">
  <Segments
    label="From where you look at it"
    options={[
      { value: "front", label: "Front" },
      { value: "side", label: "Side" },
      { value: "above", label: "Above" },
    ]}
    bind:value={() => view, (to) => ((view = to), (room = fitting()))}
  />
  <IconButton icon="undo" label="Undo" disabled={!before.length} onclick={undo} />
</div>

<div class="work">
  <div class="stage" bind:clientWidth={width} bind:clientHeight={height}>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <svg
      bind:this={stage}
      viewBox="{room.x} {room.y} {room.wide} {room.wide}"
      onpointerdown={begin}
      onpointermove={move}
      onpointerup={letGo}
      onpointercancel={letGo}
    >
      {#if view === "above"}
        <path class="middle" d="M-2000 0H2000M0 -2000V2000" />
      {:else}
        <path class="ground" d="M-2000 0H2000V2000H-2000z" />
      {/if}
      {#each order as index (index)}
        {const solid = $derived(solids[index]!)}
        <path class="part" data-part={index} d={drawn(solid, view)} style:fill={colourSeen(solid.colour)} />
      {/each}
      {#if around}
        <rect class="frame" x={around.x} y={around.y} width={around.wide} height={around.high} />
        {#if isStraight}
          <g data-part="corner" transform="translate({around.x + around.wide} {around.y}) scale({fine})">
            <circle class="reach" r="22" /><circle class="corner" r="9" />
          </g>
        {/if}
      {/if}
      <!-- For the keyboard, always in the same order, whatever lies in front. -->
      {#each solids as solid, index (index)}
        {const box = $derived(frame(solid, view))}
        <rect
          class="keys"
          x={box.x}
          y={box.y}
          width={box.wide}
          height={box.high}
          role="button"
          tabindex="0"
          aria-label="{nameOf(solid.solid)}, part {index + 1} of {solids.length}"
          aria-pressed={index === picked}
          aria-describedby="{id}-how"
          onkeydown={(event) => key(event, index)}
          onclick={() => (picked = index)}
        />
      {/each}
    </svg>
    {#if view === "above"}<span class="front" aria-hidden="true">Front</span>{/if}
    {#if !solids.length}<p>Add a shape to begin.</p>{/if}
  </div>
  <Shown look={seen({ solids })} {theme} />
</div>
<p class="unseen" id="{id}-how">Arrow keys move it, and Delete takes it off.</p>

<div class="shapes" role="group" aria-label="Add a shape, {MOST} at most">
  {#each kinds as { solid, label } (solid)}
    <button type="button" disabled={solids.length >= MOST} onclick={() => add(added(solid, one))}>
      <svg viewBox="-50 -72 100 80" aria-hidden="true">
        <path class="part" d={drawn(sample(solid), "front")} style:fill={colourSeen(sample(solid).colour)} />
      </svg>
      {label}
    </button>
  {/each}
</div>

{#if one}
  <div class="one">
    <div class="tools">
      <h3>{nameOf(one.solid)}</h3>
      <button type="button" class="tool" aria-expanded={colouring} onclick={() => ((colouring = !colouring), (sizing = false))}>
        <i style:background={colourSeen(one.colour)}></i>Colour
      </button>
      <Button small icon="settings" aria-expanded={sizing} onclick={() => ((sizing = !sizing), (colouring = false))}>Size</Button>
      <IconButton icon="copy" label="One more of it" disabled={solids.length >= MOST} onclick={() => add(copied(one))} />
      <IconButton icon="remove" label="Take it off" onclick={takeOff} />
    </div>
    {#if colouring}
      <Colours label="Its colour" usual="" {theme} value={one.colour} onchange={(colour) => put({ ...one, colour }, `colour ${picked}`)} />
    {/if}
    {#if sizing}
      <div class="sizes">
        {#each measures as { label, axis } (axis)}
          <Slider {label} min={2} max={200} value={one.size[axis]} oninput={(event) => put(measured(one, axis, Number(event.currentTarget.value)), `size ${axis} ${picked}`)} />
        {/each}
        <Slider
          label={view === "above" ? "Turned" : "Leaning"}
          min={-180}
          max={180}
          step={5}
          format={(degrees) => `${degrees}°`}
          value={leaning(one, view)}
          oninput={(event) => put(leant(one, view, Number(event.currentTarget.value)), `turn ${view} ${picked}`)}
        />
      </div>
    {/if}
  </div>
{:else if solids.length}
  <p class="hint">Tap a part to move it or to give it another colour.</p>
{/if}

<style>
  .line {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .work {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(100px, 27%);
    gap: 10px;
    --along: row;
  }
  .stage {
    position: relative;
    overflow: hidden;
    min-height: 240px;
    border-radius: var(--r);
    background: color-mix(in srgb, var(--m-land) 38%, var(--panel));
  }
  .stage svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    touch-action: none;
  }
  .stage:has(.middle) {
    background: var(--m-land);
  }
  .ground {
    fill: var(--m-land);
  }
  .middle {
    fill: none;
    stroke: var(--m-shore);
    stroke-dasharray: 4 6;
    stroke-width: 1px;
    vector-effect: non-scaling-stroke;
  }
  .part {
    stroke: light-dark(var(--m-trunk), #0009);
    stroke-width: 1.2px;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .stage .part {
    cursor: grab;
  }
  .frame,
  .keys {
    fill: none;
    pointer-events: none;
    vector-effect: non-scaling-stroke;
  }
  .frame {
    stroke: var(--acc);
    stroke-width: 2px;
    stroke-dasharray: 5 4;
  }
  .keys:focus {
    outline: none;
  }
  .keys:focus-visible {
    stroke: var(--ink);
    stroke-width: 3px;
  }
  [data-part="corner"] {
    cursor: nesw-resize;
  }
  .reach {
    fill: #0000;
  }
  .corner {
    fill: var(--acc);
    stroke: var(--panel);
    stroke-width: 2.5px;
  }
  .front {
    position: absolute;
    inset: auto 0 5px;
    color: var(--ink);
    font-size: 13px;
    text-align: center;
    pointer-events: none;
  }
  .stage p {
    position: absolute;
    inset: 40% 12px auto;
    text-align: center;
    pointer-events: none;
  }
  .shapes {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 5px;
  }
  .shapes button {
    display: grid;
    justify-items: center;
    padding: 5px 2px 6px;
    border-radius: var(--r);
    background: var(--soft);
    font-size: 13px;
    line-height: 1.2;
  }
  .shapes button:hover:not(:disabled) {
    background: color-mix(in srgb, var(--acc) 14%, var(--soft));
  }
  .shapes button:disabled {
    opacity: 0.45;
  }
  .shapes svg {
    width: min(100%, 46px);
  }
  .one {
    display: grid;
    gap: 14px;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  h3 {
    flex: 1;
    font-size: 20px;
  }
  .tool {
    display: flex;
    align-items: center;
    gap: 7px;
    min-height: 36px;
    padding: 4px 12px 4px 7px;
    border: 1.5px solid #0000;
    border-radius: var(--r);
    background: var(--knob);
    color: var(--onknob);
    box-shadow: var(--low);
    font-size: 14px;
    font-weight: 600;
  }
  .tool:hover,
  .tool[aria-expanded="true"] {
    background: var(--knob-over);
  }
  i {
    width: 22px;
    height: 22px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r-round);
  }
  .sizes {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 8px 22px;
  }
  .hint {
    color: var(--mut);
    font-size: 15px;
  }
  @media (max-width: 640px) {
    .tool {
      min-height: 44px;
    }
  }
</style>
