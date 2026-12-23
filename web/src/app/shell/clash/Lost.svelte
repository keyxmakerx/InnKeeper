<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import type { Conflict, Data } from "../../data";
  import { isFields } from "./compare";

  /** Everything that was written here below one story that is gone. */
  type Props = {
    data: Data;
    lost: readonly Conflict[];
    /** The story's own record, if it was changed here too. */
    story?: Conflict | undefined;
    ondone: () => void;
  };
  let { data, lost, story, ondone }: Props = $props();

  let busy = $state(false);
  let failed = $state(false);

  const texts = $derived(
    lost.flatMap(({ id, mine }) => {
      if (mine?.state !== "open" || !isFields(mine.content)) return [];
      const { name, text } = mine.content;
      if (typeof text !== "string" || !text.trim()) return [];
      return [{ id, name: typeof name === "string" ? name : "", text }];
    }),
  );

  async function letGo() {
    busy = true;
    failed = false;
    try {
      // The story last: without it, what is left would still show what it was.
      for (const { id } of story ? [...lost, story] : lost) await data.pick(id, "theirs", undefined, false);
      ondone();
    } catch {
      failed = true;
    }
    busy = false;
  }
</script>

{#if failed}<Notice look="warning">That did not work. Try again in a moment.</Notice>{/if}
<p>
  You wrote this here, but its story was deleted on another device, and nobody can bring that back.
  {#if texts.length > 0}Copy what you want to keep before it goes too.{/if}
</p>
{#if texts.length > 0}
  <!-- It scrolls, so it has to be reached from the keyboard. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="texts" role="region" aria-label="What you wrote" tabindex="0">
    {#each texts as { id, name, text } (id)}
      <p>{#if name}<b>{name}</b><br />{/if}{text}</p>
    {/each}
  </div>
{/if}
<div class="act">
  <Button look="danger" {busy} onclick={letGo}>{lost.length === 1 ? "Let it go too" : `Let all ${lost.length} go too`}</Button>
</div>

<style>
  .texts {
    display: grid;
    gap: 12px;
    max-height: 50vh;
    margin-top: 14px;
    padding: 12px 16px;
    border-left: 3px solid var(--line);
    border-image: var(--rule-down) 1;
    overflow: auto;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }
  .act {
    margin-top: 16px;
  }
</style>
