<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import type { Data, Problem } from "../data";
  import SyncNotice from "../shell/SyncNotice.svelte";
  import type { Editing } from "./editing.svelte";
  import { whyNot } from "./story/words";

  type Props = {
    data: Data;
    page: Editing;
    problem: Problem | null;
    /** The record that the page as a whole is of. */
    id: string;
    what: "story" | "scene" | "character" | "lorebook";
  };
  let { data, page, problem, id, what }: Props = $props();
</script>

<!-- What stands in the way of saving, above a page that saves by itself. -->
<div class="notices">
  {#if what === "story"}<SyncNotice {data} {problem} clashes={page.conflicts.length} />{/if}
  {#if page.failed}
    <Notice look="problem" title="Your last change is only on this page">
      <p>Your browser did not let InnKeeper keep it. Do not close the page yet.</p>
      <Button small onclick={() => page.flush()}>Try again</Button>
    </Notice>
  {/if}
  {#if what !== "character" && page.refused.has(id)}
    <Notice look="warning" title="Changes to the {what} itself are not saved">
      {whyNot(page.refused.get(id)!)}
    </Notice>
  {/if}
  {#if page.arriving}
    <Notice>
      The story is still arriving on this device. Whoever was changed in a part that is missing shows
      here once it is there.
    </Notice>
  {/if}
  {#if page.unreadable}
    <Notice look="warning">
      {page.unreadable === 1 ? "One thing" : `${page.unreadable} things`} in this {what} could not be
      opened and {page.unreadable === 1 ? "is" : "are"} not shown. If InnKeeper was just updated,
      loading this page again may help.
    </Notice>
  {/if}
</div>

<style>
  .notices {
    display: grid;
    gap: 10px;
    padding-top: 10px;
  }
  .notices:not(:has(*)) {
    display: none;
  }
</style>
