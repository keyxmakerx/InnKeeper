<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import type { Screen } from "../shell/address";
  import { type Missing, MOST_PEOPLE, saidOfAll } from "./missing";
  import { onMap } from "./onmap.svelte";
  import { opener } from "./opener.svelte";
  import type { Talk } from "./talk.svelte";

  let { talk, screen }: { talk: Talk; screen: Screen } = $props();

  let all = $state.raw<Missing[]>([]);
  $effect(() => {
    let isOver = false;
    void [talk.busy, talk.changes, talk.drafts.all.map(({ fields }) => fields), opener.entry];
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
    const places = talk.undescribed;
    return (isMap ? [...places, ...all] : [...all, ...places]).slice(0, MOST_PEOPLE);
  });
</script>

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

<style>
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
