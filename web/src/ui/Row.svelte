<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons";
  import { unfold } from "./motion";

  type Props = {
    title: string;
    /** Under the title: how things stand now. */
    line?: string;
    icon?: IconName;
    /** Needs attention, such as a passkey that was never tried. */
    warn?: boolean;
    /** At the end of the line, beside the arrow, such as who knows a memory. */
    end?: Snippet;
  } & (
    | { open?: boolean; children: Snippet; href?: never; current?: never }
    /** Leads somewhere instead. `current` is the page that is open beside the list. */
    | { href: string; current?: boolean; open?: never; children?: never }
  );

  let { title, line, icon, open = $bindable(false), warn = false, end, children, href, current }: Props = $props();
  const id = $props.id();
</script>

{#snippet inside()}
  {#if icon}<span class="icon"><Icon name={icon} size={20} /></span>{/if}
  <span class="words">
    <span class="title">{title}</span>
    {#if line}<span class="line">{line}</span>{/if}
  </span>
  {#if end}<span class="end">{@render end()}</span>{/if}
  <span class="arrow"><Icon name="next" /></span>
{/snippet}

<!-- One thing in a list. It unfolds where it stands, or leads to its page. -->
<div class={["row", { open, warn, current }]}>
  {#if href !== undefined}
    <a class="head" {href} aria-current={current ? "page" : undefined}>{@render inside()}</a>
  {:else}
    <button type="button" class="head" aria-expanded={open} aria-controls="{id}-in" onclick={() => (open = !open)}>
      {@render inside()}
    </button>
    <div id="{id}-in">
      {#if open}<div class="in" transition:unfold>{@render children?.()}</div>{/if}
    </div>
  {/if}
</div>

<style>
  .row {
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 14px;
    width: 100%;
    min-height: 56px;
    padding: 9px 4px;
    color: inherit;
    text-align: left;
    text-decoration: none;
  }
  /* Something says at once that it was tapped. */
  .head:active {
    background: color-mix(in srgb, var(--ink) 14%, #0000);
  }
  .current {
    background: linear-gradient(90deg, color-mix(in srgb, var(--acc) 16%, #0000), #0000);
  }
  .current .title,
  .current .icon {
    color: var(--acc);
  }
  .words {
    flex: 1;
    min-width: 0;
  }
  .title,
  .line {
    display: block;
    overflow-wrap: anywhere;
  }
  .title {
    font: 600 var(--label-size) / 1.3 var(--knob-font);
  }
  .head:hover .title {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .line {
    color: var(--mut);
    font-size: 13.5px;
    line-height: 1.4;
  }
  .warn .line {
    color: var(--bad);
  }
  .icon,
  .arrow {
    display: grid;
    flex: none;
    color: var(--mut);
  }
  .warn .icon {
    color: var(--bad);
  }
  .end {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
  }
  .arrow {
    transition: rotate 0.28s var(--ease);
  }
  .open .arrow {
    rotate: 90deg;
  }
  .in {
    padding: 2px 4px 20px;
  }
</style>
