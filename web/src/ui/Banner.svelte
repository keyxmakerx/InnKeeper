<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = {
    title: string;
    /** Above the title, such as "A story to try". */
    kind?: string;
    /** Under it: what it is about, in a few words. */
    line?: string;
    src?: string;
    /** The page's own heading, unless the page has one above it. */
    level?: "h1" | "h2" | "h3";
    /** Buttons under the words. */
    children?: Snippet;
  };

  let { title, kind, line, src, level = "h1", children }: Props = $props();
</script>

<!-- The top of a page about one story or scene: its picture, with its name on it. -->
<header class="banner darkroom comes">
  <div class={["view", "melts", { unlit: !src, shaded: src }]}>{#if src}<img {src} alt="" />{/if}</div>
  <div class="over">
    {#if kind}<p class="kind">{kind}</p>{/if}
    <svelte:element this={level} class="title" tabindex="-1">{title}</svelte:element>
    {#if line}<p class="line">{line}</p>{/if}
    {#if children}<div class="do">{@render children()}</div>{/if}
  </div>
</header>

<style>
  .banner {
    position: relative;
    display: grid;
    width: 100%;
    min-height: 290px;
    color: #fff;
  }
  /* Wider than the words, and fading out on every side but the top. */
  .view {
    --melt: 72px;
    position: absolute;
    inset: 0 -14px;
    overflow: hidden;
    border-radius: var(--r-big) var(--r-big) 0 0;
    mask-image:
      linear-gradient(#000 calc(100% - var(--melt)), #0000),
      linear-gradient(90deg, #0000, #000 22px calc(100% - 22px), #0000);
    mask-composite: intersect;
  }
  img {
    width: 100%;
    height: 100%;
  }
  .over {
    position: relative;
    display: grid;
    align-content: end;
    justify-items: start;
    gap: 6px;
    padding: 26px 28px 64px;
  }
  .shaded::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, #0000 10%, color-mix(in srgb, var(--night) 66%, #0000) 55%, color-mix(in srgb, var(--night) 92%, #0000));
  }
  .kind {
    color: var(--lamplight);
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .title {
    max-width: 22ch;
    font-size: 29px;
    overflow-wrap: anywhere;
    outline: 0;
    text-shadow: 0 1px 12px #000a;
  }
  .line {
    max-width: 56ch;
    font-size: 16px;
    text-shadow: 0 1px 8px #000c;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 10px;
  }
  @media (max-width: 640px) {
    .banner {
      min-height: 260px;
    }
    .view {
      --melt: 60px;
      inset: -18px -16px 0;
      border-radius: 0;
      mask-image: linear-gradient(#000 calc(100% - var(--melt)), #0000);
    }
    .over {
      padding: 18px 6px 54px;
    }
  }
</style>
