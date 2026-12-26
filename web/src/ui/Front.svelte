<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    title: string;
    /** Under it, in a few words. */
    line?: string;
    src?: string;
    /** For somebody, whose face is in the upper part of the picture. */
    tall?: boolean;
    /** Where the page before this one is, for a page further in. */
    back?: { label: string; href: string };
    /** The page's own heading, unless it has one above. */
    level?: "h1" | "h2";
    /** Beside the title, such as a `LevelBadge`. */
    badge?: Snippet;
    /** Below the picture: what to do here, one main button first. */
    children?: Snippet;
  };

  let { title, line, src, tall = false, back, level = "h1", badge, children }: Props = $props();
</script>

<!-- The top of a page: a picture as wide as the page, its name at the foot of it, and
     what to do below. It belongs first in a page that has the padding of `Frame`. -->
<header class={["front", { tall }]}>
  <div class="scene">
    <div class={["art", { unlit: !src }]}>{#if src}<img {src} alt="" />{/if}</div>
    {#if back}
      <a class="back darkroom" href={back.href}><Icon name="back" size={20} /><span>{back.label}</span></a>
    {/if}
  </div>
  <div class="name">
    <svelte:element this={level} class="title" tabindex="-1">{title}</svelte:element>
    {#if line || badge}<div class="line">{@render badge?.()}{#if line}<p>{line}</p>{/if}</div>{/if}
  </div>
  {#if children}<div class="do">{@render children()}</div>{/if}
</header>

<style>
  .front {
    /* The padding of the page around it. */
    --side: 28px;
    --above: 24px;
    /* How far the name reaches up into the picture. */
    --into: 84px;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .scene {
    position: relative;
    margin: calc(var(--above) * -1) calc(var(--side) * -1) 0;
  }
  .art {
    position: relative;
    height: clamp(230px, 40vh, 380px);
    overflow: hidden;
  }
  .tall .art {
    height: clamp(300px, 52vh, 520px);
  }
  /* It ends in the colour of the page, where the name begins. */
  .art::after {
    content: "";
    position: absolute;
    inset: 0;
    background: var(--veil);
  }
  img {
    width: 100%;
    height: 100%;
    object-position: 50% 55%;
    animation: fade 0.6s ease-out;
  }
  .tall img {
    object-position: 50% 12%;
  }
  .back {
    position: absolute;
    top: 12px;
    left: 14px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 16px 0 11px;
    border-radius: var(--r-knob);
    background: color-mix(in srgb, var(--night) 80%, #0000);
    color: #fff;
    font: 600 var(--label-size) / 1.2 var(--knob-font);
    text-decoration: none;
  }
  .name {
    position: relative;
    z-index: 1;
    max-width: 760px;
    margin-top: calc(var(--into) * -1);
  }
  .title {
    font-size: 38px;
    line-height: 1.03;
    outline: 0;
    overflow-wrap: anywhere;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    margin-top: 5px;
  }
  p {
    max-width: 62ch;
    color: var(--mut);
    overflow-wrap: anywhere;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-top: 16px;
  }
  @media (max-width: 640px) {
    .front {
      --side: 16px;
      --above: 16px;
      --into: 72px;
    }
    .art {
      height: 290px;
    }
    .tall .art {
      height: 390px;
    }
    .title {
      font-size: 31px;
    }
  }
</style>
