<script lang="ts">
  import { onMount } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Row from "../../ui/Row.svelte";
  import TextField from "../../ui/TextField.svelte";
  import type { PasswordKeys, WrappedCopy } from "../vault";
  import {
    oldPasswordCopies,
    signOut,
    unlockWithCode,
    unlockWithOldPassword,
    unlockWithPasskey,
  } from "./account.svelte";
  import { type Account, passkeys } from "./api";
  import Doorstep from "./Doorstep.svelte";
  import { Sending } from "./form.svelte";
  import { passkeysWork } from "./passkeys";
  import SignOutFailed from "./SignOutFailed.svelte";
  import StartFresh from "./StartFresh.svelte";

  type Props = {
    account: Account;
    copies: WrappedCopy[];
    /** They signed in with it, and it opens nothing yet. */
    password?: PasswordKeys;
    signOutFailed?: boolean;
  };

  let { account, copies, password, signOutFailed = false }: Props = $props();

  /** What is unfolded. */
  let way = $state<"code" | "password" | "fresh" | undefined>("code");
  let code = $state("");
  let old = $state("");
  let passkey = $state(false);
  const sending = new Sending();
  const byOld = new Sending({ wrong_unlock: "That is not the password that opens your stories." });
  const byPasskey = new Sending({
    forbidden: "This passkey belongs to another account.",
    wrong_unlock: "This passkey can't open your stories. Use another way.",
  });
  const busy = $derived(sending.busy || byOld.busy || byPasskey.busy);
  const hasOld = $derived(password !== undefined && oldPasswordCopies({ account, copies }).length > 0);

  onMount(async () => {
    // If this fails, the other ways still work.
    if (password && passkeysWork()) {
      passkey = (await passkeys().catch(() => [])).some(({ unlocks }) => unlocks);
    }
  });

  const unfold = (one: typeof way) => (yes: boolean) => {
    if (yes) way = one;
    else if (way === one) way = undefined;
  };
</script>

<Doorstep title="Open your stories">
  <p>
    You are signed in as <b class="who">{account.email}</b>, but your stories are still locked.
    {#if password}
      Your password does not open them. Use one of these once, and from then on it does.
    {/if}
  </p>
  {#if signOutFailed}<SignOutFailed />{/if}
  <div>
    <Row icon="scroll" title="Recovery code" bind:open={() => way === "code", unfold("code")}>
      <form onsubmit={(event) => sending.run(event, () => unlockWithCode(code))}>
        {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
        <TextField
          label="Your recovery code"
          hint="Capital letters and dashes don't matter."
          notLogin
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          required
          bind:value={code}
        />
        <div class="actions">
          <Button look="main" icon="key" type="submit" busy={sending.busy} disabled={busy}>
            {sending.busy ? "Unlocking…" : "Unlock"}
          </Button>
        </div>
      </form>
    </Row>
    {#if hasOld}
      <Row
        icon="lock"
        title="The password from before"
        bind:open={() => way === "password", unfold("password")}
      >
        <form onsubmit={(event) => byOld.run(event, () => unlockWithOldPassword(old))}>
          {#if byOld.problem}<Notice look="problem">{byOld.problem}</Notice>{/if}
          <!-- Or a password manager would save the old one as the new one. -->
          <TextField
            label="Password from before"
            type="password"
            notLogin
            autocomplete="new-password"
            required
            bind:value={old}
          />
          <div class="actions">
            <Button look="main" icon="key" type="submit" busy={byOld.busy} disabled={busy}>
              {byOld.busy ? "Unlocking…" : "Unlock"}
            </Button>
          </div>
        </form>
      </Row>
    {/if}
    <Row
      icon="warning"
      title="I have none of these"
      bind:open={() => way === "fresh", unfold("fresh")}
    >
      <StartFresh {account} {password} />
    </Row>
  </div>
  {#if byPasskey.problem}<Notice look="problem">{byPasskey.problem}</Notice>{/if}
  <div class="actions">
    {#if passkey}
      <Button
        icon="key"
        busy={byPasskey.busy}
        disabled={busy}
        onclick={(event) => byPasskey.run(event, () => unlockWithPasskey(account))}
      >
        Use a passkey
      </Button>
    {/if}
    <Button onclick={signOut}>Sign out</Button>
  </div>
</Doorstep>

<style>
  .who {
    overflow-wrap: anywhere;
  }
</style>
