<script lang="ts">
  import { untrack } from "svelte";
  import type { PasskeyInfo } from "../../../protocol/PasskeyInfo";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import { toast } from "../../../ui/toasts.svelte.ts";
  import { accountChanged, orSignedOut, passwordOpens } from "../account.svelte";
  import { Sending } from "../form.svelte";
  import NewPassword from "../NewPassword.svelte";
  import { changePassword, Unsure } from "./change";
  import type { FormProps } from "./form";
  import { Who } from "./proof.svelte";
  import WhoFields from "./WhoFields.svelte";
  import { proofWords } from "./words";

  let { account, passkey, keys, onclose }: FormProps & { keys: readonly PasskeyInfo[] } = $props();

  /** They have only passkeys so far. */
  const first = untrack(() => !account.password);
  const who = new Who(untrack(() => account));
  let next = $state("");
  let unsure = $state(false);
  const sending = new Sending(() => proofWords(who, account.authenticator));

  async function change() {
    await orSignedOut(async () => {
      try {
        await changePassword(account, who, next);
      } catch (error) {
        unsure = error instanceof Unsure;
        if (unsure) return;
        throw error;
      }
      passwordOpens();
      toast(first ? "Your password is set" : "Your password is changed");
      if (first) await accountChanged().catch(() => {});
      onclose();
    });
  }
</script>

{#if unsure}
  <Notice look="warning" title="Your password may already be changed">
    The server did not answer. Sign out and sign in again, first with the new password. If that is
    refused, the one from before still counts.
  </Notice>
{/if}
<form onsubmit={(event) => sending.run(event, change)}>
  {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
  <WhoFields {account} {who} {passkey} />
  <NewPassword label="New password" personal={[account.email]} bind:value={next} />
  <p>
    This signs you out on all your other devices. Your recovery code stays the same.
  </p>
  {#if keys.length > 0}
    <p>
      {keys.length === 1 ? "Your passkey keeps" : `Your ${keys.length} passkeys keep`} working too.
      If somebody else was in your account, look at the list and remove what you don't know.
    </p>
  {/if}
  <div class="actions">
    <Button look="main" type="submit" busy={sending.busy}>
      {#if first}
        {sending.busy ? "Setting…" : "Set password"}
      {:else}
        {sending.busy ? "Changing…" : "Change password"}
      {/if}
    </Button>
    <Button disabled={sending.busy} onclick={onclose}>Cancel</Button>
  </div>
</form>
