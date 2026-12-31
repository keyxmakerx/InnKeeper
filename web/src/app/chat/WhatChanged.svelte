<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import { address } from "../shell/address";
  import type { Playing } from "./playing.svelte";
  import { mayHaveChanged } from "./scribe";

  let { playing, event }: { playing: Playing; event: string } = $props();
  const { story, memory } = $derived(playing);
  const isOffered = $derived(mayHaveChanged(story, event));

  let busy = $state(false);
  /** How many wait for a yes, or why nobody could say. */
  let came = $state<number | string>();

  async function ask() {
    if (busy) return;
    busy = true;
    came = undefined;
    came = await memory.whatChanged(event);
    busy = false;
  }
</script>

<!-- Asked by hand, for what has not been asked by itself or is worth a second look. -->
{#if isOffered}
  <Button small {busy} onclick={ask}>Did something change for good?</Button>
  <p>The Scribe reads what happened and suggests what should stay. One request, and nothing changes without your yes.</p>
  <p role="status">
    {#if typeof came === "string"}{came}
    {:else if came === 0}Nothing new that lasts.
    {:else if came}
      {came === 1 ? "One thing waits" : `${came} things wait`} for your yes under
      <a href={address.worth(story.id)}>Worth a look</a>.
    {/if}
  </p>
{/if}

<style>
  p {
    color: var(--mut);
    font-size: 15px;
  }
  p:empty {
    display: none;
  }
</style>
