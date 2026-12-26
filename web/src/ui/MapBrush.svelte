<script lang="ts">
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import type { IconName } from "./icons";
  import type { Brush, Mix, Sowable } from "./map";
  import { grounds, type MapTheme, paintOf, paints, styleOf } from "./map-themes";
  import Segments from "./Segments.svelte";
  import Switch from "./Switch.svelte";
  import ThingPicture from "./ThingPicture.svelte";

  type Props = {
    brush: Brush;
    theme: MapTheme;
    /** What it can lay down. With only one there is nothing to choose between. */
    offers?: readonly Brush["hold"][];
    /** Every thing that can be laid, the likeliest first. */
    things?: readonly Sowable[];
    /** Several things together, to begin with. */
    mixes?: readonly Mix[];
    /** Keeps the mix under a name. */
    onkeep?: (name: string) => void;
    onforget?: (id: string) => void;
    /** Colours that this map already has, besides those of the theme. */
    used?: readonly string[];
    /** One finger moves the map again, for whoever uses one hand. */
    moving?: boolean;
    /** Something to know about all that is painted now. */
    note?: string | undefined;
    onundo?: () => void;
    ondone: () => void;
    /** Begins with the choice of what it holds. */
    choosing?: boolean;
  };
  let {
    brush = $bindable(), theme, offers = ["things", "ground", "colour"], things = [], mixes = [], onkeep, onforget, used = [], moving = $bindable(false), note, onundo, ondone, choosing = $bindable(false),
  }: Props = $props();
  let naming = $state(false);
  let name = $state("");
  /** So many kinds go into one mix. */
  const most = 6;
  const colourNames: Record<(typeof paints)[number], string> = { back: "Around it", land: "Ground", shore: "Shore", way: "Ways", wall: "Walls", roof: "Roofs", leaf: "Leaves", dark: "Dark leaves", hill: "Hills", water: "Water", trunk: "Wood", stone: "Stone", lamp: "Lamp" };
  const holdNames = { things: "Things", ground: "Ground", colour: "Colour" };
  const widths = [["Thin", 0.25], ["Medium", 0.6], ["Wide", 1.1]] as const;
  const thing = (id: string) => things.find((one) => one.id === id);
  const held = $derived(brush.mix.flatMap(({ id }) => thing(id) ?? []));
  const holds = $derived(
    brush.hold === "colour" ? (colourNames[brush.colour as "land"] ?? "a colour of your own") : brush.hold === "ground" ? grounds[brush.ground].name : held.map(({ label }) => label).join(", ") || "nothing",
  );
  const word = (mix: Brush["mix"]) => mix.map(({ id, many }) => `${id} ${many}`).sort().join("\n");
  /** The one that the brush holds just now. */
  const mixed = $derived(mixes.find(({ mix }) => word(mix) === word(brush.mix)));
  /** Not there, some, many, and round again. */
  function step(id: string) {
    const { mix } = brush;
    const has = mix.find((one) => one.id === id);
    const rest = mix.filter((one) => one !== has);
    if (!has && mix.length >= most) return;
    if (!has) brush = { ...brush, mix: [...mix, { id, many: false }] };
    else if (!has.many) brush = { ...brush, mix: mix.map((one) => (one === has ? { id, many: true } : one)) };
    else brush = { ...brush, mix: rest.length ? rest : [{ id, many: false }] };
  }
  function keep() {
    if (!name.trim()) return;
    onkeep?.(name.trim());
    naming = false;
    name = "";
  }
</script>

