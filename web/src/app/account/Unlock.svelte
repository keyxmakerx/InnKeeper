<script lang="ts">
  import { onMount } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { chooseRecovery, signOut, unlock, unlockWithPasskey } from "./account.svelte";
  import { type Account, passkeys } from "./api";
  import CodeField from "./CodeField.svelte";
  import Doorstep from "./Doorstep.svelte";
  import ForgotPassword from "./ForgotPassword.svelte";
  import { Sending } from "./form.svelte";
  import { passkeysWork } from "./passkeys";
  import SignOutFailed from "./SignOutFailed.svelte";

  type Props = {
    account: Account;
    /** A passkey signed them in just now, but did not open their stories. */
    unopened?: boolean;
    signOutFailed?: boolean;
    /** The server stopped answering right after they signed in. */
    brokenOff?: boolean;
  };

  let { account, unopened = false, signOutFailed = false, brokenOff = false }: Props = $props();
  let forgot = $state(false);
  let password = $state("");
  let code = $state("");
  /** Shown once it is known that they have one. */
  let passkey = $state(false);
  const wrong = $derived(
    account.authenticator
      ? "That password or that code isn't right. Try again."
      : "That password isn't right. Try again.",
  );
  const sending = new Sending(() => ({ forbidden: wrong }));
  const byPasskey = new Sending({
    forbidden: "This passkey belongs to another account.",
    wrong_unlock: "This passkey can't open your stories. Use another way.",
  });
  const problem = $derived(sending.problem ?? byPasskey.problem);

  onMount(async () => {
    if (unopened || !passkeysWork()) return;
    // If this fails, the password still works.
    if (!account.password) return void (passkey = true);
    passkey = (await passkeys().catch(() => [])).some(({ unlocks }) => unlocks);
  });

  async function withPassword() {
    byPasskey.problem = undefined;
    try {
      await unlock(account, password, code);
    } finally {
      code = "";
    }
  }

  function withPasskey() {
    sending.problem = undefined;
    return unlockWithPasskey(account);
  }
</script>

{#if forgot}
<ForgotPassword email={account.email} onback={() => (forgot = false)} />
{:else}
<Doorstep title="Welcome back">
  <p>
    {unopened
      ? "Your passkey signed you in, but it can't open your stories on this device. Your password can."
      : `Your stories are locked. Your ${account.password ? "password" : "passkey"} opens them again.`}
  </p>
  {#if signOutFailed}
    <SignOutFailed />
  {/if}
  {#if brokenOff && !problem}
    <Notice>You are signed in, but the server stopped answering before your stories were open. Try once more.</Notice>
  {/if}
  <form onsubmit={(event) => sending.run(event, withPassword)}>
    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
    {#if account.password}
      <!-- Shown so that a password manager offers the right password. -->
      <TextField label="Email" type="email" name="email" autocomplete="username" readonly value={account.email} />
      <TextField
        label="Password"
        type="password"
        name="password"
        autocomplete="current-password"
        required
        bind:value={password}
      />
      {#if account.authenticator}<CodeField bind:value={code} />{/if}
    {/if}
    <div class="actions">
      {#if account.password}
        <Button
          look="main"
          icon="key"
          type="submit"
          busy={sending.busy}
          disabled={byPasskey.busy}
        >
          {sending.busy ? "Unlocking…" : "Unlock"}
        </Button>
      {/if}
      {#if passkey}
        <Button
          look={account.password ? "plain" : "main"}
          icon={account.password ? undefined : "key"}
          busy={byPasskey.busy}
          disabled={sending.busy}
          onclick={(event) => byPasskey.run(event, withPasskey)}
        >
          Use a passkey
        </Button>
      {/if}
      {#if unopened}<Button onclick={chooseRecovery}>Use your recovery code</Button>{/if}
      <Button onclick={signOut}>Sign out</Button>
    </div>
    <p class="quiet">If you sign out here, the locked copy of your stories stays on this device.</p>
  </form>
  {#if account.password}
    <div><Button small onclick={() => (forgot = true)}>I forgot my password</Button></div>
  {/if}
</Doorstep>
{/if}

<style>
  .quiet {
    color: var(--mut);
  }
</style>
