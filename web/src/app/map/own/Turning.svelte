<script lang="ts">
  import { onMount } from "svelte";
  import type { Scenery } from "../../../ui/map";
  import type { MapTheme } from "../../../ui/map-themes";
  import { recipeFor, recipes, sides } from "../../../ui/map-things";
  import type { Solid, World } from "../../../ui/solid";

  type Props = { look: Partial<Scenery>; theme: MapTheme; onflat: () => void };
  /** One thing in three dimensions, to be turned with a finger or the arrow keys. */
  let { look, theme, onflat }: Props = $props();

  let hold = $state<HTMLElement>();
  let canvas = $state<HTMLCanvasElement>();
  let model = $state.raw<Solid>();
  let again = $state(0);
  let dark = $state(false);
  let [width, height] = $state([0, 0]);
  let turn = $state(-0.5);
  let from: { x: number; turn: number } | undefined;

  onMount(() => {
    const see = () => hold && (dark = getComputedStyle(hold).getPropertyValue("--dark").trim() === "1");
    see();
    const watch = new MutationObserver(see);
    watch.observe(document.documentElement, { attributes: true });
    const query = matchMedia("(prefers-color-scheme: dark)");
    query.addEventListener("change", see);
    let made: Solid | undefined;
    let isGone = false;
    // Only whoever makes something has to load it.
    import("../../../ui/solid").then(
      ({ solidOn }) => {
        if (isGone || !canvas) return;
        made = solidOn(canvas, () => (again += 1));
        if (made) model = made;
        else onflat();
      },
      () => isGone || onflat(),
    );
    return () => {
      isGone = true;
      watch.disconnect();
      query.removeEventListener("change", see);
      made?.free();
    };
  });

  /** How far it reaches from its middle, and up, in steps of the map. */
  const reach = $derived.by(() => {
    const { made, kind = "other", form, size = 1 } = look;
    let corners: (readonly [number, number, number])[] = [];
    let tall = 1;
    if (made && "outline" in made) {
      corners = made.outline.map(({ x, y }) => (made.upright ? [x, -y, 0] : [x, made.thick, y + 50]));
    } else {
      const entry = made ? undefined : recipeFor({ kind, form }, theme);
      const solids = made && "solids" in made ? made.solids : entry ? recipes[entry.id] : [];
      if (made && "solids" in made) tall = made.tall ?? 1;
      corners = sides(solids, true).flatMap((side) => side.corners);
    }
    // Those without solids stand in threes, or are as large as a house.
    const around = corners.length ? Math.max(...corners.map(([x, , front]) => Math.hypot(x, front))) : 90;
    const up = corners.length ? Math.max(...corners.map(([, high]) => high)) * tall : 120;
    return { around: around * size * 0.003, up: up * size * 0.003 };
  });

  const world = $derived.by((): World => ({
    // Bare ground to stand on.
    places: [{ x: 0, y: 0, id: "ground", building: "open", loose: true }],
    ways: [],
    scenery: [{ ...look, kind: look.kind ?? "other", id: "own", x: 0, y: 0, turn: 0 }],
    rich: true,
    theme,
  }));
  $effect(() => model?.build(world, dark));
  $effect(() => {
    void [again, world, dark];
    if (!width || !height) return;
    // Seen from above at an angle, so that depth and height both take room.
    const seen = 0.19 + Math.max(reach.around * 1.9, reach.up * 0.68 + reach.around * 1.2);
    const back = reach.up * 0.466;
    const middle = { x: back * Math.sin(turn), y: -back * Math.cos(turn) };
    model?.draw({ middle, scale: Math.min(width, height) / seen, turn, width, height });
  });

  const degrees = $derived(((Math.round((turn * 180) / Math.PI) % 360) + 360) % 360);
  function key(event: KeyboardEvent) {
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (!by) return;
    event.preventDefault();
    turn += (by * Math.PI) / 12;
  }
</script>

<div
  class="turning"
  bind:this={hold}
  bind:clientWidth={width}
  bind:clientHeight={height}
  role="slider"
  tabindex="0"
  aria-label="Turn it to see it from every side"
  aria-valuemin={0}
  aria-valuemax={359}
  aria-valuenow={degrees}
  aria-valuetext="{degrees} degrees"
  onkeydown={key}
  onpointerdown={(event) => {
    if (!event.isPrimary) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    from = { x: event.clientX, turn };
  }}
  onpointermove={(event) => {
    if (from) turn = from.turn - (event.clientX - from.x) / 60;
  }}
  onpointerup={() => (from = undefined)}
  onpointercancel={() => (from = undefined)}
>
  <canvas bind:this={canvas} aria-hidden="true"></canvas>
</div>

<style>
  .turning {
    --dark: light-dark(0, 1);
    position: relative;
    overflow: hidden;
    aspect-ratio: 1;
    border-radius: var(--r);
    background: var(--m-back);
    cursor: grab;
    /* Along the page a finger still scrolls. */
    touch-action: pan-y;
  }
  .turning:active {
    cursor: grabbing;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
</style>
