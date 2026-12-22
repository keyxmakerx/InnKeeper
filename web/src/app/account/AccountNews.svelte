<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { accountChanged, here } from "./account.svelte";
  import { type Account, readNotices } from "./api";
  import { said } from "./notices";
  import { when } from "./security/when";

  /** What happened to the account since they last looked. */
  let { account, security }: { account: Account; security: string } = $props();
  let busy = $state(false);

  const last = $derived(account.notices.at(-1)?.id);
  const silent = $derived(here.place.at === "open" && here.place.passwordOpensNothing);

  async function read() {
    if (last === undefined) return;
    busy = true;
    // If it fails, they are shown again.
    await readNotices(last).then(accountChanged, () => {});
    busy = false;
  }
</script>

{#if silent}
  <Notice look="warning" title="Your password does not open your stories yet">
    Sign out and in again, and use your recovery code once more right after. Then it does.
  </Notice>
{/if}
{#if account.notices.length > 0}
  <Notice look="warning" title="Something changed in your account">
    <ul>
      {#each account.notices as one (one.id)}
        <li>{said[one.kind]} <span>({when(one.at)})</span></li>
      {/each}
    </ul>
    <Button small {busy} onclick={read}>I have read this</Button>
    <a href={security}>Security settings</a>
  </Notice>
{/if}

<style>
  ul {
    display: grid;
    gap: 8px;
    margin: 0 0 10px;
    padding: 0;
    list-style: none;
  }
  span {
    white-space: nowrap;
  }
</style>
