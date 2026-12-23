<script lang="ts">
  import type { UserInfo } from "../../protocol/UserInfo";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import * as api from "../api";
  import Command from "../Command.svelte";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";

  /** Makes a link with which somebody sets a new password. */
  let { user, onclose }: { user: UserInfo; onclose: () => void } = $props();

  let link = $state<string>();
  /** The question for proof is a dialog too, so this one goes away meanwhile. */
  let open = $state(true);
  const sending = new Sending({
    conflict:
      "They have switched such links off in their settings, so nobody can make one. A passkey still signs them in.",
  });

  async function make() {
    open = false;
    try {
      link = (await desk.call(() => api.makeResetLink(user.id)))?.link;
    } finally {
      open = true;
    }
  }
</script>

<!-- The link is shown once, so a press beside the dialog must not close it. -->
<Dialog
  title={link ? "Send this link" : "A link for a new password"}
  {open}
  dismissable={!link}
  onclose={() => {
    if (open) onclose();
  }}
>
  <div class="inside">
    {#if link}
      <p>It works once, for a day. You cannot see it again after you close this.</p>
      <Command text={link} what="Copy the link" />
      <p>
        Whoever has it gets into the account of <b>{user.email}</b>, so send it in a way that only they
        can read.
      </p>
    {:else}
      {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
      <p>
        Whoever opens it chooses a new password for <b>{user.email}</b> and is signed in. So make one
        only if you are sure that it is them who asks.
      </p>
      <ul>
        <li>
          It does not open their stories. For that they need their recovery code, a passkey or the
          password from before. You cannot open them either.
        </li>
        <li>Somebody who has only used a passkey so far gets a password beside it.</li>
        {#if user.authenticator}
          <li>
            It asks for a code from their phone. If they lost that too, take the codes away first.
          </li>
        {/if}
        <li>They see a notice about it, and so do the other admins. A new link ends the one before.</li>
      </ul>
    {/if}
  </div>
  {#snippet actions()}
    {#if link}
      <Button look="main" onclick={onclose}>Done</Button>
    {:else}
      <Button onclick={onclose}>Cancel</Button>
      <Button look="main" busy={sending.busy} onclick={() => sending.run(undefined, make)}>Make the link</Button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .inside {
    display: grid;
    gap: 16px;
  }
  ul {
    display: grid;
    gap: 8px;
    margin: 0;
    padding-left: 20px;
    list-style: disc;
  }
  b {
    overflow-wrap: anywhere;
  }
</style>
