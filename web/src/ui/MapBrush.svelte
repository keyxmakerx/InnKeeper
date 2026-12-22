<script lang="ts">
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import type { IconName } from "./icons";
  import type { Brush, Scenery } from "./map";
  import { grounds, type MapTheme, paintOf, paints, styleOf } from "./map-themes";
  import MapThing from "./MapThing.svelte";
  import Segments from "./Segments.svelte";

  type Props = {
    brush: Brush;
    theme: MapTheme;
    /** What it can lay down. */
    offers?: readonly Brush["hold"][];
    /** Colours that this map already has, besides those of the theme. */
    used?: readonly string[];
    /** One finger moves the map again, for whoever uses one hand. */
    moving?: boolean;
    onundo?: () => void;
    ondone: () => void;
  };
  let { brush = $bindable(), theme, offers = ["things", "ground", "colour"], used = [], moving = $bindable(false), onundo, ondone }: Props = $props();
  let choosing = $state(false);
  const things: { kind: Scenery["kind"]; label: string }[] = [
    { kind: "trees", label: "Trees" }, { kind: "hill", label: "Hills" }, { kind: "house", label: "Houses" },
    { kind: "fire", label: "Fires" }, { kind: "well", label: "Wells" }, { kind: "lamp", label: "Lamps" },
  ];
  const colourNames: Record<(typeof paints)[number], string> = { back: "Around it", land: "Ground", shore: "Shore", way: "Ways", wall: "Walls", roof: "Roofs", leaf: "Leaves", dark: "Dark leaves", hill: "Hills", water: "Water", trunk: "Wood", stone: "Stone", lamp: "Lamp" };
  const holdNames = { things: "Things", ground: "Ground", colour: "Colour" };
  const widths = [["Thin", 0.25], ["Medium", 0.6], ["Wide", 1.1]] as const;
  const holds = $derived(
    brush.hold === "colour" ? (colourNames[brush.colour as "land"] ?? "a colour of your own") : brush.hold === "ground" ? grounds[brush.ground].name : brush.mix.map((one) => things.find((each) => each.kind === one.kind)!.label).join(", "),
  );
  /** Not there, some, many, and round again. */
  function step(kind: Scenery["kind"]) {
    const has = brush.mix.find((one) => one.kind === kind);
    const rest = brush.mix.filter((one) => one.kind !== kind);
    if (!has) brush = { ...brush, mix: [...brush.mix, { kind, many: false }] };
    else if (!has.many) brush = { ...brush, mix: brush.mix.map((one) => (one === has ? { kind, many: true } : one)) };
    else if (rest.length) brush = { ...brush, mix: rest };
    else brush = { ...brush, mix: [{ kind, many: false }] };
  }
</script>

