<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import * as api from "../api";
  import Command from "../Command.svelte";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";

  let { open = $bindable(false), made }: { open?: boolean; made: () => void } = $props();
  let note = $state("");
  let link = $state<string>();
  const id = $props.id();
  const sending = new Sending();

  async function make() {
    link = (await desk.call(() => api.makeInvite(note)))?.link;
    made();
  }

  function closed() {
    link = undefined;
    note = "";
    sending.problem = undefined;
  }
</script>

<!-- The link is shown once, so a press beside the dialog must not close it. -->
<Dialog
  title={link ? "Send this link" : "Invite someone"}
  bind:open
  dismissable={!link}
  onclose={closed}
>
  {#if link}
    <div class="inside">
      <p>It works once, for 7 days. You cannot see it again after you close this.</p>
      <Command text={link} what="Copy the link" />
      <p>Whoever has the link can join, so send it only to the person it is for.</p>
    </div>
  {:else}
    <form {id} class="inside" onsubmit={(event) => sending.run(event, make)}>
      {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
      <TextField
        label="Who is it for?"
        hint="Optional. Only admins see it, and it goes once the invite is used."
        maxlength={60}
        autocomplete="off"
        bind:value={note}
      />
    </form>
  {/if}
  {#snippet actions()}
    {#if link}
      <Button look="main" onclick={() => (open = false)}>Done</Button>
    {:else}
      <Button onclick={() => (open = false)}>Cancel</Button>
      <Button look="main" type="submit" form={id} busy={sending.busy}>Make a link</Button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .inside {
    display: grid;
    gap: 16px;
  }
</style>
