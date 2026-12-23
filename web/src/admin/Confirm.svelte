<script lang="ts">
  import AccountName from "../ui/AccountName.svelte";
  import Button from "../ui/Button.svelte";
  import Dialog from "../ui/Dialog.svelte";
  import Notice from "../ui/Notice.svelte";
  import TextField from "../ui/TextField.svelte";
  import * as api from "./api";
  import CodeField from "./CodeField.svelte";
  import { desk } from "./desk.svelte";
  import { Sending } from "./form.svelte";
  import { passkeysWork } from "./passkey";
  import { NO_MATCH, WRONG_PASSKEY } from "./words";

  let password = $state("");
  let totp = $state("");
  const id = $props.id();
  const sending = new Sending({ forbidden: NO_MATCH, bad_request: NO_MATCH });

  const byPasskey = new Sending({ forbidden: WRONG_PASSKEY, not_found: WRONG_PASSKEY });
  let hasPasskey = $state(false);

  // Offered only to someone who has one. Without an answer the password does.
  $effect(() => {
    if (!desk.asking || !passkeysWork) return;
    api.passkeys().then(
      (all) => (hasPasskey = all.length > 0),
      () => (hasPasskey = false),
    );
  });

  async function confirmWithPasskey() {
    await api.confirmWithPasskey();
    desk.asking?.answer(true);
  }

  async function confirm() {
    try {
      await api.confirm({ password, totp });
      desk.asking?.answer(true);
      password = "";
    } finally {
      totp = "";
    }
  }
</script>

<!-- Asked before a risky change, unless the person proved themselves within the
     last ten minutes. -->
<Dialog
  title="Is it you?"
  open={desk.asking !== undefined}
  onclose={() => {
    password = totp = "";
    sending.problem = byPasskey.problem = undefined;
    desk.asking?.answer(false);
  }}
>
  <form {id} onsubmit={(event) => sending.run(event, confirm)}>
    {#if hasPasskey}
      <p>This change needs your passkey, or your password and a new code.</p>
      {#if byPasskey.problem}<Notice look="problem">{byPasskey.problem}</Notice>{/if}
      <div>
        <Button
          icon="key"
          busy={byPasskey.busy}
          onclick={() => byPasskey.run(undefined, confirmWithPasskey)}>Use a passkey</Button
        >
      </div>
    {:else}
      <p>This change needs your password and a new code.</p>
    {/if}
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    {#if desk.place.at === "desk"}<AccountName email={desk.place.account.email} />{/if}
    <TextField
      label="Password"
      type="password"
      name="password"
      autocomplete="current-password"
      required
      bind:value={password}
    />
    <CodeField bind:value={totp} />
  </form>
  {#snippet actions()}
    <Button onclick={() => desk.asking?.answer(false)}>Cancel</Button>
    <Button look="main" type="submit" form={id} busy={sending.busy}>Continue</Button>
  {/snippet}
</Dialog>

<style>
  form {
    display: grid;
    gap: 18px;
  }
</style>
