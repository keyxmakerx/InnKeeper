<script lang="ts">
  import { SvelteMap } from "svelte/reactivity";
  import TextArea from "../../../ui/TextArea.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import Shown from "../../characters/Shown.svelte";
  import type { Part } from "./story";

  type Props = {
    parts: readonly Part[];
    /** They are changed where they stand. */
    changing: boolean;
    onchange: (part: string, text: string) => void;
  };
  let { parts, changing, onchange }: Props = $props();
  let looked = $state<Record<string, boolean>>({});

  /** What is in the boxes. It stays there while somebody types, whatever becomes of it. */
  const typed = new SvelteMap<string, string>();
  const told = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  function tell() {
    clearTimeout(timer);
    for (const [id, text] of typed) if (told.get(id) !== text) onchange(id, (told.set(id, text), text));
  }
  function type(id: string, text: string) {
    typed.set(id, text);
    clearTimeout(timer);
    timer = setTimeout(tell, 500);
  }
  // Told at once when a box is left, or a quick press on “Begin” would keep the text from before.
  // Also when all of this goes away: not every browser says that a box was left.
  $effect(() => {
    if (!changing) return;
    return () => {
      tell();
      typed.clear();
      told.clear();
    };
  });
</script>

{#snippet who(reader?: string)}{#if reader}<span>{reader}</span>{/if}{/snippet}

<!-- What somebody hides stays covered, also while the rest is changed. -->
<div class="texts" onfocusout={tell}>
  {#each parts as { id, name, text, isCovered, isShort, reader, source, isAbove } (id)}
    {#if isCovered && text && !looked[id]}
      <div><b>{name}{@render who(reader)}</b><button type="button" onclick={() => (looked[id] = true)}>Covered. Read it anyway</button></div>
    {:else if changing}
      {const Box = $derived(isShort ? TextField : TextArea)}
      <div><Box label={name} hint={reader} bind:value={() => typed.get(id) ?? source ?? text, (to) => type(id, to)} /></div>
    {:else if text && !isAbove}
      <div><b>{name}{@render who(reader)}</b><p><Shown {text} /></p></div>
    {/if}
  {/each}
</div>

<style>
  .texts {
    display: grid;
    gap: 9px;
    font-size: 14.5px;
    line-height: 1.4;
  }
  b {
    display: block;
    color: var(--mut);
    font-size: 13px;
    font-weight: 600;
  }
  b span::before {
    content: " · ";
  }
  b span {
    font-weight: 400;
  }
  p {
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  button {
    min-height: 32px;
    color: var(--acc);
    font-weight: 600;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
</style>
