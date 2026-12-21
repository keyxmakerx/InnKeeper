<script lang="ts">
  import IconButton from "./IconButton.svelte";
  import { readSpeech, type Run } from "./speech";

  type Props = {
    text: string;
    /** Copies an address. Without it, addresses are only text. */
    oncopy?: (address: string) => void;
  };

  let { text, oncopy }: Props = $props();
  const paragraphs = $derived(readSpeech(text));
</script>

{#snippet words(run: Run)}
  {#if run.strong && run.em}<strong><em>{run.text}</em></strong>
  {:else if run.strong}<strong>{run.text}</strong>
  {:else if run.em}<em>{run.text}</em>
  {:else}{run.text}{/if}
{/snippet}

<div class="text">
  {#each paragraphs as runs, index (index)}
    <p>
      {#each runs as run, place (place)}{#if run.address}<span class="address">{run.text}</span
          >{#if oncopy}<IconButton
              icon="copy"
              label="Copy address"
              onclick={() => oncopy(run.text)}
            />{/if}{:else if run.speech}<span class="speech">{@render words(run)}</span
          >{:else}{@render words(run)}{/if}{/each}
    </p>
  {/each}
</div>

<style>
  .text {
    overflow-wrap: anywhere;
  }
  p {
    white-space: pre-line;
  }
  p + p {
    margin-top: 0.7em;
  }
  .speech {
    color: var(--voice, var(--acc));
    font-weight: 560;
  }
  strong {
    font-weight: 750;
  }
  /* Sits in the line without making it taller. */
  p :global(button) {
    height: 1.4em;
    margin: 0 -7px;
    vertical-align: middle;
  }
  .address {
    font-size: 0.92em;
    text-decoration: underline dotted;
  }
</style>
