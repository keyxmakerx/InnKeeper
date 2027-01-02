<script lang="ts">
  import { onDestroy } from "svelte";
  import { estimateTokens } from "../../engine";
  import Notice from "../../ui/Notice.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Row from "../../ui/Row.svelte";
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

  const sfw = $derived(own.notes.sfw);
  const cost = $derived(sfw.trim() && ` About ${estimateTokens(sfw)} tokens with each reply.`);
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

    <Panel title={names.sfw} line={says.sfw}>
      <TextArea
        label="In all your {names.sfw} stories"
        hint="Every AI that writes in your {names.sfw} stories reads this.{cost}"
        maxlength={LONGEST_LEVEL}
        onchange={() => void own.flush()}
        bind:value={() => sfw, (text) => own.write("sfw", text)}
      />
    </Panel>
    {#each ["nsfw", "edge"] as const as level (level)}
      <Panel title={names[level]} line={says[level]}>
        <Row
          icon={level === "nsfw" ? "moon" : "flame"}
          title="Your {names[level]} menu"
          line={own.notes[level].trim() || "How it goes when people get close, and what you want in all these stories"}
          href={address[level]}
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
