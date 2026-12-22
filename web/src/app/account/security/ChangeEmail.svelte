<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import { orSignedOut } from "../account.svelte";
  import { sendEmailLink } from "../api";
  import { Sending } from "../form.svelte";
  import type { FormProps } from "./form";
  import { proving, Who } from "./proof.svelte";
  import WhoFields from "./WhoFields.svelte";
  import { proofWords } from "./words";

  let { account, passkey, onclose }: FormProps = $props();

  let email = $state(untrack(() => (account.emailConfirmed ? "" : account.email)));
  let sent = $state<string>();
  let asked = $state(false);
  const who = new Who(untrack(() => account));
  const sending = new Sending(() => ({
    ...proofWords(who, account.authenticator),
    // The passkey was asked for by then, so it is the mail that is missing.
    ...(asked && { not_found: "This server can't send email. Whoever runs it can set that up." }),
    bad_request: "The server did not accept this address. Check it for typing mistakes.",
  }));

  async function send() {
    asked = false;
    await orSignedOut(() =>
      proving(account, who, async () => {
        asked = true;
        await sendEmailLink(email);
        sent = email;
      }),
    );
    who.clear();
  }
</script>

{#if sent}
  <p role="status">
    A link is on its way to <b>{sent}</b>. Open it in this browser within a day.
    {#if sent !== account.email}Until then, {account.email} stays your address.{/if}
    If nothing comes, look among the junk, or the address may belong to another account here.
  </p>
  <div class="done"><Button onclick={onclose}>Close</Button></div>
{:else}
  <form onsubmit={(event) => sending.run(event, send)}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    <p>You sign in with this address, and links to reset your password go there.</p>
    <TextField
      label={account.emailConfirmed ? "New address" : "Address"}
      type="email"
      autocomplete="email"
      required
      bind:value={email}
    />
    <WhoFields {account} {who} {passkey} />
    <div class="actions">
      <Button look="main" type="submit" busy={sending.busy}>Send a link to confirm it</Button>
      <Button disabled={sending.busy} onclick={onclose}>Cancel</Button>
    </div>
  </form>
{/if}

<style>
  b {
    overflow-wrap: anywhere;
  }
  .done {
    margin-top: 14px;
  }
</style>
