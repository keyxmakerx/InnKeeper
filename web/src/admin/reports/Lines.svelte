<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import { type Line, nextStep } from "./everything";

  let { label, lines }: { label: string; lines: Line[] } = $props();
  // The page is made anew for each thing that is read.
  // svelte-ignore state_referenced_locally
  let shown = $state(nextStep(lines, 0));
  const left = $derived(lines.length - shown);
</script>

<ul class="lines" aria-label={label}>
  {#each lines.slice(0, shown) as { depth, label, text }, at (at)}
    <li class={{ name: text === undefined }} style:--depth={Math.min(depth, 6)}>
      <span class="label">{label}</span>
      {#if text !== undefined}<span class="text" dir="auto">{text}</span>{/if}
    </li>
  {/each}
</ul>
{#if left > 0}
  <div class="more">
    <Button onclick={() => (shown = nextStep(lines, shown))}>Show more</Button>
    <span>{left.toLocaleString("en")} more lines</span>
  </div>
{/if}

<style>
  .lines li {
    display: grid;
    gap: 2px;
    padding: 8px 0 8px calc(var(--depth) * 12px);
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  .label {
    color: var(--mut);
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }
  .name .label {
    color: inherit;
    font-weight: 600;
  }
  .text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
    color: var(--mut);
  }
</style>
