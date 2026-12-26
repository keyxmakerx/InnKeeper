<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Button from "../../ui/Button.svelte";
  import MapDraft from "../../ui/MapDraft.svelte";
  import { NAME } from "../assistant/name";
  import { onMap } from "../assistant/onmap.svelte";
  import { opener } from "../assistant/opener.svelte";
  import type { MapDrafting } from "./drafting.svelte";

  type Props = {
    drafting: MapDrafting;
    /** The map is being changed, so there is a line to ask in. */
    asking: boolean;
    /** Goes back to the words. */
    onchange: (asked: string) => void;
  };
  let { drafting, asking, onchange }: Props = $props();

  onMount(() => {
    onMap.map = drafting;
  });
  $effect(() => {
    onMap.asking = asking;
  });
  onDestroy(() => {
    if (onMap.map === drafting) onMap.map = undefined;
    onMap.asking = false;
  });

  // The conversation would cover the draft, or its buttons.
  $effect(() => {
    if (drafting.draft) opener.open = false;
  });

  const talk = $derived(onMap.talk);
</script>

<!-- What the assistant says and drafts on the map. It stands above the bar with the tools. -->
{#if drafting.draft || drafting.leftOut.length || (asking && talk?.busy)}
  <div class="keeper">
    {#if drafting.leftOut.length}
      <div class="note" role="status">
        {#each drafting.leftOut.slice(0, 4) as line, index (index)}<p>{line}</p>{/each}
        {#if !drafting.draft}<Button small onclick={() => (drafting.leftOut = [])}>All right</Button>{/if}
      </div>
    {/if}
    {#if drafting.draft}
      <MapDraft
        asked={drafting.draft.asked}
        bind:steps={() => drafting.lines, (lines) => (drafting.lines = lines as typeof drafting.lines)}
        onkeep={() => drafting.keep()}
        onundo={() => drafting.drop()}
        onchange={() => onchange(drafting.drop())}
      />
    {:else if talk?.busy}
      <p class="goes" role="status">
        {NAME} asks {talk.choice?.name} at {talk.choice?.service}…
        <button type="button" onclick={() => talk.stop()}>Stop</button>
      </p>
    {/if}
  </div>
{/if}

<style>
  .keeper {
    display: grid;
    gap: 6px;
    width: min(100%, 540px);
    margin: 0 auto 6px;
  }
  .note,
  .goes {
    padding: 5px 14px;
    border-radius: var(--r);
    background: var(--panel);
    font-size: 14px;
    overflow-wrap: anywhere;
  }
  .goes {
    justify-self: center;
    max-width: 100%;
    color: var(--mut);
  }
  .goes button {
    min-height: 32px;
    padding: 0 6px;
    color: var(--ink);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .note {
    display: grid;
    gap: 4px;
    justify-items: start;
  }
</style>
