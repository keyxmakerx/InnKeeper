<script lang="ts">
  import { tick } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import type { Data } from "../data";
  import { type Marked, takeMarkOff } from "./drafted";
  import PieceText from "./PieceText.svelte";
  import StoryText from "./StoryText.svelte";
  import Shown from "./Shown.svelte";

  type Props = {
    data: Data;
    /** What `marked` finds. Nothing leaves this device before it is empty. */
    unread: readonly Marked[];
    /** Loads them again, if the screen does not do that by itself. */
    onread?: () => Promise<void>;
  };
  let { data, unread, onread }: Props = $props();

  let busy = $state(false);
  let problem = $state("");
  let done = $state(false);
  let box = $state<HTMLElement>();

  async function read(one: Marked) {
    busy = true;
    problem = "";
    try {
      if (!(await takeMarkOff(data, one))) {
        problem = "It was changed in the meantime. Close this and look at it again.";
        return;
      }
      await onread?.();
      done = true;
      await tick();
      // The button that had the focus is gone.
      box?.focus();
    } catch {
      problem = "That could not be saved. Try again.";
    } finally {
      busy = false;
    }
  }
</script>

<!-- Asks the user to read over what the assistant wrote after it had read private things. -->
{#if unread.length || done || problem}
  <div tabindex="-1" bind:this={box} role="group" aria-label="Read this before it leaves InnKeeper">
    {#if unread.length}
      <Notice look="warning" title="Read this before it leaves InnKeeper">
        {#if unread.some(({ content }) => content.drafted_from_private)}
          <p>
            The assistant wrote some of it after reading something private of yours. Check that nothing
            of that is in the text.
          </p>
        {/if}
        {#if unread.some(({ content }) => content.drafted_from_outside)}
          <p>
            {unread.some(({ content }) => content.drafted_from_private) ? "It" : "The assistant"} wrote
            some of it after reading text by others, which can hold tricks. Check that you want all that
            it says.
          </p>
        {/if}
      </Notice>
      {#each unread as one (one.content.id)}
        <article>
          <h3><Shown text={one.content.name || "No name"} /></h3>
          {#if one.content.summary}<p><Shown text={one.content.summary} /></p>{/if}
          {#if "tags" in one.content && one.content.tags.length}<p class="note"><Shown text={one.content.tags.join(", ")} /></p>{/if}
          {#if "creator" in one.content && one.content.creator}<p class="note">Made by <Shown text={one.content.creator} /></p>{/if}
          {#if "openings" in one.content}<StoryText story={one.content} />
          {:else if "sections" in one.content}<PieceText piece={one.content} />{/if}
          <Button small {busy} onclick={() => read(one)}>{one.content.drafted_from_private ? "I have read it, nothing private is in it" : "I have read it"}</Button>
        </article>
      {/each}
    {:else if done}
      <p role="status">You have read all of it.</p>
    {/if}
    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
  </div>
{/if}

<style>
  div {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  article {
    padding: 14px;
    border-radius: var(--r-big);
    background: var(--panel);
    box-shadow: var(--low);
  }
  article > :global(button) {
    margin-top: 16px;
  }
  h3,
  p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .note {
    color: var(--mut);
    font-size: 14px;
  }
</style>
