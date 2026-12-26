<script lang="ts">
  import { type MapTheme, paints, styleOf } from "../../ui/map-themes";

  type Props = {
    label: string;
    theme: MapTheme;
    /** The name of one of the theme's colours, any as "#rrggbb", or empty. */
    value: string;
    /** What it is called when it has none of its own. Empty if it always has one. */
    usual?: string;
    onchange: (colour: string) => void;
  };
  let { label, theme, value, usual = "As usual", onchange }: Props = $props();

  const names: Record<(typeof paints)[number], string> = {
    back: "Around it",
    land: "Ground",
    shore: "Shore",
    way: "Ways",
    wall: "Walls",
    roof: "Roofs",
    leaf: "Leaves",
    dark: "Dark leaves",
    hill: "Hills",
    water: "Water",
    trunk: "Wood",
    stone: "Stone",
    lamp: "Lamp",
  };
  const isOwn = $derived(/^#[\da-f]{6}$/i.test(value));
</script>

<fieldset style={styleOf(theme)}>
  <legend>{label}</legend>
  <div>
    {#if usual}
      <button type="button" class="usual" aria-pressed={!value} onclick={() => onchange("")}>
        {usual}
      </button>
    {/if}
    {#each paints.filter((one) => one !== "back") as one (one)}
      <button
        type="button"
        aria-label={names[one]}
        title={names[one]}
        aria-pressed={value === one}
        style:background="var(--m-{one})"
        onclick={() => onchange(one)}
      ></button>
    {/each}
  </div>
  <label>
    <input
      type="color"
      value={isOwn ? value : "#c46a4a"}
      oninput={(event) => onchange(event.currentTarget.value)}
    />
    {isOwn ? "Your own colour" : "Any colour"}
  </label>
</fieldset>

<style>
  fieldset {
    display: grid;
    gap: 8px;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 6px;
    font-weight: 600;
  }
  div {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  button {
    width: 44px;
    height: 44px;
    border: 2px solid var(--edge);
    border-radius: var(--r);
  }
  .usual {
    width: auto;
    padding: 0 12px;
    background: var(--card);
  }
  button[aria-pressed="true"] {
    outline: 3px solid var(--acc);
    outline-offset: 2px;
  }
  label {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
  }
  input {
    width: 44px;
    height: 36px;
  }
</style>
