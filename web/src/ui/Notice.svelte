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
    border-radius: calc(var(--r) + 2px);
    background: linear-gradient(90deg, color-mix(in srgb, var(--glow, var(--acc)) 20%, var(--soft)), var(--soft) 45%);
  }
  .notice :global(svg) {
    margin-top: 2px;
    color: var(--acc);
  }
  strong {
    display: block;
  }
  .warning {
    --glow: var(--brass);
    background: linear-gradient(90deg, color-mix(in srgb, var(--brass) 26%, var(--mark)), var(--mark) 45%);
    color: var(--onmark);
  }
  .warning :global(svg) {
    color: inherit;
  }
  .problem {
    --glow: var(--bad);
  }
  .problem :global(svg),
  .problem strong {
    color: var(--bad);
  }
</style>
