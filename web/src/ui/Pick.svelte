<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    /** Whether several are being chosen. Otherwise the card is as it always is. */
    picking: boolean;
    /** What it is, read aloud. */
    name: string;
    chosen: boolean;
    onchange: (chosen: boolean) => void;
    /** The card. While several are chosen a tap on it chooses it. */
    children: Snippet;
  };
  let { picking, name, chosen, onchange, children }: Props = $props();
</script>

<div class={["pick", { picking, chosen: picking && chosen }]}>
  <div class="card" inert={picking}>{@render children()}</div>
  {#if picking}
    <label>
      <input
        type="checkbox"
        aria-label={name}
        checked={chosen}
        onchange={(event) => onchange(event.currentTarget.checked)}
      />
      <span class="mark">{#if chosen}<Icon name="done" size={18} />{/if}</span>
    </label>
  {/if}
</div>

<style>
  .pick {
    position: relative;
    height: 100%;
    min-width: 0;
  }
  .card {
    height: 100%;
  }
  .picking .card {
    transition: opacity var(--quick);
  }
  .picking:not(.chosen) .card {
    opacity: 0.78;
  }
  label {
    position: absolute;
    z-index: 2;
    inset: 0;
    border-radius: var(--r-face);
    cursor: pointer;
  }
  /* Around the card, so that it lies on none of its words. */
  .chosen label::before {
    content: "";
    position: absolute;
    inset: -5px;
    border: 3px solid var(--acc);
    border-radius: inherit;
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  label:has(:focus-visible) {
    outline: 2px solid var(--acc);
    outline-offset: 2px;
  }
  .mark {
    position: absolute;
    top: 8px;
    left: 8px;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border: 2px solid var(--edge);
    border-radius: min(var(--r), 8px);
    background: var(--panel);
  }
  .chosen .mark {
    border-color: var(--fill);
    background: var(--fill);
    color: var(--onfill);
  }
</style>
