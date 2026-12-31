<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import type { Screen } from "../shell/address";
  import { type Missing, MOST_PEOPLE, saidOf } from "./missing";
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
  const shown = $derived(talk.isFull ? [] : all.slice(0, MOST_PEOPLE));
</script>

{#if shown.length}
  <div class="missing" role="group" aria-label="What is still empty">
    <p>{shown.map(saidOf).join(" ")}</p>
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
