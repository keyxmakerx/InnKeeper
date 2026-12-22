<script lang="ts">
  import Button from "./Button.svelte";
  import { buildings, type Form, type OwnTheme, paints, styleOf, type ThemeId, themeOf, themes, type Tree, trees } from "./map-themes";
  import MapThing from "./MapThing.svelte";

  type Props = { theme: ThemeId; own?: OwnTheme };
  let { theme = $bindable(), own = $bindable({}) }: Props = $props();
  const id = $props.id();
  let changing = $state(false);
  const now = $derived(themeOf(theme, own));
  const changed = $derived(!!(own.tree || own.house || Object.keys(own.colours ?? {}).length));
  const names: Partial<Record<(typeof paints)[number], string>> = { back: "Around it", land: "Ground", way: "Ways", wall: "Walls", roof: "Roofs", leaf: "Plants", hill: "Hills", water: "Water" };
  const treeNames: Record<Tree, string> = { leafy: "Leafy", round: "Round", palm: "Palm", pine: "Pine", cactus: "Cactus", coral: "Coral", glass: "Under glass" };
  const houseNames: Record<Form, string> = { house: "House", block: "Tower block", flat: "Flat roof", dome: "Dome" };
</script>

{#snippet small(id: ThemeId, own: OwnTheme)}
  {const look = $derived(themeOf(id, own))}
  <svg viewBox="0 0 150 92" aria-hidden="true" style={styleOf(look)}>
    <rect class="back" width="150" height="92" />
    <ellipse class="shore" cx="74" cy="51" rx="66" ry="36" /><ellipse class="land" cx="74" cy="48" rx="62" ry="33" />
    <path class="way" d="M22 58Q60 40 84 56T132 44" />
    <g transform="translate(110 64) scale(.6)"><MapThing kind="water" /></g>
    <g transform="translate(36 38) scale(.8)"><MapThing kind="trees" tree={look.tree} /></g>
    <g transform="translate(77 38) scale(.95)"><MapThing kind="house" house={look.house} /></g>
    <g transform="translate(112 34) scale(.65)"><MapThing kind="hill" /></g>
    <g transform="translate(54 66) scale(.6)"><MapThing kind="trees" tree={look.tree} /></g>
  </svg>
{/snippet}

<!-- How a map looks: ready themes as small pictures, and what a person changes about one. -->
<fieldset class="themes">
  <legend>Theme</legend>
  {#each Object.entries(themes) as [value, { name }] (value)}
    <label><input type="radio" name={id} {value} checked={theme === value} onchange={() => { theme = value as ThemeId; own = {}; }} />{@render small(value as ThemeId, value === theme ? own : {})}<span>{name}{value === theme && changed ? ", changed" : ""}</span></label>
  {/each}
</fieldset>
{#if !changing}
  <Button icon="edit" onclick={() => (changing = true)}>Change this theme</Button>
{:else}
  <div class="own">
    <fieldset class="colours">
      <legend>Colours</legend>
      {#each Object.entries(names) as [name, label] (name)}
        <label><input type="color" value={now.day[name as "land"]} oninput={(event) => (own = { ...own, colours: { ...own.colours, [name]: event.currentTarget.value } })} />{label}</label>
      {/each}
    </fieldset>
    <fieldset class="forms">
      <legend>Trees</legend>
      {#each trees as one (one)}
        <label><input type="radio" name="{id}-tree" checked={now.tree === one} onchange={() => (own = { ...own, tree: one })} /><svg viewBox="-26 -28 52 52" aria-hidden="true" style={styleOf(now)}><MapThing kind="trees" tree={one} /></svg>{treeNames[one]}</label>
      {/each}
    </fieldset>
    <fieldset class="forms">
      <legend>Buildings</legend>
      {#each buildings as one (one)}
        <label><input type="radio" name="{id}-house" checked={now.house === one} onchange={() => (own = { ...own, house: one })} /><svg viewBox="-26 -28 52 52" aria-hidden="true" style={styleOf(now)}><MapThing kind="house" house={one} /></svg>{houseNames[one]}</label>
      {/each}
    </fieldset>
    <p>The dark colours follow by themselves.</p>
    {#if changed}<Button icon="undo" onclick={() => (own = {})}>As it was</Button>{/if}
  </div>
{/if}

<style>
  legend {
    margin-bottom: 8px;
    font: 600 20px/1.2 var(--head);
  }
  .themes {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
    gap: 10px;
    margin-bottom: 14px;
  }
  label {
    position: relative;
    cursor: pointer;
    font-weight: 600;
  }
  .themes label {
    display: grid;
    gap: 4px;
    text-align: center;
  }
  input[type="radio"] {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }
  .themes svg {
    display: block;
    width: 100%;
    border-radius: 14px;
    box-shadow: 0 1px 8px #0002;
  }
  :has(> :checked) svg {
    outline: 3px solid var(--acc);
    outline-offset: 2px;
  }
  label:has(:focus-visible) {
    outline: 3px solid var(--acc);
    outline-offset: 6px;
    border-radius: 14px;
  }
  .back {
    fill: var(--m-back);
  }
  .shore {
    fill: var(--m-shore);
    filter: blur(3px);
  }
  .land {
    fill: var(--m-land);
    filter: blur(1px);
  }
  .way {
    fill: none;
    stroke: var(--m-way);
    stroke-dasharray: 1 6;
    stroke-linecap: round;
    stroke-width: 2.5px;
  }
  .own {
    display: grid;
    justify-items: start;
    gap: 18px;
  }
  .own fieldset {
    width: 100%;
  }
  .colours {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
    gap: 6px;
  }
  .colours label {
    display: flex;
    align-items: center;
    gap: 9px;
    min-height: 44px;
  }
  input[type="color"] {
    width: 44px;
    height: 36px;
    padding: 0;
    overflow: hidden;
    border: 1.5px solid var(--edge);
    border-radius: 10px;
    background: none;
    cursor: pointer;
  }
  input[type="color"]::-webkit-color-swatch-wrapper {
    padding: 0;
  }
  input[type="color"]::-webkit-color-swatch {
    border: 0;
  }
  .forms {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
    gap: 8px;
  }
  .forms label {
    display: grid;
    justify-items: center;
    gap: 4px;
    font-size: 14px;
    text-align: center;
  }
  .forms svg {
    width: 62px;
    border-radius: 12px;
    background: var(--m-land);
  }
  p {
    color: var(--mut);
    font-size: 15px;
  }
</style>
