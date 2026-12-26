<script lang="ts">
  import { outlines, type Room, type Spot, walled, walls } from "./map";
  import { colourOf, paintOf } from "./map-themes";

  type Props = {
    /** Of the floor that is looked at. */
    rooms: readonly Room[];
    /** Of the floor below it. Shows faintly where this one has nothing. */
    below?: readonly Room[];
    px: (spot: Spot) => Spot;
    scale: number;
    proposed?: Readonly<Record<string, "new" | "moved" | "gone">>;
    picked?: string;
  };
  let { rooms, below = [], px, scale, proposed = {}, picked }: Props = $props();
  const line = (spots: readonly Spot[]) => spots.map((spot, index) => { const { x, y } = px(spot); return `${index ? "L" : "M"}${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`; }).join("");
  const edge = (room: Room) => outlines(room).map((one) => line(one) + (room.line === undefined ? "z" : one.length === 1 ? "h.1" : "")).join("");
  const whole = $derived(rooms.filter(walled));
  /** Ground that lies below everything, and what stands on the floors of rooms. */
  const first = $derived(rooms.findIndex(walled));
  const under = $derived(rooms.filter((one, index) => !walled(one) && (first < 0 || index < first)));
  const parts = $derived(rooms.filter((one, index) => !walled(one) && first >= 0 && index > first));
  // Many of them would cost an older phone too much.
  const soft = $derived(rooms.length < 40);
  const fill = ({ ground, colour }: Room) =>
    colourOf(colour) ?? (ground === "building" ? "var(--m-roof)" : ground === "wall" ? "var(--m-stone)" : ground === "rise" ? "var(--m-hill)" : ground === "ground" || ground === "colour" || !ground ? "var(--m-land)" : paintOf({ ground }));
</script>

<!-- Inside a building, as a part of the drawn `StoryMap`. -->
{#snippet ground(one: Room)}
  {#if one.high !== undefined && !one.ground}<path class={["part", one.high > 0 ? "up" : "sunk", proposed[one.id]]} d={edge(one)} style:--high={Math.abs(one.high)} />
  {:else if one.line !== undefined}<path class={["line", one.ground, proposed[one.id]]} d={edge(one)} style:stroke={fill(one)} stroke-width={Math.max(3, one.line * scale)} />
  {:else}<path class={["ground", one.ground, { soft: soft && one.ground !== "building", up: one.high! > 0, sunk: one.high! < 0 }, proposed[one.id]]} d={edge(one)} style:fill={fill(one)} style:--high={Math.abs(one.high ?? 0)} />
    {#if one.ground === "building" && one.edges?.[0]?.length === 4}
      <!-- A roof with two sides, or it would look like a rug. -->
      {const [a, b] = $derived([px({ x: one.x, y: one.y + one.deep / 2 }), px({ x: one.x + one.wide, y: one.y + one.deep })])}
      <path class={["ridge", proposed[one.id]]} d="M{a.x} {a.y}H{b.x}V{b.y}H{a.x}z" />
    {/if}{/if}
{/snippet}

<g class="mist">{#each whole as one (one.id)}<path d={edge(one)} />{/each}</g>
<g class="below">{#each below.filter(walled) as one (one.id)}<path d={edge(one)} />{/each}</g>
{#each under as one (one.id)}{@render ground(one)}{/each}
{#each whole as one (one.id)}<path class={["floor", proposed[one.id], { hall: !one.place }]} d={edge(one)} style:fill={colourOf(one.colour)} />{/each}
{#each parts as one (one.id)}{@render ground(one)}{/each}
<g class="walls">
  {#each whole as one (one.id)}
    {#each walls(one) as [a, b], index (index)}
      {const [p, q] = $derived([px(a), px(b)])}
      <path class={proposed[one.id]} d="M{p.x} {p.y}L{q.x} {q.y}" />
    {/each}
  {/each}
</g>
{#each rooms.filter((one) => one.id === picked) as one (one.id)}<path class={["picked", { along: one.line !== undefined }]} d={edge(one)} />{/each}

<style>
  .mist path {
    fill: color-mix(in srgb, var(--m-shore) 60%, var(--m-back));
    stroke: color-mix(in srgb, var(--m-shore) 60%, var(--m-back));
    stroke-width: 26px;
    filter: blur(20px);
  }
  .below path {
    fill: none;
    stroke: var(--m-way);
    stroke-dasharray: 5 6;
    stroke-width: 1.5px;
    opacity: 0.75;
  }
  path {
    fill-rule: evenodd;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .line,
  .along {
    fill: none;
  }
  /* A fine edge in the light, so that nothing gets lost on ground of its own colour. */
  .ground {
    stroke: light-dark(#fff9, #0005);
    stroke-width: 1.5px;
  }
  .ground:is(.soft, .colour) {
    stroke: none;
  }
  .soft {
    filter: blur(2px);
  }
  .ridge {
    fill: #0002;
  }
  .building,
  .rise {
    filter: drop-shadow(0 calc(3px + var(--high, 0) * 1px) 4px #0005);
  }
  .floor {
    --boards: color-mix(in srgb, var(--m-way) 16%, color-mix(in srgb, var(--m-wall) 86%, var(--m-land)));
  }
  .hall {
    --boards: color-mix(in srgb, var(--m-way) 32%, color-mix(in srgb, var(--m-wall) 86%, var(--m-land)));
  }
  .floor,
  .hall {
    /* In the dark, darker than the walls. */
    fill: light-dark(var(--boards), color-mix(in srgb, var(--boards), var(--night) 45%));
  }
  .part.up {
    fill: color-mix(in srgb, var(--m-wall) 88%, #fff);
  }
  .up {
    filter: drop-shadow(0 calc(1px + var(--high) * 1px) calc(2px + var(--high) * 1px) #0007);
  }
  .ground.sunk {
    stroke: #0006;
    stroke-width: 3px;
  }
  .part.sunk {
    fill: color-mix(in srgb, var(--m-shore) 82%, #000);
    stroke: color-mix(in srgb, var(--m-shore) 62%, #000);
    stroke-width: 2px;
  }
  .walls path {
    fill: none;
    stroke: var(--m-way);
    stroke-width: 4.5px;
    stroke-linecap: round;
  }
  /* The assistant's draft. */
  .floor:is(.new, .moved) {
    fill-opacity: 0.55;
  }
  .walls :is(.new, .moved) {
    stroke: var(--acc);
    stroke-dasharray: 2 9;
  }
  .gone {
    opacity: 0.25;
  }
  .picked {
    fill: color-mix(in srgb, var(--ink) 14%, #0000);
    stroke: var(--ink);
    stroke-width: 3px;
  }
</style>
