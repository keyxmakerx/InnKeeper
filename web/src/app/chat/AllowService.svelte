<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import type { Choice } from "../ai/mine.svelte";

  type Props = {
    /** The model whose service is asked about. Undefined while nothing is asked. */
    asking: Choice | undefined;
    /** What it would write, as the start of a sentence, such as "Your suggestion". */
    what: string;
    onallow: () => Promise<void>;
    /** They went back without allowing it. */
    onclose: () => void;
  };
  let { asking, what, onallow, onclose }: Props = $props();
  let busy = $state(false);

  async function allow() {
    busy = true;
    await onallow();
    busy = false;
  }
</script>

<!-- Nothing has been sent yet. -->
<Dialog
  title="May this AI service read the story?"
  bind:open={() => asking !== undefined, (open) => open || onclose()}
>
  {#if asking}
    <p>
      {what} would come from <strong>{asking.name}</strong>, which is run by
      <strong>{asking.service}</strong>.
    </p>
    <p>
      If you allow it, it may be sent anything in this story that an AI may read, also for the
      characters, the narrator and the Ledger. Each time it gets only what is needed. Whoever runs
      it can read what it is sent.
    </p>
  {/if}
  {#snippet actions()}
    <Button onclick={onclose}>Not now</Button>
    <Button look="main" {busy} onclick={allow}>Allow for this story</Button>
  {/snippet}
</Dialog>

<style>
  p + p {
    margin-top: 0.8em;
  }
</style>
