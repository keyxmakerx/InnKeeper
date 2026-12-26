<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import LevelBadge from "./LevelBadge.svelte";
  import type { Level } from "./library";

  type Props = {
    title: string;
    line?: string;
    src?: string;
    href?: string;
    onclick?: () => void;
    /** Kept at the front. */
    pinned?: boolean;
    level?: Level;
    /** One `IconButton` at the end, such as for more. */
    corner?: Snippet;
  };

  let { title, line, src, href, onclick, pinned = false, level, corner }: Props = $props();
</script>

<!-- A story among others, small enough for two beside each other on a phone. -->
<div class={["tile", { cornered: corner }]}>
  <svelte:element
    this={href === undefined ? "button" : "a"}
    class="open"
    {href}
    type={href === undefined ? "button" : undefined}
    role={href === undefined ? undefined : "link"}
    {onclick}
  >
    <span class="cover">
      {#if src}<img {src} alt="" loading="lazy" decoding="async" />
      {:else}<span class="letter" aria-hidden="true">{[...title.trim()][0]?.toUpperCase()}</span>{/if}
    </span>
    <span class="words">
      <span class="title">{#if pinned}<Icon name="pin" size={14} /><span class="unseen">Pinned. </span>{/if}{title}</span>
      {#if line}<span class="line">{line}</span>{/if}
      {#if level}<span class="level"><LevelBadge {level} about="" /></span>{/if}
    </span>
  </svelte:element>
  {#if corner}<div class="corner">{@render corner()}</div>{/if}
</div>

<style>
  .tile {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    height: 100%;
  }
  .cornered {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .open {
    display: grid;
    grid-template-columns: 58px minmax(0, 1fr);
    gap: 9px;
    align-items: center;
    width: 100%;
    min-height: 58px;
    border-radius: var(--r-face);
    color: inherit;
    text-align: left;
    text-decoration: none;
  }
  .cover {
    display: block;
    width: 100%;
    height: 58px;
    overflow: hidden;
    border-radius: var(--r-face);
  }
  img {
    width: 100%;
    height: 100%;
    animation: fade 0.6s ease-out;
    transition: filter 0.3s;
  }
  .letter {
    display: grid;
    place-items: center;
    height: 100%;
    background: color-mix(in oklab, var(--acc) 24%, var(--bg));
    font: 600 26px/1 var(--head);
  }
  .open:active {
    opacity: 0.7;
  }
  .open:hover img {
    filter: brightness(1.12) saturate(1.06);
  }
  .title,
  .line {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    overflow-wrap: anywhere;
  }
  .title {
    -webkit-line-clamp: 3;
    line-clamp: 3;
    font: 600 15px/1.18 var(--ui);
  }
  .open:hover .title {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .title > :global(svg) {
    display: inline;
    margin-right: 4px;
    vertical-align: -2px;
    color: var(--gold);
  }
  .line {
    -webkit-line-clamp: 2;
    line-clamp: 2;
    margin-top: 2px;
    color: var(--mut);
    font-size: 13px;
    line-height: 1.25;
  }
  .level {
    display: block;
    margin-top: 5px;
  }
  .corner {
    align-self: center;
  }
  .corner :global(button) {
    width: 28px;
    height: 44px;
  }
  /* Room for a thumb. It reaches into the space between two stories. */
  @media (max-width: 640px) {
    .corner {
      margin-right: -8px;
    }
    .corner :global(button) {
      width: 40px;
    }
  }
</style>
