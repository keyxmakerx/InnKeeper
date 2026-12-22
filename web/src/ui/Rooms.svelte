<script lang="ts">
  import { type Room, type Spot, walls } from "./map";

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
  const box = (room: Room) => ({ ...px(room), width: room.wide * scale, height: room.deep * scale });
  const whole = $derived(rooms.filter((one) => one.high === undefined));
  const parts = $derived(rooms.filter((one) => one.high));
</script>

<!-- Inside a building, as a part of the drawn `StoryMap`. -->
<g class="mist">{#each whole as one (one.id)}<rect {...box(one)} />{/each}</g>
<g class="below">{#each below.filter((one) => one.high === undefined) as one (one.id)}<rect {...box(one)} rx="4" />{/each}</g>
{#each whole as one (one.id)}<rect class={["floor", proposed[one.id], { hall: !one.place }]} {...box(one)} />{/each}
{#each parts as one (one.id)}
  {const { x, y, width, height } = $derived(box(one))}
  <rect class={[one.high! > 0 ? "up" : "sunk", proposed[one.id]]} x={x + 4} y={y + 4} width={Math.max(0, width - 8)} height={Math.max(0, height - 8)} rx="5" style:--high={Math.abs(one.high!)} />
{/each}
<g class="walls">
  {#each whole as one (one.id)}
    {#each walls(one) as [a, b], index (index)}
      {const [p, q] = $derived([px(a), px(b)])}
      <path class={proposed[one.id]} d="M{p.x} {p.y}L{q.x} {q.y}" />
    {/each}
  {/each}
</g>
{#each rooms.filter((one) => one.id === picked) as one (one.id)}<rect class="picked" {...box(one)} rx="3" />{/each}

<style>
  .mist rect {
    fill: color-mix(in srgb, var(--m-shore) 60%, var(--m-back));
    stroke: color-mix(in srgb, var(--m-shore) 60%, var(--m-back));
    stroke-width: 26px;
    filter: blur(20px);
  }
  .below rect {
    fill: none;
    stroke: var(--m-way);
    stroke-dasharray: 5 6;
    stroke-width: 1.5px;
    opacity: 0.75;
  }
  .floor {
    fill: color-mix(in srgb, var(--m-wall) 58%, var(--m-land));
  }
  .hall {
    fill: color-mix(in srgb, var(--m-wall) 30%, color-mix(in srgb, var(--m-land) 70%, var(--m-shore)));
  }
  .up {
    fill: color-mix(in srgb, var(--m-wall) 88%, #fff);
    filter: drop-shadow(0 calc(1px + var(--high) * 1px) calc(2px + var(--high) * 1px) #0007);
  }
  .sunk {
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
    fill: color-mix(in srgb, var(--acc) 14%, #0000);
    stroke: var(--acc);
    stroke-width: 3px;
  }
</style>
