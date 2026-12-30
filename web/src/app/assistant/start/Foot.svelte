<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import type { NewStory } from "./story";

  type Props = {
    story: NewStory;
    /** What “Begin” waits for, and the way there. */
    first?: { says: string; go: () => void; isNote: boolean };
    onstop: () => void;
    onkeep: () => void;
    onbegin: () => void;
  };
  let { story, first, onstop, onkeep, onbegin }: Props = $props();
</script>

<!-- Always in sight: one big button, and the small way to put it aside. -->
<div class="foot">
  {#if story.problem}<p class="problem" role="alert">{story.problem}</p>{/if}
  {#if story.isKept && !story.writing}<p class="kept" role="status">It is kept in Yours. You can begin it on any other day.</p>{/if}
  <div class="row">
    {#if story.writing}
      <p class="now" role="status"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span>{#if story.writing.isStopping}Keeper stops once one person is there.{:else}<b>Keeper is writing</b> {story.writing.now}{/if}</span></p>
      <Button disabled={story.writing.isStopping} onclick={onstop}>Stop</Button>
    {:else}
      {#if !story.isKept}<Button busy={story.busy === "keep"} disabled={first?.isNote || story.busy === "begin"} onclick={onkeep}>Only keep it</Button>{/if}
      <div class="go">
        {#if first}<Button look="main" onclick={first.go}>{first.says}</Button>
        {:else}<Button look="main" icon="play" busy={story.busy === "begin"} disabled={story.busy === "keep"} onclick={onbegin}>Begin</Button>{/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .foot {
    display: grid;
    gap: 8px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 52px;
  }
  .go {
    display: grid;
    flex: 1;
    min-width: 0;
    --knob-size: 18px;
  }
  .go :global(.button) {
    min-height: 52px;
  }
  p {
    font-size: 14.5px;
    line-height: 1.3;
  }
  .now {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 12px;
  }
  .problem {
    color: var(--bad);
    font-weight: 600;
  }
  .kept {
    color: var(--mut);
  }
  .dots {
    display: flex;
    gap: 4px;
  }
  i {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--acc);
    animation: beat 1.2s ease-in-out infinite alternate;
  }
  i:nth-child(2) {
    animation-delay: 0.2s;
  }
  i:nth-child(3) {
    animation-delay: 0.4s;
  }
  @keyframes beat {
    to {
      opacity: 0.25;
    }
  }
</style>
