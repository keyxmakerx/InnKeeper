<script lang="ts" module>
  // Carried from one page to the next, so that the scene does not start over.
  let latest = 0;
</script>

<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import { playScenes, type Show } from "./scene-paint";
  import { scenes } from "./scenes";

  type Props = {
    /** Stands at the top, such as the `Brand`. */
    top?: Snippet;
    /** Stands on the picture, above the choice of scene. */
    children?: Snippet;
    /** On a phone, only the picture and the button that stops it. The words and the
        choice of scene need the room for something else there. */
    calm?: boolean;
  };

  let { top, children, calm = false }: Props = $props();

  let canvas = $state<HTMLCanvasElement>();
  let number = $state(latest);
  let moving = $state(false);
  let show = $state.raw<Show>();
  const scene = $derived(scenes[number]!);

  onMount(() => {
    let gone = false;
    moving = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    playScenes(canvas!, scenes, { first: number, moving, onscene: seen, onlost: () => (show = undefined) }).then(
      (found) => {
        if (gone) found?.stop();
        else show = found;
      },
      // The still picture is there without it.
      () => {},
    );
    return () => {
      gone = true;
      show?.stop();
    };
  });

  function seen(next: number) {
    number = latest = next;
  }

  function pick(next: number) {
    if (!show) return seen(next);
    show.go(next).catch(() => {});
  }

  function pause() {
    moving = !moving;
    show?.move(moving);
  }
</script>

<!-- Painted scenes that move and take turns. Always dark, because words stand on the picture. -->
<div class={["show darkroom", { calm }]}>
  <img src={scene.src} alt="" style:object-position="{scene.focus * 100}% 50%" />
  <canvas bind:this={canvas} class={{ ready: show }} aria-hidden="true"></canvas>
  <div class="shade">
    <div class="top">{@render top?.()}</div>
    <div class="words">
      {#if children}<div class="said">{@render children()}</div>{/if}
      <div class="pick" role="group" aria-label="Scene">
        {#each scenes as one, index (one.src)}
          <button
            type="button"
            class="door"
            aria-label={one.name}
            title={one.name}
            aria-pressed={index === number}
            onclick={() => pick(index)}><img src={one.small} alt="" /></button
          >
        {/each}
        {#if show}
          <button
            type="button"
            class="pause"
            aria-label={moving ? "Pause the scenes" : "Play the scenes"}
            onclick={pause}><Icon name={moving ? "pause" : "play"} /></button
          >
        {/if}
      </div>
    </div>
  </div>
</div>

<style>
  .show {
    position: relative;
    height: 100%;
    overflow: hidden;
    background: var(--night);
    color: var(--onwine);
  }
  .show > img,
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  canvas {
    visibility: hidden;
  }
  .ready {
    visibility: visible;
  }
  .shade {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    background: linear-gradient(
      color-mix(in srgb, var(--night) 70%, #0000),
      #0000 22% 44%,
      color-mix(in srgb, var(--night) 85%, #0000) 74%,
      color-mix(in srgb, var(--night) 92%, #0000)
    );
  }
  /* Above a fade that the page may lay over the picture. */
  .top,
  .words {
    position: relative;
    z-index: 1;
  }
  .top {
    padding: 30px 40px;
  }
  /* A page whose picture reaches under something else says how far. */
  .words {
    margin-top: auto;
    padding: 0 calc(40px + var(--beside, 0px)) calc(32px + var(--below, 0px)) 40px;
    text-shadow: 0 1px 8px #000;
  }
  .pick {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 10px;
    margin-top: 20px;
  }
  .door {
    overflow: hidden;
    width: 46px;
    height: 54px;
    border: 2px solid #ffffff80;
    border-radius: var(--r-pic);
  }
  .door img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    opacity: 0.75;
  }
  .door:hover img,
  [aria-pressed="true"] img {
    opacity: 1;
  }
  [aria-pressed="true"] {
    border-color: var(--lamplight);
    box-shadow: 0 0 0 2px var(--lamplight);
  }
  .pause {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    margin-left: 4px;
    border: 2px solid #ffffff80;
    border-radius: var(--r);
    background: #0009;
    color: #fff;
  }
  .pause:hover {
    background: #000c;
  }
  button:focus-visible {
    outline-color: #fff;
    outline-offset: 3px;
  }
  @media (max-width: 820px) {
    .top {
      padding: 14px 16px;
    }
    .words {
      padding: 0 calc(16px + var(--beside, 0px)) calc(16px + var(--below, 0px)) 16px;
    }
    .pick {
      gap: 9px;
      margin-top: 12px;
    }
    .door {
      width: 44px;
      height: 48px;
    }
    .calm .said,
    .calm .door {
      display: none;
    }
    .calm .words {
      position: static;
      padding: 0;
    }
    .calm .pause {
      position: absolute;
      z-index: 1;
      top: 10px;
      right: 12px;
    }
  }
</style>
