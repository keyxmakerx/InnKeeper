<script lang="ts">
  import type { Audience } from "../../protocol/Audience";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import type { Playing } from "./playing.svelte";

  type Props = {
    playing: Playing;
    /** Another model is being chosen instead. */
    choosing: boolean;
    onother: (voice: Audience) => void;
  };
  let { playing, choosing, onother }: Props = $props();

  const asking = $derived(playing.asking);
  const name = $derived(asking ? playing.story.nameOf(asking.task.speaker) : "");
  let busy = $state(false);

  async function allow() {
    busy = true;
    await playing.allow();
    busy = false;
  }
  function other() {
    onother(asking!.task.speaker);
  }
</script>

<!-- Nothing has been sent yet. Asked once for each service and story. -->
<Dialog
  title="May this AI service read the story?"
  bind:open={() => asking !== undefined && !choosing, (open) => open || choosing || playing.decline()}
>
  {#if asking}
    <p>
      {name} speaks through <strong>{asking.model.name}</strong>, which is run by
      <strong>{asking.model.service}</strong>.
    </p>
    <p>
      If you allow it, it may be sent anything in this story that an AI may read, also for other
      characters, the narrator and the Ledger. Each time it gets only what is needed. Whoever runs
      it can read what it is sent.
    </p>
  {/if}
  {#snippet actions()}
    <Button onclick={() => playing.decline()}>Not now</Button>
    <Button onclick={other}>Use another model</Button>
    <Button look="main" {busy} onclick={allow}>Allow for this story</Button>
  {/snippet}
</Dialog>

<style>
  p + p {
    margin-top: 0.8em;
  }
</style>
