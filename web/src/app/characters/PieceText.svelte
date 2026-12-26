<script lang="ts">
  import type { Piece } from "../../protocol/Piece";
  import { readerNames } from "../../ui/readers";
  import { lineName, stampText, valueText, wornText } from "./drafted";
  import Shown from "./Shown.svelte";
  import { wholeText } from "./whole";

  let { piece }: { piece: Piece } = $props();

  /** Who reads what an event waits for. */
  const WATCHER = "Only the AI that watches for it, if you turn that on";
</script>

{#snippet section(title: string, reader: string, text: string)}
  <section>
    <h3><Shown text={title || "Untitled"} /></h3>
    {#if reader}<p class="note"><Shown text={reader} /></p>{/if}
    {#if text.trim()}<p class="text"><Shown {text} /></p>
    {:else}<p class="text nothing">Nothing written yet.</p>{/if}
  </section>
{/snippet}

<!-- Every text of a piece after its name and summary, and who reads it. -->
{#if piece.voice?.called}
  {@render section("Called", readerNames.everyone, piece.voice.called)}
{/if}
{#each piece.sections as { id, title, reader, text, traits } (id)}
  {@render section(title, readerNames[reader], wholeText({ text, traits }))}
{/each}
{#if piece.usage.words.any.length}
  {@render section("Comes in when one of these is said", "", piece.usage.words.any.join(", "))}
{/if}
{#if piece.usage.words.also.length}
  {@render section("Together with", "", piece.usage.words.also.join(", "))}
{/if}
{#each piece.plan?.starts ?? [] as start, at (at)}
  {#if "reached" in start}
    {@render section("Starts when this has happened", WATCHER, start.reached.point)}
  {:else if "words" in start}
    {@render section("Starts when one of these is said", "", [...start.words.any, ...start.words.also].join(", "))}
  {/if}
{/each}
{#each piece.plan?.outcomes ?? [] as { id, point, fact, unnoticed } (id)}
  {const reader = $derived(unnoticed ? readerNames.narrator : readerNames.everyone)}
  {@render section("Can end like this", fact ? WATCHER : reader, point)}
  {#if fact}{@render section("What is remembered then", reader, fact)}{/if}
{/each}
{#if piece.voice?.examples}
  {@render section("Lines that show how they talk", readerNames.character, piece.voice.examples)}
{/if}
{#each piece.voice?.openings ?? [] as { id, title, text, stamp } (id)}
  {const when = $derived(["Shown when a story begins", stampText(stamp)].filter(Boolean).join(", "))}
  {@render section(title || "First message", when, text)}
{/each}
{#each piece.voice?.ledger.lines ?? [] as { line, now }, at (at)}
  {@render section(lineName(line), "Their page of the Ledger when a story begins", valueText(now))}
{/each}
{#each piece.voice?.ledger.outfits ?? [] as { id, name, pieces } (id)}
  {@render section(name, "An outfit", pieces.map(wornText).join(", "))}
{/each}

<style>
  h3 {
    margin: 20px 0 0;
    overflow-wrap: anywhere;
  }
  .note {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
  }
  .text {
    margin: 6px 0 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .nothing {
    color: var(--mut);
    font-style: italic;
  }
</style>
