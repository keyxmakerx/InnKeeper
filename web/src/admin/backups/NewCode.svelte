<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import * as api from "../api";
  import Command from "../Command.svelte";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";

  let { open = $bindable(false), done }: { open?: boolean; done: () => void } = $props();
  let code = $state<string>();
  let typed = $state("");
  /** The code is out of sight while it is typed back, or that would prove nothing. */
  let checking = $state(false);
  const id = $props.id();
  const making = new Sending();
  const confirming = new Sending({
    bad_request: "That is not the code. Look at what you wrote down, or go back to see it again.",
  });

  const make = () =>
    making.run(undefined, async () => {
      open = false;
      code = await desk.call(api.newRestoreCode);
      open = code !== undefined;
    });

  // The question for proof is a dialog too, so this one closes for it.
  const confirm = async () => {
    open = false;
    try {
      const counts = await desk.call(async () => (await api.confirmRestoreCode(typed), true));
      if (counts) {
        forget();
        done();
      } else open = true;
    } catch (error) {
      open = true;
      throw error;
    }
  };

  function forget() {
    code = undefined;
    typed = "";
    checking = false;
    confirming.problem = undefined;
  }

  function cancel() {
    forget();
    open = false;
  }
</script>

<Dialog
  title={!code ? "Make a restore code" : checking ? "Type it back" : "Write this down"}
  bind:open
  dismissable={!code}
>
  <div class="inside">
    {#if making.problem}<Notice look="problem">{making.problem}</Notice>{/if}
    {#if !code}
      <p>
        It opens your backups when you need them. It is shown once and kept nowhere, so that a
        stolen backup is of no use to anyone.
      </p>
    {:else if !checking}
      <Command text={code} what="Copy the code" />
      <Notice look="warning">
        Keep it apart from the backups: on paper, or in a password manager that does not run on this
        server. Without it nobody can open a backup, not even you.
      </Notice>
    {:else}
      <form {id} class="inside" onsubmit={(event) => confirming.run(event, confirm)}>
        {#if confirming.problem}<Notice look="problem">{confirming.problem}</Notice>{/if}
        <TextField
          label="Restore code"
          hint="From where you wrote it down. Then it counts for every backup from now on."
          autocomplete="off"
          autocapitalize="none"
          spellcheck={false}
          required
          bind:value={typed}
        />
      </form>
    {/if}
  </div>
  {#snippet actions()}
    {#if !code}
      <Button onclick={cancel}>Cancel</Button>
      <Button look="main" busy={making.busy} onclick={make}>Show me the code</Button>
    {:else if !checking}
      <Button onclick={cancel}>Cancel</Button>
      <Button look="main" onclick={() => (checking = true)}>I have it</Button>
    {:else}
      <Button onclick={() => (checking = false)}>Back</Button>
      <Button look="main" type="submit" form={id} busy={confirming.busy}>That is it</Button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .inside {
    display: grid;
    gap: 16px;
  }
</style>
