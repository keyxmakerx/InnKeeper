<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { requestReset } from "./api";
  import Doorstep from "./Doorstep.svelte";
  import { Sending } from "./form.svelte";

  type Props = {
    /** What they typed so far. */
    email: string;
    onback: () => void;
  };

  let { email: typed, onback }: Props = $props();
  let email = $state(untrack(() => typed));
  let sent = $state(false);
  const sending = new Sending({
    not_found:
      "This server can't send email, so your password can't be reset. A passkey still signs you in.",
  });

  async function send() {
    await requestReset(email);
    sent = true;
  }
</script>

<Doorstep title={sent ? "Look in your mailbox" : "Forgot your password?"}>
  {#if sent}
    <p>
      If <b>{email}</b> has an account here with a confirmed address, a link is on its way. It works
      once, for 30 minutes.
    </p>
    <p>Nothing after a few minutes? Look among the junk, or try another address.</p>
    <div class="actions"><Button look="main" icon="back" onclick={onback}>Back</Button></div>
  {:else}
    <p>We can send a link that lets you choose a new one.</p>
    <Notice look="warning" title="A new password does not open your old stories">
      For that you need your recovery code, a passkey or the password you had before. Nobody here can
      open them for you.
    </Notice>
    <form onsubmit={(event) => sending.run(event, send)}>
      {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
      <TextField label="Email" type="email" name="email" autocomplete="username" required bind:value={email} />
      <div class="actions">
        <Button look="main" type="submit" busy={sending.busy}>Send me a link</Button>
        <Button icon="back" disabled={sending.busy} onclick={onback}>Back</Button>
      </div>
    </form>
  {/if}
</Doorstep>

<style>
  b {
    overflow-wrap: anywhere;
  }
</style>
