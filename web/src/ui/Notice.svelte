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
    border-left: 4px solid var(--acc);
    border-radius: 0 var(--r) var(--r) 0;
    background: var(--soft);
  }
  .notice :global(svg) {
    margin-top: 2px;
    color: var(--acc);
  }
  strong {
    display: block;
  }
  .warning {
    border-color: var(--brass);
    background: var(--mark);
    color: var(--onmark);
  }
  .warning :global(svg) {
    color: inherit;
  }
  .problem {
    border-color: var(--bad);
  }
  .problem :global(svg),
  .problem strong {
    color: var(--bad);
  }
</style>
