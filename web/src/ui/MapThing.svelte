<script lang="ts">
  import { buildings, colourOf, type Form, type Tree, trees } from "./map-themes";
  import type { Scenery } from "./map";
  import { flat, recipeFor, recipes } from "./map-things";

  type Props = Pick<Scenery, "kind" | "form" | "colour" | "made"> & { tree?: Tree; house?: Form };
  let { kind, form, colour, made, tree: usual = "leafy", house: built = "house" }: Props = $props();
  const tree = $derived(trees.find((one) => one === form) ?? usual);
  const house = $derived(buildings.find((one) => one === form) ?? built);
  /** Trees stand in threes, so those are drawn by hand below. */
  const entry = $derived(kind === "trees" ? undefined : recipeFor({ kind, form }, { tree: usual, house: built }));
  const solids = $derived(made ? ("solids" in made ? made.solids : undefined) : entry ? recipes[entry.id] : undefined);
  const tall = $derived(made && "solids" in made ? (made.tall ?? 1) : 1);
  /** Which colour of it changes when it gets one of its own. */
  const tint = $derived(entry?.tint ?? (kind === "trees" ? "leaf" : kind === "house" ? "roof" : kind === "hill" || kind === "water" ? kind : "stone"));
  const own = $derived(colourOf(colour));
  const outline = $derived(made && "outline" in made && made.outline.length ? `M${made.outline.map(({ x, y }) => `${x} ${y}`).join("L")}z` : undefined);
</script>

