<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import LevelBadge from "./LevelBadge.svelte";
  import type { Level } from "./library";
  import type { Accent } from "./theme";
  import Portrait from "./Portrait.svelte";

  type Props = {
    title: string;
    /** Under the title, such as who made it. */
    line?: string;
    src?: string;
    cast?: readonly { name: string; src?: string; accent?: Accent }[];
    /** Whether `cast` is everybody. Otherwise the card does not count them. */
    whole?: boolean;
    href?: string;
    onclick?: () => void;
    /** Kept at the front. */
    pinned?: boolean;
    level?: Level;
    /** On the picture, at the top right: one `IconButton`, such as for more. */
    corner?: Snippet;
  };

  let { title, line, src, cast = [], whole = true, href, onclick, pinned = false, level, corner }: Props = $props();
  const shown = $derived(cast.slice(0, 4));
  const count = $derived(whole ? cast.length : 0);
</script>

<div class="card">
<svelte:element
  this={href === undefined ? "button" : "a"}
  class="window"
  {href}
  type={href === undefined ? "button" : undefined}
  role={href === undefined ? undefined : "link"}
  {onclick}
>
  <span class={["view", { unlit: !src }]}>
    {#if src}<img {src} alt="" loading="lazy" decoding="async" />{/if}
    {#if level}<span class={["level", { beside: corner }]}><LevelBadge {level} about="" /></span>{/if}
    <span class="cast">
      {#each shown as one, index (index)}
        <Portrait {...one} size="small" />
      {/each}
    </span>
  </span>
  <span class="title">{#if pinned}<Icon name="pin" size={17} /><span class="unseen">Pinned. </span>{/if}{title}</span>
  {#if line || count}
    <span class="line">
      {[line, count && `cast of ${count}`].filter(Boolean).join(", ")}
    </span>
  {/if}
</svelte:element>
{#if corner}<div class="corner darkroom">{@render corner()}</div>{/if}
</div>

<style>
  .card {
    position: relative;
    min-width: 0;
  }
  .corner {
    position: absolute;
    top: 6px;
    right: 6px;
    border-radius: var(--r);
    background: color-mix(in srgb, var(--night) 77%, #0000);
  }
  .corner :global(button) {
    display: grid;
    width: 44px;
    height: 44px;
    color: #fff;
  }
  .title > :global(svg) {
    margin-right: 6px;
    vertical-align: -2px;
    color: var(--gold);
  }
  .window {
    display: block;
    width: 100%;
    min-width: 0;
    color: inherit;
    text-align: left;
    text-decoration: none;
  }
  .view {
    position: relative;
    display: block;
    aspect-ratio: 16 / 9.5;
    border-radius: var(--r);
  }
  img {
    width: 100%;
    height: 100%;
    border-radius: inherit;
    animation: fade 0.6s ease-out;
    transition: filter 0.3s;
  }
  .window:hover img {
    filter: brightness(1.1) saturate(1.06);
  }
  .level {
    position: absolute;
    top: 8px;
    right: 8px;
  }
  .beside {
    right: 58px;
  }
  .cast {
    position: absolute;
    bottom: -10px;
    left: 14px;
    display: flex;
    gap: 4px;
  }
  .title,
  .line {
    display: block;
    overflow-wrap: anywhere;
  }
  .title {
    margin-top: 17px;
    font: 700 18px/1.15 var(--head);
  }
  .window:hover .title {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .line {
    color: var(--mut);
    font-size: 13.5px;
  }
</style>
