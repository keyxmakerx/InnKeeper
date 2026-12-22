<script lang="ts">
  import { mainInstructions } from "../../../engine";
  import type { NarratorStyle } from "../../../protocol/NarratorStyle";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import TextArea from "../../../ui/TextArea.svelte";

  type Props = {
    /** The user's own. Empty for as long as they are the usual ones. */
    value: string;
    style: NarratorStyle;
    /** Other people play in this story too. */
    shared: boolean;
    onchange: (value: string, typing: boolean) => void;
  };
  let { value, style, shared, onchange }: Props = $props();

  const { usual, always } = $derived(mainInstructions(style));
  const isBeside = $derived(typeof style === "object");
  /** What is in the box while somebody writes. Emptied, it stays empty that long. */
  let typed = $state<string>();
  const others = $derived(always.filter((text) => shared || !text.includes("{{players}}")));

  /** The usual text when theirs was written. Only known while the page is open. */
  // svelte-ignore state_referenced_locally
  let writtenFor = $state(usual);
  $effect(() => {
    if (!value) writtenFor = usual;
  });

  function write(text: string) {
    typed = text;
    writtenFor = usual;
    onchange(text.trim() === usual.trim() || !text.trim() ? "" : text, true);
  }
</script>

<div class="main">
  <TextArea
    label="Main instructions"
    hint={isBeside
      ? "This is for the characters. Add to the narrator’s above."
      : "The AI gets this first, before every reply of the story."}
    bind:value={() => typed ?? (value || usual), write}
    onblur={() => (typed = undefined)}
  />
  <p>
    {"{{user}}"} stands for whom you play, and {"{{char}}"} for whoever speaks. Take out the line about
    {"{{user}}"} and the AI may play your character.
  </p>
  {#if value && writtenFor !== usual}
    <Notice>
      Your own text was written for another kind of narrator. Look whether it still fits.
    </Notice>
  {/if}
  {#if value}
    <div>
      <Button small icon="undo" onclick={() => onchange("", false)}>Back to the usual</Button>
    </div>
  {/if}
  <details>
    <summary>Always sent as well</summary>
    {#each others as text (text)}<p>{text}</p>{/each}
  </details>
</div>

<style>
  .main {
    display: grid;
    gap: 8px;
  }
  p,
  summary {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
  summary {
    width: fit-content;
    padding: 8px 0;
    cursor: pointer;
  }
  details p {
    margin-bottom: 8px;
    white-space: pre-line;
  }
</style>
