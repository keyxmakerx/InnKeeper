<script lang="ts">
  import { onDestroy } from "svelte";
  import { estimateTokens } from "../../engine";
  import type { LibraryLevel } from "../../protocol/LibraryLevel";
  import Notice from "../../ui/Notice.svelte";
  import Panel from "../../ui/Panel.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import WayBack from "../../ui/WayBack.svelte";
  import { levels as names, says } from "../characters/Level.svelte";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import { askBeforeLeaving } from "../shell/unsent.svelte";
  import { LONGEST_LEVEL, OwnLevels } from "./levels.svelte";

  let { data }: Inside = $props();

  // svelte-ignore state_referenced_locally
  const own = new OwnLevels(data);
  onDestroy(() => own.close());
  // It is saved after a moment, and at once when this page goes.
  askBeforeLeaving(() => own.isWaiting, true);

  const levels: LibraryLevel[] = ["sfw", "nsfw", "edge"];
  const cost = (text: string) => text.trim() && ` About ${estimateTokens(text)} tokens with each reply.`;
</script>

{#if own.ready}
  <div class="page">
    <WayBack label="Settings" href={address.settings} />
    <header>
      <h1>SFW, NSFW and Edge</h1>
      <p class="lead">
        What you want in all your stories of a level. Every AI that writes in those stories reads it,
        also one that you add later. For something that only some may know, use
        <a href={address.taste}>Your taste</a>.
      </p>
    </header>
    {#if own.unsaved}
      <Notice look="problem">The last change could not be saved. It is gone when you leave.</Notice>
    {/if}

    {#each levels as level (level)}
      <Panel title={names[level]} line={says[level]}>
        <TextArea
          label="In all your {names[level]} stories"
          hint="Every AI that writes in your {names[level]} stories reads this.{cost(own.notes[level])}"
          maxlength={LONGEST_LEVEL}
          onchange={() => void own.flush()}
          bind:value={() => own.notes[level], (text) => own.write(level, text)}
        />
      </Panel>
    {/each}

    <Panel title="How it works">
      <ul>
        <li>Only in stories with a level. Where “How open it is” says “As I write”, none of these counts. You pick it when you begin a story, or later under “Turns and settings”.</li>
        <li>It counts in stories you already play too, from the next reply on.</li>
        <li>For a single scene, write an author’s note on the page of that scene.</li>
        <li>With somebody under 18 in a story, only what you wrote for SFW counts, whatever the level. Nobody under 18 is ever part of anything sexual, and nothing you write here changes that.</li>
        <li>Not in stories where others play or have played.</li>
        <li>Whoever runs this server can’t read it, and it is never part of anything you share.</li>
      </ul>
    </Panel>
  </div>
{:else}
  <p class="unseen" role="status">Opening it…</p>
{/if}

<style>
  .page { display: grid; gap: 22px; max-width: 760px; }
  .lead { max-width: 56ch; margin-top: 6px; color: var(--mut); }
  ul { display: grid; gap: 6px; margin: 4px 0 0; padding-left: 18px; color: var(--mut); font-size: 15px; line-height: 1.45; }
</style>
