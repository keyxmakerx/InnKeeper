<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { signOut, unlock } from "./account.svelte";
  import type { Account } from "./api";
  import Doorstep from "./Doorstep.svelte";
  import { Sending } from "./form.svelte";
  import { FORGOT } from "./words";

  type Props = { account: Account; signOutFailed?: boolean };

  let { account, signOutFailed = false }: Props = $props();
  let password = $state("");
  const sending = new Sending({ forbidden: "That password isn't right. Try again." });
</script>

<Doorstep title="Welcome back">
  <p>Your stories are locked. Your password opens them again.</p>
  {#if signOutFailed}
    <Notice look="warning" title="You are still signed in">
      The server did not answer, so signing out did not work. Your stories are locked on this
      device. Try again in a moment.
    </Notice>
  {/if}
  <form onsubmit={(event) => sending.run(event, () => unlock(account, password))}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    <!-- Shown so that a password manager offers the right password. -->
    <TextField label="Email" type="email" autocomplete="username" readonly value={account.email} />
    <TextField
      label="Password"
      type="password"
      autocomplete="current-password"
      required
      bind:value={password}
    />
    <div class="actions">
      <Button look="main" icon="key" type="submit" busy={sending.busy}>
        {sending.busy ? "Unlocking…" : "Unlock"}
      </Button>
      <Button onclick={signOut}>Sign out</Button>
    </div>
  </form>
  <p class="quiet">{FORGOT}</p>
</Doorstep>

<style>
  .quiet {
    color: var(--mut);
  }
</style>
