<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Shown from "../characters/Shown.svelte";
  import { beginningOf } from "./excerpt";

  type Props = {
    text: string;
    /** What it is, for whoever hears the button and not what stands above it. */
    what: string;
    /** Its beginning stands somewhere else already. */
    folded?: boolean;
  };
  let { text, what, folded = false }: Props = $props();

  let whole = $state(false);
  const short = $derived(beginningOf(text) ?? (folded ? "" : undefined));
</script>

<!-- The beginning of a text, and all of it at a press. -->
<div>
  {#if whole || short === undefined}<p><Shown text={text.trim()} /></p>
  {:else if !folded}<p><Shown text={short} /></p>{/if}
  {#if short !== undefined}
    <Button small aria-expanded={whole} aria-label="{whole ? 'Show less' : 'Show all'}: {what}" onclick={() => (whole = !whole)}>
      {whole ? "Show less" : "Show all"}
    </Button>
  {/if}
</div>

<style>
  div {
    display: grid;
    justify-items: start;
    gap: 10px;
    min-width: 0;
  }
  p {
    margin: 0;
    max-width: 68ch;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
</style>
