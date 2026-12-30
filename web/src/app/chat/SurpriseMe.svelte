<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import AllowService from "./AllowService.svelte";
  import type { Playing } from "./playing.svelte";
  import { surprisingIn } from "./surprising.svelte";

  type Props = {
    playing: Playing;
    /** There were surprises, and each of them has happened. */
    allOver: boolean;
  };
  let { playing, allOver }: Props = $props();
  const surprising = $derived(surprisingIn(playing));
  const { came } = $derived(surprising);
</script>

{#if surprising.isOffered}
  <div class="surprise">
    <h3>Or let it surprise you</h3>
    <p>
      {#if allOver && !came}All your surprises have happened. Want three new ones?{/if}
      An AI makes up three things that could happen here, and they stay covered. It reads this story with
      its secrets and the surprises that wait already, but not your other wishes. It costs one request,
      about as much as a reply.
    </p>
    <div class="row">
      <Button icon="idea" busy={surprising.busy} onclick={() => surprising.press()}>Surprise me</Button>
      {#if surprising.busy}<Button onclick={() => surprising.stop()}>Stop</Button>{/if}
    </div>
    <p role="status">
      {#if surprising.busy}Thinking of three.
      {:else if surprising.problem}{surprising.problem}
      {:else if came}{came === 1 ? "One surprise waits now." : `${came === 2 ? "Two" : "Three"} surprises wait now.`} You’ll find out by playing.{/if}
    </p>
  </div>
  <AllowService
    asking={surprising.asking}
    what="Your surprises"
    onallow={() => surprising.allow()}
    onclose={() => (surprising.asking = undefined)}
  />
{/if}

<style>
  .surprise {
    display: grid;
    gap: 10px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  h3 {
    font: 600 16px/1.4 var(--ui);
  }
  p {
    color: var(--mut);
    font-size: 15px;
  }
  p:empty {
    display: none;
  }
</style>
