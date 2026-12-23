<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import type { Account } from "./api";
  import { askedToConfirm, noteAsked } from "./known";

  /** Said once in each browser. Whoever joined before the server could send email was
      never asked to confirm their address. */
  let { account, security }: { account: Account; security: string } = $props();
  let done = $state(untrack(() => askedToConfirm(account.user)));
  const wanted = $derived(account.sendsEmail && account.emailReset && !account.emailConfirmed);

  function read() {
    done = true;
    noteAsked(account.user);
  }
</script>

{#if wanted && !done}
  <Notice title="Your email address is not confirmed yet">
    <p>
      If you forget your password, this server can send a link for a new one to <b>{account.email}</b>,
      but only once you have confirmed that it is yours. Under “Email” in the security settings you can
      ask for a link that does it.
    </p>
    <div>
      <Button small href={security} onclick={read}>Security settings</Button>
      <Button small onclick={read}>Not now</Button>
    </div>
  </Notice>
{/if}

<style>
  b {
    overflow-wrap: anywhere;
  }
  div {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 10px;
  }
</style>
