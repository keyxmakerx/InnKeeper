<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = {
    title: string;
    /** Beside the title, for an `UndoButton`. */
    undo?: Snippet;
    children: Snippet;
  };

  let { title, undo, children }: Props = $props();
</script>

<!-- One matter in the side column of an `OpenPiece`. -->
<section>
  <div class="top">
    <h3>{title}</h3>
    {@render undo?.()}
  </div>
  {@render children()}
</section>

<style>
  section {
    min-width: 0;
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 10px;
    min-height: 28px;
    margin-bottom: 4px;
  }
  h3 {
    margin: 0;
    font: 700 15px/1.3 var(--ui);
  }
</style>
