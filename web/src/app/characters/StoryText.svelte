<script lang="ts">
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import type { Scene } from "../../protocol/Scene";
  import { readerNames } from "../../ui/readers";
  import { stampText } from "./drafted";
  import Shown from "./Shown.svelte";
  import { wholeText } from "./whole";

  type Props = {
    story: SavedRoleplay | Scene;
    /** How a text shows, and whose it is. As it is stored, if left out. */
    say?: (text: string, speaker: string | null) => string;
  };
  let { story, say = (text) => text }: Props = $props();
</script>

{#snippet part(title: string, note: string, text: string, speaker: string | null = null)}
  <section>
    <h3><Shown text={say(title, speaker)} /></h3>
    {#if note}<p class="note"><Shown text={note} /></p>{/if}
    <p class="text"><Shown text={say(text, speaker)} /></p>
  </section>
{/snippet}
{#snippet filled(title: string, note: string, text: string)}
  {#if text}{@render part(title, note, text)}{/if}
{/snippet}

<!-- Every text of a story's or a scene's own after its name and summary. Not its characters, lore or messages. -->
{#each story.sections as { id, title, reader, text, traits } (id)}
  {@render part(title || "Untitled", readerNames[reader], wholeText({ text, traits }))}
{/each}
{#each story.openings as { id, title, speaker, stamp, text } (id)}
  {@render part(title || "A way in", stampText(stamp), text, speaker)}
{/each}
{@render filled("How the narrator tells it", readerNames.narrator, story.narrator.instructions)}
{@render filled("Author’s note", readerNames.everyone, story.note?.text ?? "")}
{#if "instructions" in story}
  {@render filled("Your own instructions, at the start", readerNames.everyone, story.instructions)}
  {@render filled("Your own instructions, at the end", readerNames.everyone, story.closing)}
  {@render filled("Your own nudges", "", story.nudges.join(", "))}
{:else}
  {#each story.page.blocks as block, at (at)}
    {#if block === "divider"}<!-- Holds no words. -->
    {:else if "heading" in block}{@render filled("Heading on its page", "", block.heading.text)}
    {:else if "text" in block}{@render filled("Text on its page", "", block.text.text)}
    {:else}{@render filled("A picture on its page", "", block.picture.description)}{/if}
  {/each}
{/if}
{@render filled("Groups", "", story.groups.map(({ name }) => name).join(", "))}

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
</style>