<!-- One thing of a drawn map, around the middle of its own spot. Its colours come from the theme, see `styleOf`. -->
<g style={own ? `--m-${tint}: ${own};${tint === "leaf" ? ` --m-dark: color-mix(in srgb, ${own} 78%, #000);` : ""}` : undefined}>
{#if solids}
  <g transform="translate(0 15) scale(.38 {0.38 * tall})">{#each flat(solids) as one, index (index)}<path class="of" d={one.d} style:fill={colourOf(one.colour) ?? "var(--m-wall)"} />{/each}</g>
{:else if made && "outline" in made}
  <path class="of" transform="translate(0 15) scale(.38)" d={outline} style:fill={colourOf(made.colour) ?? "var(--m-wall)"} />
{:else if made && "src" in made}
  <image href={made.src} x="-22" y="-29" width="44" height="44" preserveAspectRatio="xMidYMax" />
{:else if kind === "trees"}
  {#if tree === "leafy"}
    <path class="trunk" d="M-13 6v7M12 3v7M1 15v8" />
    <path class="leaf" d="M-13 -20C-4 -8 -3 1 -5 6Q-13 10 -21 6C-23 1 -22 -8 -13 -20z" />
    <path class="leaf" d="M12 -21C20 -10 21 -2 19 3Q12 7 5 3C3 -2 4 -10 12 -21z" />
    <path class="leaf dark" d="M1 -12C10 0 11 10 9 15Q1 20 -7 15C-9 10 -8 0 1 -12z" />
  {:else if tree === "round"}
    <path class="trunk" d="M-11 2v13M12 4v11" />
    <circle class="leaf" cx="-11" cy="-5" r="10" /><circle class="leaf dark" cx="12" cy="-2" r="9" />
    <path class="line" d="M-17 15h12M6 15h12" />
  {:else if tree === "palm"}
    <path class="trunk thick" d="M0 18Q5 2 -1 -8" />
    <path class="leaf" d="M-1 -9Q-14 -20 -23 -6Q-12 -11 -1 -9zM-1 -9Q12 -21 22 -7Q11 -12 -1 -9z" />
    <path class="leaf dark" d="M-1 -9Q-14 -10 -16 5Q-9 -5 -1 -9zM-1 -9Q13 -10 15 5Q8 -5 -1 -9zM-1 -9Q-6 -22 3 -25Q4 -15 -1 -9z" />
  {:else if tree === "pine"}
    <path class="trunk" d="M-11 10v6M11 12v6" />
    <path class="leaf dark" d="M-11 -22L-2 -5H-6L0 10H-22L-16 -5H-20z" /><path class="leaf" d="M11 -14L19 1H16L21 13H1L6 1H3z" />
    <path class="snow" d="M-11 -22L-6 -12Q-11 -8 -16 -12zM11 -14L15 -6Q11 -3 7 -6z" />
  {:else if tree === "cactus"}
    <path class="cactus" d="M-7 17V-13M-7 5H-16V-5M-7 0H2V-8M13 17V-2M13 9H20V2" />
  {:else if tree === "coral"}
    <path class="coral" d="M-9 17V-3M-9 7Q-19 5 -18 -7M-9 2Q0 0 0 -11" /><path class="coral dark" d="M12 17V2M12 10Q20 9 20 0M12 7Q5 6 5 -2" />
  {:else}
    <path class="glass" d="M-19 12A19 21 0 0 1 19 12z" /><circle class="leaf" cx="-6" cy="4" r="7" /><circle class="leaf dark" cx="6" cy="5" r="6" /><path class="stone" d="M-22 11h44v5h-44z" />
  {/if}
{:else if kind === "hill"}
  <path class="hill" d="M-34 16C-22 14 -19 -16 -3 -17C10 -18 15 0 21 2C27 4 29 14 34 16z" />
  <path class="line" d="M-3 -17C2 -9 -1 -2 4 4M12 -4C14 2 13 6 16 10" />
{:else if kind === "water"}
  <path class="water" d="M-32 2C-33 -11 -12 -15 2 -13C19 -16 35 -9 33 2C34 13 15 16 0 14C-15 17 -33 13 -32 2z" />
  <path class="line" d="M-17 -2q5 -4 10 0t10 0M-3 6q5 -4 10 0t10 0" />
{:else if kind === "exit"}
  <circle class="stone" r="13" /><path class="line way" d="M-5 -5L1 0L-5 5M1 -5L7 0L1 5" />
{:else if kind === "other"}
  <path class="stone" d="M-12 13V-6L0 -13L12 -6V13L0 19z" /><path class="line" d="M-12 -6L0 0L12 -6M0 0V19" />
{:else if house === "flat"}
  <path class="wall" d="M-19 15V-5H19V15z" /><path class="wall edge" d="M-11 -5V-14H8V-5z" /><path class="roof" d="M-21 -7H21V-3H-21z" /><path class="trunk" d="M-3 15V7q3 -4 6 0V15M-13 3v3M12 3v3" />
{:else}
  <path class="wall" d="M-19 15V9A19 23 0 0 1 19 9V15z" /><path class="roof" d="M-21 13h42v3h-42z" /><path class="windows" d="M-10 4h4M-2 4h4M6 4h4" />
{/if}
</g>

<style>
  path {
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* A fine edge, or a red roof would be lost on red ground. */
  :is(.leaf, .wall, .roof, .hill, .water, .stone, .of) {
    stroke: light-dark(#fffc, #0009);
    stroke-width: 1.6px;
    paint-order: stroke;
    vector-effect: non-scaling-stroke;
  }
  .leaf {
    fill: var(--m-leaf);
  }
  .leaf.dark {
    fill: var(--m-dark);
  }
  .hill {
    fill: var(--m-hill);
  }
  .water {
    fill: var(--m-water);
  }
  .wall {
    fill: var(--m-wall);
  }
  .edge {
    filter: brightness(0.93);
  }
  .roof {
    fill: var(--m-roof);
  }
  .stone {
    fill: var(--m-stone);
  }
  .snow {
    fill: #fff;
    opacity: 0.85;
  }
  .glass {
    fill: color-mix(in srgb, var(--m-water) 34%, #0000);
    stroke: var(--m-wall);
    stroke-width: 1.5px;
  }
  .trunk,
  .line,
  .cactus,
  .coral,
  .windows {
    fill: none;
    stroke: var(--m-trunk);
    stroke-width: 2.2px;
  }
  .thick {
    stroke-width: 3.6px;
  }
  .line {
    opacity: 0.45;
  }
  .line.way {
    stroke: var(--ink);
    opacity: 0.8;
  }
  .cactus {
    stroke: var(--m-dark);
    stroke-width: 6px;
  }
  .coral {
    stroke: var(--m-leaf);
    stroke-width: 4.5px;
  }
  .coral.dark {
    stroke: var(--m-dark);
  }
  .windows {
    stroke: var(--m-lamp);
    stroke-linecap: butt;
    stroke-width: 3px;
  }
</style>