{#snippet tool(icon: IconName, label: string, on: boolean, go: () => void)}
  <button type="button" class="tool" aria-label={label} aria-pressed={on} onclick={go}><Icon name={icon} size={21} /></button>
{/snippet}

<!-- While one paints on a map: everything in one row, and the choice only when it is asked for. -->
<div class="brush" style={styleOf(theme)}>
  {#if choosing}
    <div class="choice">
      <div class="top">
        <Segments label="What to paint" options={offers.map((value) => ({ value, label: holdNames[value] }))} bind:value={() => brush.hold, (hold) => (brush = { ...brush, hold, wipe: false })} />
        <IconButton icon="close" label="Close the choice" onclick={() => (choosing = false)} />
      </div>
      {#if brush.hold === "things"}
        <div class="many">
          {#each things as { kind, label } (kind)}
            {const has = $derived(brush.mix.find((one) => one.kind === kind))}
            <button type="button" aria-pressed={!!has} aria-label="{label}: {has ? (has.many ? 'many' : 'some') : 'none'}" onclick={() => step(kind)}>
              <svg viewBox="-36 -30 72 56" aria-hidden="true"><MapThing {kind} tree={theme.tree} house={theme.house} /></svg>
              <span>{label}</span><small>{has ? (has.many ? "many" : "some") : " "}</small>
            </button>
          {/each}
        </div>
        <Segments label="How close together" options={[{ value: "0.75", label: "Loose" }, { value: "0.45", label: "Usual" }, { value: "0.28", label: "Close" }]} bind:value={() => String(brush.apart) as "0.45", (apart) => (brush = { ...brush, apart: Number(apart) })} />
      {:else if brush.hold === "ground"}
        <div class="many">
          {#each Object.entries(grounds) as [id, { name }] (id)}
            <button type="button" aria-pressed={brush.ground === id} onclick={() => { brush = { ...brush, ground: id as "water" }; choosing = false; }}><i style:background={paintOf({ ground: id as "water" })}></i><span>{name}</span></button>
          {/each}
        </div>
      {:else}
        <div class="colours" role="group" aria-label="Colours of this theme">
          {#each paints.filter((one) => one !== "back") as one (one)}
            <button type="button" aria-label={colourNames[one]} aria-pressed={brush.colour === one} style:background="var(--m-{one})" onclick={() => { brush = { ...brush, colour: one }; choosing = false; }}></button>
          {/each}
          {#each used as one (one)}
            <button type="button" aria-label="Used on this map: {one}" aria-pressed={brush.colour === one} style:background={one} onclick={() => { brush = { ...brush, colour: one }; choosing = false; }}></button>
          {/each}
        </div>
        <label><input type="color" value={brush.colour.startsWith("#") ? brush.colour : "#c46a4a"} oninput={(event) => (brush = { ...brush, colour: event.currentTarget.value })} />Any colour</label>
      {/if}
    </div>
  {/if}
  <div class="row" role="group" aria-label="Paint">
    <button type="button" class="holds" aria-label="Paints {holds}. Choose something else" aria-expanded={choosing} onclick={() => (choosing = !choosing)}>
      {#if brush.hold === "things"}<svg viewBox="-36 -30 72 56" aria-hidden="true"><MapThing kind={brush.mix[0]!.kind} tree={theme.tree} house={theme.house} /></svg>{#if brush.mix.length > 1}<small>+{brush.mix.length - 1}</small>{/if}
      {:else}<i style:background={paintOf(brush.hold === "colour" ? { colour: brush.colour } : { ground: brush.ground })}></i>{/if}
    </button>
    <span class="widths" role="group" aria-label="How wide">
      {#each widths as [label, wide] (label)}
        <button type="button" class="tool" aria-label={label} aria-pressed={brush.wide === wide} onclick={() => (brush = { ...brush, wide })}><span style:width="{6 + wide * 15}px"></span></button>
      {/each}
    </span>
    {@render tool("rubber", "Rubber", brush.wipe, () => { brush = { ...brush, wipe: !brush.wipe }; moving = false; })}
    {@render tool("hand", "One finger moves the map", moving, () => (moving = !moving))}
    <IconButton icon="undo" label="Undo" disabled={!onundo} onclick={() => onundo?.()} />
    <button type="button" class="tool done" aria-label="Finished painting" onclick={ondone}><Icon name="done" size={22} /></button>
  </div>
</div>

<style>
  .brush {
    display: grid;
    gap: 10px;
    width: min(100%, 460px);
    margin: 0 auto;
    padding: 8px;
    border-radius: 18px;
    background: var(--panel);
    box-shadow: 0 3px 24px #0004;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .widths {
    display: flex;
    border-radius: 14px;
    background: var(--soft);
  }
  .tool {
    display: grid;
    place-items: center;
    width: 44px;
    height: 48px;
    border-radius: 14px;
  }
  .tool span {
    aspect-ratio: 1;
    border-radius: 50%;
    background: currentColor;
  }
  .tool:hover {
    background: var(--soft);
  }
  .tool[aria-pressed="true"] {
    background: var(--wine);
    color: var(--onwine);
  }
  .done {
    background: var(--acc);
    color: var(--onacc, #fff);
  }
  .done:hover {
    background: var(--acc);
    filter: brightness(1.08);
  }
  .holds {
    position: relative;
    display: grid;
    place-items: center;
    width: 58px;
    height: 50px;
    border: 2px solid var(--edge);
    border-radius: 14px;
    background: var(--m-land);
  }
  .holds svg {
    width: 46px;
  }
  .holds small {
    position: absolute;
    right: 2px;
    bottom: 1px;
    padding: 0 4px;
    border-radius: 7px;
    background: var(--panel);
    font: 700 12px/1.3 var(--ui);
  }
  i {
    display: block;
    width: 34px;
    height: 34px;
    border: 2px solid var(--panel);
    border-radius: 50%;
  }
  .choice {
    display: grid;
    gap: 12px;
    padding: 6px;
    animation: unfold 0.22s ease;
  }
  @keyframes unfold {
    from {
      opacity: 0;
      translate: 0 10px;
    }
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .many {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .many button {
    display: grid;
    justify-items: center;
    align-content: center;
    min-height: 84px;
    padding: 5px;
    border: 2px solid #0000;
    border-radius: 14px;
    background: var(--soft);
    font-weight: 600;
    line-height: 1.25;
  }
  .many svg {
    width: 54px;
  }
  .many small {
    min-height: 16px;
    color: var(--mut);
    font-size: 13px;
  }
  .many [aria-pressed="true"] {
    border-color: var(--acc);
    background: color-mix(in srgb, var(--acc) 13%, var(--panel));
  }
  .colours {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 8px;
  }
  .colours button {
    height: 44px;
    border: 2px solid color-mix(in srgb, var(--ink) 25%, #0000);
    border-radius: 12px;
  }
  .colours [aria-pressed="true"] {
    outline: 3px solid var(--acc);
    outline-offset: 2px;
  }
  label {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    font-weight: 600;
  }
  input {
    width: 52px;
    height: 40px;
    padding: 0;
    border: 0;
    background: none;
  }
  @media (max-width: 640px) {
    .brush {
      border-radius: 20px 20px 0 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .choice {
      animation: none;
    }
  }
</style>
