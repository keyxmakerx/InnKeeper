<script lang="ts">
  import type { Accent } from "./theme";
  import Portrait from "./Portrait.svelte";

  type Props = {
    title: string;
    /** Under the title, such as who made it. */
    line?: string;
    src?: string;
    cast?: readonly { name: string; src?: string; accent?: Accent }[];
    href?: string;
    onclick?: () => void;
  };

  let { title, line, src, cast = [], href, onclick }: Props = $props();
  const shown = $derived(cast.slice(0, 4));
</script>

<svelte:element
  this={href === undefined ? "button" : "a"}
  class="window"
  {href}
  type={href === undefined ? "button" : undefined}
  role={href === undefined ? undefined : "link"}
  {onclick}
>
  <span class="view">
    {#if src}<img {src} alt="" loading="lazy" decoding="async" />{/if}
    <span class="cast">
      {#each shown as one, index (index)}
        <Portrait {...one} size="small" />
      {/each}
    </span>
  </span>
  <span class="title">{title}</span>
  {#if line || cast.length}
    <span class="line">
      {[line, cast.length && `cast of ${cast.length}`].filter(Boolean).join(", ")}
    </span>
  {/if}
</svelte:element>

<style>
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
    border-radius: 4px;
    background: var(--wine);
  }
  img {
    width: 100%;
    height: 100%;
    border-radius: 4px;
  }
  .cast {
    position: absolute;
    bottom: -10px;
    left: 10px;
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
    font: 700 21px/1.12 var(--head);
  }
  .window:hover .title {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .line {
    color: var(--mut);
    font-size: 14px;
  }
</style>
