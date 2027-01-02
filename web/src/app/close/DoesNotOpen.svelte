<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import type { Data } from "../data";
  import { beginAnew, type CloseProblem } from "./close.svelte";

  let { data, problem }: { data: Data; problem: CloseProblem } = $props();
  let failed = $state(false);
  const anew = () => beginAnew(data).then(() => (failed = false), () => (failed = true));
</script>

<Notice look="problem">
  {#if problem === "newer"}
    A newer InnKeeper wrote your menus. Reload this page to open them.
  {:else}
    Your menus don’t open right now.
  {/if}
  Until they do, nothing in them counts, and your own word doesn’t end a scene. “Stop” still does.
</Notice>
{#if problem === "unread"}
  <div class="anew">
    <p>If this stays so, you can begin with empty menus. What was in them is gone then, on all your devices.</p>
    <Button onclick={anew}>Begin with empty menus</Button>
    {#if failed}<p role="alert">That did not work. Try again in a moment.</p>{/if}
  </div>
{/if}

<style>
  .anew { display: grid; justify-items: start; gap: 10px; }
  p { margin: 0; color: var(--mut); font-size: 15px; line-height: 1.45; }
</style>
