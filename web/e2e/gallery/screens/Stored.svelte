<script lang="ts">
  import GroundMap from "../../../src/ui/GroundMap.svelte";
  import type { Ground, Item, OwnThing } from "../../../src/ui/ground";
  import type { Brush } from "../../../src/ui/map";
  import { faces } from "./data";

  /** A stored map as the engine gives it, with one of everything. */
  type Props = { theme?: string; look?: "drawn" | "solid"; inn?: boolean; editing?: boolean; painting?: boolean };
  let { theme = "countryside", look = "drawn", inn = false, editing = false, painting = false }: Props = $props();

  const zero = "00000000-0000-0000-0000-000000000000";
  type Shape = Ground["shapes"][number];
  const shape = (id: string, ground: Shape["ground"], edges: [number, number][][], more: Partial<Shape> = {}): Shape => ({ id, ground, edges, line: false, width: 0, height: 0, name: "", colour: "", floor: zero, belongs: null, ...more });
  const box = (x: number, y: number, wide: number, high: number): [number, number][][] => [[[x, y], [x + wide, y], [x + wide, y + high], [x, y + high]]];
  const round = (x: number, y: number, wide: number, high: number): [number, number][] => Array.from({ length: 28 }, (_, i) => { const a = (i * Math.PI) / 14; const bump = 1 + 0.09 * Math.sin(i * 1.7); return [Math.round(x + wide * bump * Math.cos(a)), Math.round(y + high * bump * Math.sin(a))]; });
  const thing = (id: string, kind: Ground["things"][number]["thing"], x: number, y: number, form = "", colour = "", size = 100, turn = 0) => ({ id, thing: kind, form, colour, at: [x, y] as [number, number], size, turn, floor: zero });

  const town = $derived<Ground>({
    theme: { from: theme, colours: [], forms: [] }, floors: [{ id: zero, name: "" }], stairs: [], within: [{ place: "loose:The cellar", inside: "piece:inn" }],
    spots: [
      { place: "piece:inn", at: [1800, 1900], floor: zero }, { place: "piece:harbour", at: [1000, 2350], floor: zero },
      { place: "piece:market", at: [2550, 1650], floor: zero }, { place: "loose:The mill", at: [2700, 2650], floor: zero },
    ],
    ways: [
      { from: "piece:inn", to: "piece:harbour", points: [[1800, 1900], [1500, 1980], [1330, 2250], [1000, 2350]] },
      { from: "piece:inn", to: "piece:market", points: [[1800, 1900], [2100, 1700], [2550, 1650]] },
      { from: "piece:market", to: "loose:The mill", points: [[2550, 1650], [2850, 2100], [2700, 2650]] },
    ],
    shapes: [
      shape("lake", "water", [round(2150, 2400, 330, 230), round(2150, 2400, 90, 70)]),
      shape("wood", "growth", [round(1300, 1450, 420, 230)]),
      shape("square", "paved", [round(2550, 1650, 300, 220)]),
      shape("height", "rise", [round(3000, 1350, 230, 170)], { height: 3 }),
      shape("stream", "water", [[[2300, 2560], [2450, 2800], [2380, 3050], [2550, 3300]]], { line: true, width: 60 }),
      shape("barn", "building", box(3000, 2250, 300, 200), { name: "The barn" }),
      shape("fence", "wall", [[[2950, 2550], [3400, 2550], [3400, 2150]]], { line: true }),
      shape("flowers", null, [round(1500, 2700, 200, 120)], { colour: "#c78bd0" }),
    ],
    things: [
      thing("t1", "tall_plant", 1050, 1400), thing("t2", "tall_plant", 1500, 1500, "round"), thing("t3", "low_plant", 1300, 1600), thing("t4", "light", 2100, 1900), thing("t5", "dwelling", 1550, 2250, "", "#4a6fa5"),
      thing("t6", "rock", 2150, 2390), thing("t7", "vehicle", 2300, 2300, "boat"), thing("t8", "seat", 2650, 1850), thing("t9", "way_out", 700, 2000), thing("t10", { own: "gate" }, 2300, 1500), thing("t11", { own: "flag" }, 3050, 1330), thing("t12", { own: "banner" }, 1300, 2700, "", "", 150),
    ],
    sown: [{ id: "s", mix: [{ thing: "tall_plant", form: "", colour: "" }, { thing: "low_plant", form: "", colour: "" }], laid: Array.from({ length: 26 }, (_, i): [number, number, number, number, number] => [980 + (i % 7) * 110 + (i % 3) * 20, 2850 + Math.floor(i / 7) * 95, i % 4 ? 0 : 1, 60 + (i % 5) * 8, i * 40]), floor: zero }],
    markers: [{ id: "m1", sign: "danger", colour: "", note: "Don’t go at night", at: [3000, 1200], floor: zero }, { id: "m2", sign: "an unknown one", colour: "#3a7d5a", note: "", at: [1500, 2700], floor: zero }],
  });
  const house = $derived<Ground>({
    ...town, theme: { ...town.theme, colours: [{ part: "roof", word: "#4a6fa5" }] }, within: [], ways: [], sown: [], markers: [],
    floors: [{ id: zero, name: "Ground floor" }, { id: "up", name: "Upstairs" }],
    stairs: [{ id: "stairs", at: [2450, 1830], floors: [zero, "up"] }],
    spots: [{ place: "piece:inn", at: [1700, 1900], floor: zero }, { place: "piece:harbour", at: [2560, 2250], floor: zero }, { place: "piece:market", at: [1800, 1900], floor: "up" }],
    shapes: [
      shape("garden", "growth", [round(1700, 2550, 620, 240)]),
      shape("common", "room", box(1300, 1600, 900, 640), { belongs: "piece:inn" }),
      shape("kitchen", "room", [[[2200, 1960], [2900, 1960], [2900, 2500], [2450, 2500], [2200, 2240]]], { belongs: "piece:harbour" }),
      shape("hall", "room", box(2200, 1600, 700, 360)),
      shape("platform", "ground", box(1380, 1680, 260, 200), { height: 2 }),
      shape("attic", "room", box(1500, 1650, 700, 520), { floor: "up", belongs: "piece:market" }),
    ],
    things: [thing("d1", "door", 2200, 1780), thing("d2", "door", 2560, 1960), thing("d3", "door", 1700, 2240), thing("out", "way_out", 1700, 2330), thing("light", "light", 2050, 1750, "", "", 70)],
  });
  const own: OwnThing[] = [
    { id: "gate", name: "Old gate", made: { solids: [
      { solid: "block", at: [-45, 0, 0], size: [22, 110, 22], turn: [0, 0, 0], colour: "stone", main: true }, { solid: "block", at: [45, 0, 0], size: [22, 110, 22], turn: [0, 0, 0], colour: "stone", main: true },
      { solid: "roof", at: [0, 108, 0], size: [140, 34, 40], turn: [0, 0, 0], colour: "#7d4fa0", main: true }, { solid: "block", at: [-30, 6, 0], size: [8, 80, 6], turn: [0, 0, -38], colour: "trunk", main: false },
    ] } },
    { id: "flag", name: "Flag", made: { outline: { points: [[1000, 3000], [1000, 500], [2600, 1100], [1200, 1700], [1200, 3000]], colour: "#c94f4f", upright: true, thick: 6 } } },
    { id: "banner", name: "Our banner", made: { picture: "arms" } },
  ];
  const arms = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="120"><path d="M4 0h72v96L40 118 4 96z" fill="#34557a"/><path d="M40 22l24 34-24 34-24-34z" fill="#e0b04f"/></svg>')}`;
  const ground = $derived(inn ? house : town);
  const places = $derived([
    { id: "piece:inn", name: inn ? "Common room" : "The Lantern", been: "Day 3", building: "house" as const, ...(inn ? {} : { map: { inside: 1 } }) }, { id: "piece:harbour", name: inn ? "Kitchen" : "The harbour", icon: "water" as const, been: "Day 1" },
    { id: "piece:market", name: inn ? "Mara’s room" : "Fishmarket Square", building: "open" as const }, { id: "loose:The mill", name: "The mill", loose: true }, { id: "piece:hidden", name: "Not on this map" },
  ]);
  const people = $derived([
    { id: "wren", ...faces.wren, place: "piece:inn", self: true }, { id: "ivo", ...faces.ivo, place: inn ? "piece:inn" : "loose:The cellar" }, ...(inn ? [] : [{ id: "tam", ...faces.tam, place: "piece:inn", heading: { to: "piece:harbour", done: 0.5 } }]),
  ]);
  let picked = $state<Item>();
  let told = $state("Nothing yet");
  const brush: Brush = { hold: "ground", mix: [], apart: "usual", alike: false, ground: "water", colour: "leaf", wide: 0.4, wipe: false };
</script>

<div class="all">
  <GroundMap {ground} {places} {people} {own} pictures={{ arms }} {look} rich {editing} brush={painting ? brush : undefined} bind:picked
    onmove={(item, to) => (told = `moved ${JSON.stringify(item)} to ${to}`)} onsize={(id, wide, high) => (told = `size of ${id}: ${wide} ${high}`)} onpaint={(points, width) => (told = `${points.length} points, ${width} wide`)}>
    {#snippet beside()}<b>{JSON.stringify(picked)}</b>{/snippet}
  </GroundMap>
  {#if editing}<output>{told}</output>{/if}
</div>

<style>
  .all {
    position: relative;
    height: 100%;
  }
  output {
    position: absolute;
    bottom: 8px;
    left: 8px;
    padding: 4px 8px;
    background: var(--card);
    font-size: 13px;
  }
</style>
