<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import type { Account } from "../api";
  import CodeField from "../CodeField.svelte";
  import type { Who } from "./proof.svelte";

  type Props = {
    account: Account;
    who: Who;
    /** Whether they have a passkey that this browser can use. */
    passkey: boolean;
  };

  /** Asks who is there: the password, with a code if the account wants one, or a passkey. */
  let { account, who, passkey }: Props = $props();
</script>

{#if who.by === "password"}
  <!-- The address is there so that a password manager offers the right password. -->
  <div hidden>
    <input type="email" autocomplete="username" readonly tabindex="-1" value={account.email} />
  </div>
  <TextField
    label="Your password now"
    type="password"
    autocomplete="current-password"
    required
    bind:value={who.password}
  />
  {#if account.authenticator}<CodeField bind:value={who.code} />{/if}
  {#if passkey}
    <div>
      <Button
        small
        icon="key"
        onclick={() => {
          who.clear();
          who.by = "passkey";
        }}
      >
        Use a passkey instead
      </Button>
    </div>
  {/if}
{:else}
  <p>Your device asks for your passkey when you go on.</p>
  {#if account.password}
    <div>
      <Button small onclick={() => (who.by = "password")}>Use your password instead</Button>
    </div>
  {/if}
{/if}
