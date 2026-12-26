<script lang="ts">
  import type { Ground } from "../../engine/types/Ground";
  import type { MapArea } from "../../engine/types/MapArea";
  import type { MapSide } from "../../engine/types/MapSide";
  import type { MapPlace } from "../../protocol/MapPlace";
  import Button from "../../ui/Button.svelte";
  import type { Brush } from "../../ui/map";
  import Select from "../../ui/Select.svelte";

  type Props = {
    ground: Ground;
    floor: string;
    brush: Brush;
    nameOf: (place: MapPlace) => string;
    onpaint: (area: MapArea) => void;
  };
  let { ground, floor, brush, nameOf, onpaint }: Props = $props();

  const sides: [MapSide, string][] = [
    ["north", "Upper part"],
    ["south", "Lower part"],
    ["west", "Left part"],
    ["east", "Right part"],
    ["middle", "Middle"],
    ["north_west", "Upper left corner"],
    ["north_east", "Upper right corner"],
    ["south_west", "Lower left corner"],
    ["south_east", "Lower right corner"],
  ];
  const kinds: Partial<Record<string, string>> = {
    water: "Water",
    growth: "Green",
    paved: "Paved ground",
    open: "Bare ground",
    rise: "Hill",
    ground: "Ground",
  };
  const areas = $derived.by(() => {
    const spots = ground.spots.filter((one) => one.floor === floor);
    const all: { label: string; area: MapArea }[] = [
      { label: "The whole map", area: "all" },
      ...sides.map(([side, label]) => ({ label, area: { part: side } })),
      ...spots.map(({ place }) => ({
        label: `Around ${nameOf(place)}`,
        area: { around: { place } },
      })),
      ...ground.ways.flatMap(({ from, to }) =>
        spots.some(({ place }) => place === from)
          ? [{ label: `Along the way from ${nameOf(from)} to ${nameOf(to)}`, area: { along: [from, to] } as MapArea }]
          : [],
      ),
    ];
    const count = new Map<string, number>();
    for (const { id, floor: on, ground: kind, name } of ground.shapes) {
      const what = kind && kinds[kind];
      if (on !== floor || !what) continue;
      const number = (count.get(what) ?? 0) + 1;
      count.set(what, number);
      const label = name || `${what} ${number}`;
      all.push({ label: `In ${label}`, area: { in: { shape: id } } });
      all.push({ label: `Around ${label}`, area: { around: { shape: id } } });
    }
    return all;
  });
  let chosen = $state("The whole map");
  const area = $derived(areas.find(({ label }) => label === chosen) ?? areas[0]!);
  const verb = $derived(
    brush.wipe ? "Wipe it off there" : brush.hold === "things" ? "Lay them there" : "Paint it there",
  );
</script>

<!-- The brush without a finger. -->
<form
  onsubmit={(event) => {
    event.preventDefault();
    onpaint(area.area);
  }}
>
  <Select
    label="Where"
    options={areas.map(({ label }) => ({ value: label, label }))}
    bind:value={() => area.label, (label) => (chosen = label)}
  />
  <Button type="submit" look="main">{verb}</Button>
</form>

<style>
  form {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: end;
    gap: 10px;
    width: min(100%, 460px);
    margin: 0 auto 8px;
    padding: 12px;
    border-radius: var(--r-big);
    background: var(--panel);
    box-shadow: 0 3px 24px #0004;
  }
</style>
