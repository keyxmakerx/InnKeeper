<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "./Button.svelte";

  type Props = {
    /** How many are chosen. */
    count: number;
    /** All of them that show are chosen already. */
    all: boolean;
    onall: () => void;
    ondone: () => void;
    /** What can be done with them. */
    children: Snippet;
  };
  let { count, all, onall, ondone, children }: Props = $props();
</script>

<!-- Stays in sight while several things of a long list are chosen. -->
<div class="bar" role="group" aria-label="What to do with those you choose">
  <p role="status">{count ? `${count} chosen` : "Tap to choose"}</p>
  <Button small disabled={all} onclick={onall}>All</Button>
  <Button small onclick={ondone}>Done</Button>
  {@render children()}
</div>

<style>
  @media (max-width: 480px) {
    .bar :global(button) {
      padding-inline: 11px;
    }
  }
  .bar {
    position: sticky;
    z-index: 5;
    bottom: 10px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    border: 1px solid var(--edge);
    border-radius: var(--r);
    background: var(--panel);
    box-shadow: 0 6px 24px #0005;
  }
  p {
    flex: 1 1 74px;
    font-weight: 600;
  }
</style>
