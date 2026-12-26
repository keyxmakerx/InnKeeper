<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    look?: "info" | "warning" | "problem";
    title?: string;
    children: Snippet;
  };

  let { look = "info", title, children }: Props = $props();
</script>

<!-- A problem is read aloud when it appears. The others wait their turn. -->
<div class={["notice", look]} role={look === "problem" ? "alert" : undefined}>
  <Icon name={look === "info" ? "info" : "warning"} size={20} />
  <div>
    {#if title}<strong>{title}</strong>{/if}
    {@render children()}
  </div>
</div>

<style>
  .notice {
    display: flex;
    gap: 12px;
    padding: 12px 16px;
    border-radius: var(--r);
    border-top: var(--slip) solid var(--slip-of, var(--ink));
    background: var(--soft);
    --knob: var(--knob-raised);
    line-height: 1.4;
  }
  .notice :global(svg) {
    margin-top: 2px;
    color: var(--acc);
  }
  .notice :global(.button) {
    margin-top: 8px;
  }
  strong {
    display: block;
  }
  .warning {
    --slip-of: var(--onmark);
    background: var(--mark);
    color: var(--onmark);
  }
  .warning :global(svg) {
    color: inherit;
  }
  .problem {
    --slip-of: var(--bad);
  }
  .problem :global(svg),
  .problem strong {
    color: var(--bad);
  }
</style>
