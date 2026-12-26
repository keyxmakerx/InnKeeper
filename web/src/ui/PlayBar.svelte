<script lang="ts">
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons";

  type Go = { onclick?: () => void; href?: string };
  type Place = { icon: IconName; word: string; label?: string } & Go;
  type Props = {
    onhere: () => void;
    /** Writes the newest reply once more. Leave out while there is none. */
    onagain?: () => void;
    /** Stands in the place of "Again", for whoever can never have a reply written again. */
    second?: Place;
    /**
     * Lets the characters talk among themselves, holds them, or lets them go on.
     * Leave `onclick` out while there is nothing to press.
     */
    play: { state: "ready" | "going" | "held"; onclick?: () => void };
    /** Somebody writes. */
    busy?: boolean;
    /** Leave out while nobody will answer any more. */
    onnudge?: () => void;
    /** The last place: the map, or what else is worth one tap where a story has none. */
    last: Place;
  };

  let { onhere, onagain, second, play, busy = false, onnudge, last }: Props = $props();
  const words = { ready: "Let them talk", going: "Pause", held: "Continue" } as const;
</script>

{#snippet inside(icon: IconName, word: string)}<Icon name={icon} size={23} /><span>{word}</span>{/snippet}
{#snippet way({ icon, word, label, href, onclick }: Place)}
  {#if href}
    <a {href} aria-label={label}>{@render inside(icon, word)}</a>
  {:else}
    <button type="button" aria-haspopup="dialog" aria-label={label} {onclick}>{@render inside(icon, word)}</button>
  {/if}
{/snippet}

<!-- Under the thumb: the five things one does most while playing. -->
<div class="playbar" role="group" aria-label="While you play">
  <button type="button" aria-haspopup="dialog" onclick={onhere}>{@render inside("people", "Here")}</button>
  {#if second}
    {@render way(second)}
  {:else}
    <button type="button" disabled={!onagain} title="Write the newest reply again" onclick={onagain}>{@render inside("retry", "Again")}</button>
  {/if}
  <button
    type="button"
    class={["go", { busy }]}
    aria-label={words[play.state]}
    title={words[play.state]}
    disabled={!play.onclick}
    onclick={play.onclick}><Icon name={play.state === "going" ? "pause" : "play"} size={28} /></button
  >
  {#if onnudge}
    <button type="button" aria-haspopup="dialog" aria-label="Nudge the next reply" title="Nudge the next reply" onclick={onnudge}>{@render inside("idea", "Nudge")}</button>
  {:else}
    <!-- Its place stays, so that the round button is in the middle. -->
    <span></span>
  {/if}
  {@render way(last)}
</div>

<style>
  .playbar {
    position: relative;
    z-index: 2;
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    align-items: center;
    padding: 6px 10px calc(8px + env(safe-area-inset-bottom));
  }
  button,
  a {
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 2px;
    min-height: 54px;
    border-radius: var(--r);
    color: var(--mut);
    font: 500 var(--tab-size) / 1.2 var(--knob-font);
    text-decoration: none;
  }
  button:hover:not(:disabled),
  a:hover {
    color: var(--ink);
  }
  .go {
    position: relative;
    justify-self: center;
    width: 60px;
    height: 60px;
    border-radius: 50%;
    background: var(--fill);
    color: var(--onfill);
  }
  .go:hover:not(:disabled) {
    color: var(--onfill);
  }
  .go:active:not(:disabled) {
    scale: 0.95;
  }
  .go :global(svg) {
    fill: currentColor;
  }
  button:disabled {
    cursor: default;
  }
  button:disabled:not(.go) {
    opacity: 0.5;
  }
</style>
