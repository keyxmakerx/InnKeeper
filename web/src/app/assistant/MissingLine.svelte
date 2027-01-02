<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import type { Screen } from "../shell/address";
  import { inOrder, type Missing, MOST_PEOPLE, saidOfAll } from "./missing";
  import { onMap } from "./onmap.svelte";
  import OutfitLine from "./OutfitLine.svelte";
  import { opener } from "./opener.svelte";
  import type { Talk } from "./talk.svelte";

  let { talk, screen }: { talk: Talk; screen: Screen } = $props();

  let all = $state.raw<Missing[]>([]);
  $effect(() => {
    let isOver = false;
    void [talk.busy, talk.changes, talk.tellings, talk.drafts.all.map(({ fields }) => fields), opener.entry];
    void talk.lacking(screen).then((those) => !isOver && (all = those));
    return () => (isOver = true);
  });
  const page = $derived(JSON.stringify([screen, opener.entry]));
  $effect(() => {
    void [talk.busy, opener.entry, onMap.map];
    void talk.lookAround(screen);
  });
  const isMap = $derived(screen.name === "map" || screen.name === "sceneMap");
  const shown = $derived.by(() => {
    if (talk.isFull) return [];
    return inOrder(all, talk.undescribed, isMap).slice(0, MOST_PEOPLE);
  });

  /** What stands here can lie below the edge of the window, where nobody looks for it. */
  let line = $state<HTMLElement>();
  let isBelow = $state(false);
  $effect(() => {
    if (!line) return;
    const watch = new IntersectionObserver(
      ([now]) => {
        const edge = now?.rootBounds;
        // Part of it is not enough, because what one can press comes last.
        isBelow = !!now && !!edge && now.boundingClientRect.height > 0 && now.intersectionRatio < 0.9 && now.boundingClientRect.top > edge.top + edge.height / 2;
      },
      { root: line.closest(".talk")?.parentElement ?? null, threshold: [0, 0.3, 0.6, 0.9] },
    );
    watch.observe(line);
    return () => watch.disconnect();
  });
</script>

<div class="all" bind:this={line}>
  {#if shown.length}
    <div class="missing" role="group" aria-label="What is still empty">
      <p>{saidOfAll(shown)}</p>
      <Button small onclick={() => talk.fillIn(shown)}>Fill in</Button>
      <Button small onclick={() => talk.leaveEmpty(shown, page)}>Leave empty</Button>
    </div>
  {:else if talk.left?.page === page}
    <div class="missing" role="group" aria-label="What is still empty">
      <p role="status">Stays empty.</p>
      <Button small onclick={() => talk.undoEmpty()}>Undo</Button>
    </div>
  {/if}
  {#if !talk.isFull}<OutfitLine {talk} {screen} {page} named={shown.map(({ id }) => id)} />{/if}
</div>
{#if isBelow}
  <div class="below"><Button small look="main" onclick={() => line?.scrollIntoView({ block: "nearest" })}>More below</Button></div>
{/if}

<style>
  .all:empty {
    display: none;
  }
  .below {
    position: sticky;
    bottom: 0;
    /* Beside the end of what lies under it, which begins on the left. */
    justify-self: end;
  }
  .missing {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
  }
  p {
    flex: 1 1 100%;
    color: var(--mut);
    overflow-wrap: anywhere;
  }
</style>
