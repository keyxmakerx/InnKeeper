<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import type { Data, Problem } from "../data";
  import { address } from "./address";

  type Props = {
    data: Data;
    problem: Problem | null;
    /** How many things were changed in two places and wait for the person. */
    clashes?: number;
  };
  let { data, problem, clashes = 0 }: Props = $props();
  let sending = $state(false);

  async function resend() {
    sending = true;
    // If it fails, `problem` says so again.
    await data.resend().catch(() => {});
    sending = false;
  }
</script>

{#if problem === "restored"}
  <Notice look="warning" title="The server went back to an older backup">
    <p>This device still has your newer stories. Nothing is sent or fetched until you decide.</p>
    <Button small busy={sending} onclick={resend}>Send my stories again</Button>
  </Notice>
{:else if problem === "storage_full"}
  <Notice look="warning" title="Your space on this server is full">
    New changes stay on this device only. Delete something, or ask whoever runs this server for
    more room.
  </Notice>
{:else if problem === "offline"}
  <Notice>No connection. Your changes stay on this device and are sent later.</Notice>
{:else if problem && problem !== "closed" && problem !== "unauthorized"}
  <Notice look="warning">
    Your changes are not reaching the server. They stay on this device, and InnKeeper keeps trying.
  </Notice>
{/if}

{#if clashes > 0}
  <Notice
    look="warning"
    title="{clashes === 1 ? 'One thing was' : `${clashes} things were`} changed in two places"
  >
    <p>You can go on. Nothing is lost until you choose what stays.</p>
    <Button small href={address.changed}>Choose</Button>
  </Notice>
{/if}

<style>
  p {
    margin-bottom: 8px;
  }
</style>
