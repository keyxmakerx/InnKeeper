<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "../ui/Button.svelte";

  let { text, children }: { text: string; children: Snippet } = $props();
  let said = $state("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      said = "Copied.";
    } catch {
      // Browsers allow it only on https and on localhost.
      said = "Your browser did not allow it. Select the text and copy it yourself.";
    }
  }
</script>

<!-- Says so here and not in a toast, which a dialog would cover. -->
<div>
  <Button icon="copy" onclick={copy}>{@render children()}</Button>
  <span role="status">{said}</span>
</div>

<style>
  div {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
  }
  span {
    color: var(--mut);
  }
</style>
