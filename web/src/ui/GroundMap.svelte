<script lang="ts">
  import type { ComponentProps } from "svelte";
  import { drawnFrom, type Ground, idOf, isPast, type Item, itemOf, type OwnThing, strokeOf, toFar, toPoint } from "./ground";
  import type { MapPerson, MapPlace, Spot } from "./map";
  import StoryMap from "./StoryMap.svelte";

  type Point = [number, number];
  type Passed = "look" | "src" | "list" | "peek" | "unplayed" | "rich" | "editing" | "beside" | "brush" | "onfloor" | "onopen" | "onmake" | "open" | "ongo" | "onkeep" | "onwrite" | "homes" | "onhome" | "onflat" | "onslow" | "floor";
  type Props = Pick<ComponentProps<typeof StoryMap>, Passed> & {
    /** What may be drawn, as the engine gives it. */
    ground: Ground;
    /** What is known about each place. Its `id` is the place as the map names it. */
    places: readonly MapPlace[];
    people: readonly MapPerson[];
    /** Kinds of things that the person made, and the addresses of their pictures. */
    own?: readonly OwnThing[];
    pictures?: Readonly<Record<string, string>>;
    /** The assistant's draft, by the id or the place that it touches. */
    proposed?: ComponentProps<typeof StoryMap>["proposed"];
    picked?: Item;
    /** All in the numbers of the stored map. `isPast` says that it was meant to go further than the map does. */
    onmove?: (item: Item, to: Point, isPast: boolean) => void;
    onsize?: (shape: string, wide: number, high: number) => void;
    /** One stroke once the finger is lifted, and `done` says so. Things are laid while it moves, each time with the whole stroke. */
    onpaint?: (points: Point[], width: number, stroke: { key: string; done: boolean }) => void;
    /** That stroke was none: a second finger came down to move the map. */
    ondrop?: (key: string) => void;
  };
  let { ground, places, people, own, pictures, picked = $bindable(), open = $bindable(), floor = $bindable(), brush, onmove, onsize, onpaint, ondrop, ...rest }: Props = $props();

  const drawn = $derived(drawnFrom(ground, places, people, own, pictures));
  let line = $state.raw<Spot[]>([]);
  const stroke = $derived(brush && strokeOf(line, brush));
  let key = "";
  function paint(done: boolean) {
    if (brush && line.length) onpaint?.(line.map(toPoint), toFar(brush.wide), { key, done });
  }
  let map = $state<StoryMap>();

  /** What is looked at, for putting something new there. */
  export const centre = (): Point => toPoint(map?.centre() ?? { x: 0, y: 0 });
</script>

<!-- `StoryMap` for a map that is stored. -->
<StoryMap
  bind:this={map}
  {...rest}
  {...drawn}
  {brush}
  painted={stroke ? [stroke] : []}
  bind:open
  bind:floor
  bind:picked={() => idOf(picked, ground.sown), (id) => (picked = itemOf(ground, id))}
  onmove={(id, spot) => {
    const item = itemOf(ground, id);
    if (item) onmove?.(item, toPoint(spot), isPast(spot));
  }}
  onsize={(id, wide, deep) => onsize?.(id, toFar(wide), toFar(deep))}
  onpaint={(spot, begins) => {
    if (begins) key = crypto.randomUUID();
    line = begins ? [spot] : [...line, spot];
    if (brush?.hold === "things") paint(false);
  }}
  onpainted={(dropped) => {
    if (dropped) ondrop?.(key);
    else paint(true);
    line = [];
  }}
/>
