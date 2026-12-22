<script lang="ts">
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import { keptMemories, memoriesStay } from "./kept";
  import type { Playing } from "./playing.svelte";

  type Props = { playing: Playing; message?: SavedMessage };
  let { playing, message = $bindable() }: Props = $props();
  const { story } = $derived(playing);
  const versions = $derived(message ? story.versions(message).length : 0);
  const besides = $derived(message ? story.besides(message).length : 0);
  const kept = $derived(message ? keptMemories(playing, message.id) : 0);
  let busy = $state(false);

  async function remove() {
    busy = true;
    await playing.delete(message!);
    busy = false;
    message = undefined;
  }
  async function hide() {
    await story.hide(message!.id, true);
    message = undefined;
  }
</script>

<Dialog
  title="Delete this message?"
  bind:open={() => message !== undefined, (open) => open || (message = undefined)}
>
  {#if message}
    <p>
      What it says{versions > 1 ? `, in all ${versions} versions,` : ""} is gone for good, on every
      device. The messages after it stay.
    </p>
    {#if besides > 0}
      <p>
        {besides === 1 ? "One message" : `${besides} messages`} that came after another version of it
        {besides === 1 ? "goes" : "go"} too.
      </p>
    {/if}
    {#if kept > 0}<p>{memoriesStay(kept)}. Look under “What is remembered”.</p>{/if}
    {#if !message.hidden}<p>Hiding it keeps it for you, and no AI is sent it any more.</p>{/if}
  {/if}
  {#snippet actions()}
    <Button onclick={() => (message = undefined)}>Keep it</Button>
    {#if message && !message.hidden}<Button onclick={hide}>Hide it instead</Button>{/if}
    <Button look="danger" {busy} onclick={remove}>Delete</Button>
  {/snippet}
</Dialog>
