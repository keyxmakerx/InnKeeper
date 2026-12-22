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
<header class="banner darkroom unlit">
  {#if src}<img {src} alt="" />{/if}
  <div class={["over", { shaded: src }]}>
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
    min-height: 250px;
    overflow: hidden;
    border-radius: 12px;
    color: #fff;
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .over {
    position: relative;
    display: grid;
    align-content: end;
    justify-items: start;
    gap: 6px;
    padding: 26px 28px;
  }
  .shaded {
    background: linear-gradient(180deg, #1a0a1000 10%, #1a0a10a8 55%, #1a0a10eb);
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
    overflow-wrap: anywhere;
    outline: 0;
    text-shadow: 0 1px 12px #000a;
  }
  .line {
    max-width: 56ch;
    font-size: 17px;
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
      min-height: 210px;
    }
    .over {
      padding: 18px 18px 20px;
    }
  }
</style>
