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
    open?: boolean;
    /** Needs attention, such as a passkey that was never tried. */
    warn?: boolean;
    /** At the end of the line, beside the arrow, such as who knows a memory. */
    end?: Snippet;
    children: Snippet;
  };

  let { title, line, icon, open = $bindable(false), warn = false, end, children }: Props = $props();
  const id = $props.id();
</script>

<!-- One thing in a list that unfolds where it stands. -->
<div class={["row", { open, warn }]}>
  <button type="button" aria-expanded={open} aria-controls="{id}-in" onclick={() => (open = !open)}>
    {#if icon}<span class="icon"><Icon name={icon} size={20} /></span>{/if}
    <span class="words">
      <span class="title">{title}</span>
      {#if line}<span class="line">{line}</span>{/if}
    </span>
    {#if end}<span class="end">{@render end()}</span>{/if}
    <span class="arrow"><Icon name="next" /></span>
  </button>
  <div id="{id}-in">
    {#if open}<div class="in" transition:unfold>{@render children()}</div>{/if}
  </div>
</div>

<style>
  .row {
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  button {
    display: flex;
    align-items: center;
    gap: 14px;
    width: 100%;
    min-height: 56px;
    padding: 9px 4px;
    text-align: left;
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
  button:hover .title {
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