{#snippet tool(icon: IconName, label: string, on: boolean, go: () => void)}
  <button type="button" class="tool" aria-label={label} aria-pressed={on} onclick={go}><Icon name={icon} size={21} /></button>
{/snippet}

<!-- While one paints on a map: everything in one row, and the choice only when it is asked for. -->
{#snippet drawing({ kind, form, colour, made }: Sowable)}
  <span class="drawing"><ThingPicture {kind} {form} {colour} {made} {theme} /></span>
{/snippet}

<div class="brush" style={styleOf(theme)}>
  {#if brush.wipe}
    <Segments label="What to rub out" options={offers.map((value) => ({ value, label: holdNames[value] }))} bind:value={() => brush.hold, (hold) => (brush = { ...brush, hold })} />
  {:else if choosing}
    <div class="choice">
      <div class="top">
        {#if offers.length > 1}<Segments label="What to paint" options={offers.map((value) => ({ value, label: holdNames[value] }))} bind:value={() => brush.hold, (hold) => (brush = { ...brush, hold })} />
        {:else}<p>{ { things: "What should grow or stand there?", ground: "What should be there?", colour: "Which colour?" }[brush.hold] }</p>{/if}
        <IconButton icon="close" label="Close the choice" onclick={() => (choosing = false)} />
      </div>
      {#if brush.hold === "things"}
        {#if mixes.length}
          <div class="mixes" role="group" aria-label="Mixes">
            {#each mixes as { id, name, mix } (id)}
              <button type="button" aria-pressed={mixed?.id === id} onclick={() => (brush = { ...brush, mix })}>
                <span class="few">{#each mix.slice(0, 3).flatMap((one) => thing(one.id) ?? []) as one (one.id)}{@render drawing(one)}{/each}</span>{name}
              </button>
            {/each}
          </div>
        {/if}
        <!-- It scrolls by itself, and its buttons can be reached from the keyboard. -->
        <div class="many scrolls" role="group" aria-label="Things in the brush, {most} at most">
          {#each things as one (one.id)}
            {const has = $derived(brush.mix.find(({ id }) => id === one.id))}
            <button type="button" aria-pressed={!!has} disabled={!has && brush.mix.length >= most} onclick={() => step(one.id)}>
              {@render drawing(one)}
              <span>{one.label}</span><small>{#if has}{has.many ? "many" : "some"}{:else}<span class="unseen">none</span>&nbsp;{/if}</small>
            </button>
          {/each}
        </div>
        <Segments label="How close together" options={[{ value: "loose", label: "Loose" }, { value: "usual", label: "Usual" }, { value: "close", label: "Close" }]} bind:value={() => brush.apart, (apart) => (brush = { ...brush, apart })} />
        <div class="last">
          <Switch label="All alike" bind:checked={() => brush.alike, (alike) => (brush = { ...brush, alike })} />
          {#if mixed?.own && onforget}<Button small icon="remove" onclick={() => onforget(mixed.id)}>Forget this mix</Button>
          {:else if !mixed && onkeep && !naming}<Button small icon="star" onclick={() => (naming = true)}>Keep this mix</Button>{/if}
        </div>
        {#if naming && !mixed}
          <form onsubmit={(event) => { event.preventDefault(); keep(); }}>
            <!-- svelte-ignore a11y_autofocus -->
            <input autocomplete="off" class="name" bind:value={name} aria-label="Name of this mix" placeholder="What is it called?" maxlength={100} autofocus />
            <Button small type="submit" look="main" disabled={!name.trim()}>Keep</Button>
          </form>
        {/if}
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
  {#if note}<p class="note"><Icon name="eye" size={18} />{note}</p>{/if}
  <div class="row" role="group" aria-label="Paint">
    {#if !brush.wipe}<button type="button" class="holds" aria-expanded={choosing} onclick={() => (choosing = !choosing)}>
      <span class="unseen">Paints {holds}. Choose something else</span>
      {#if brush.hold === "things"}{#if held[0]}{@render drawing(held[0])}{/if}{#if held.length > 1}<small aria-hidden="true">+{held.length - 1}</small>{/if}
      {:else}<i style:background={paintOf(brush.hold === "colour" ? { colour: brush.colour } : { ground: brush.ground })}></i>{/if}
    </button>{/if}
    <span class="widths" role="group" aria-label="How wide">
      {#each widths as [label, wide] (label)}
        <button type="button" class="tool" aria-label={label} aria-pressed={brush.wide === wide} onclick={() => (brush = { ...brush, wide })}><span style:width="{6 + wide * 15}px"></span></button>
      {/each}
    </span>
    {@render tool("hand", "One finger moves the map", moving, () => (moving = !moving))}
    <IconButton icon="undo" label="Undo" disabled={!onundo} onclick={() => onundo?.()} />
    <button type="button" class="tool done" aria-label="Finished painting" onclick={ondone}><Icon name="done" size={22} /></button>
  </div>
</div>

<style>
  .brush {
    display: grid;
    gap: 10px;
  }
  button:active {
    opacity: 0.7;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .widths {
    display: flex;
    border-radius: var(--r);
    background: var(--soft);
  }
  .tool {
    display: grid;
    place-items: center;
    width: 44px;
    height: 48px;
    border-radius: var(--r);
  }
  .tool span {
    aspect-ratio: 1;
    border-radius: var(--r-round);
    background: currentColor;
  }
  .tool:hover {
    background: var(--soft);
  }
  .tool[aria-pressed="true"] {
    background: var(--fill);
    color: var(--onfill);
  }
  .done {
    background: var(--fill);
    color: var(--onfill);
  }
  .done:hover {
    background: var(--fill);
    filter: brightness(1.08);
  }
  .holds {
    position: relative;
    display: grid;
    place-items: center;
    width: 58px;
    height: 50px;
    border: 2px solid var(--edge);
    border-radius: var(--r);
    background: var(--m-land);
  }
  .drawing {
    display: block;
  }
  .holds .drawing {
    width: 50px;
  }
  .holds small {
    position: absolute;
    right: 2px;
    bottom: 1px;
    padding: 0 4px;
    border-radius: min(var(--r), 7px);
    background: var(--panel);
    font: 700 12px/1.3 var(--ui);
  }
  i {
    display: block;
    width: 34px;
    height: 34px;
    border: 2px solid var(--panel);
    border-radius: var(--r-round);
  }
  /* Lies over the lower part of the map, so that the map does not move under it. It
     stands above whatever holds the brush, which has to be its frame. */
  .choice {
    position: absolute;
    right: 0;
    bottom: calc(100% + 6px);
    left: 0;
    display: grid;
    gap: 12px;
    padding: 6px 12px 12px;
    border-radius: var(--r-big);
    background: var(--panel);
    box-shadow: 0 3px 24px #0004;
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
  .top p {
    font-weight: 600;
  }
  .many {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(82px, 1fr));
    gap: 8px;
  }
  .scrolls {
    /* Otherwise the rows shrink to the least height of a button. */
    grid-auto-rows: max-content;
    max-height: min(236px, 30vh);
    padding: 3px;
    margin: -3px;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .many button:disabled {
    opacity: 0.45;
  }
  .mixes {
    display: flex;
    gap: 8px;
    padding: 3px;
    margin: -3px;
    overflow-x: auto;
    overscroll-behavior: contain;
  }
  .mixes button {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 2px 14px 2px 8px;
    border: 2px solid #0000;
    border-radius: var(--r);
    background: var(--soft);
    font-weight: 600;
  }
  .few {
    --under: none;
    display: flex;
  }
  .few .drawing {
    width: 42px;
  }
  .few .drawing + .drawing {
    margin-left: -20px;
  }
  .last,
  form {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-height: 44px;
  }
  .name {
    flex: 1;
    width: auto;
    min-width: 0;
    height: 44px;
    padding: 0 14px;
    border: 1.5px solid var(--edge);
    border-radius: var(--r);
    color: var(--ink);
    font-size: 17px;
  }
  .note {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 6px;
    color: var(--mut);
    font-size: 15px;
    line-height: 1.3;
  }
  .many button {
    display: grid;
    justify-items: center;
    align-content: center;
    min-height: 84px;
    padding: 5px;
    border: 2px solid #0000;
    border-radius: var(--r);
    background: var(--soft);
    font-size: 15px;
    font-weight: 600;
    line-height: 1.2;
  }
  .many .drawing {
    width: 58px;
    height: 52px;
  }
  .many small {
    min-height: 16px;
    color: var(--mut);
    font-size: 13px;
  }
  .many [aria-pressed="true"],
  .mixes [aria-pressed="true"] {
    border-color: var(--ink);
  }
  .colours {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 8px;
  }
  .colours button {
    height: 44px;
    border: 2px solid color-mix(in srgb, var(--ink) 25%, #0000);
    border-radius: var(--r);
  }
  /* Inside, because the ring around it says where the keyboard is. */
  .colours [aria-pressed="true"] {
    border: 4px solid var(--ink);
    box-shadow: inset 0 0 0 3px var(--panel);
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
    background: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .choice {
      animation: none;
    }
  }
</style>
