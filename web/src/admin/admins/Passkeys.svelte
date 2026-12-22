<script lang="ts">
  import { onMount } from "svelte";
  import type { AdminPasskeyInfo } from "../../protocol/AdminPasskeyInfo";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import * as api from "../api";
  import { desk } from "../desk.svelte";
  import { Sending } from "../form.svelte";
  import { passkeysWork } from "../passkey";
  import Rows from "../Rows.svelte";
  import { day } from "../words";

  let passkeys = $state.raw<AdminPasskeyInfo[]>();
  let removing = $state.raw<AdminPasskeyInfo>();
  const loading = new Sending();
  const adding = new Sending({
    not_found:
      "Passkeys need an address with a name. They do not work when these pages are opened by numbers, such as 192.168.1.5.",
    conflict: "This passkey is already in use here.",
    too_large: "You have 20 passkeys, which is the most. Remove one first.",
  });
  const remove = new Sending({ not_found: "This passkey is already gone." });

  const load = () =>
    loading.run(undefined, () => desk.call(async () => void (passkeys = await api.passkeys())));
  onMount(load);

  async function add() {
    const added = await adding.run(undefined, async () => {
      const made = await desk.call(async () => (await api.addPasskey(), true));
      if (made) toast("Passkey added. You can sign in with it from now on.");
    });
    if (added) await load();
  }

  /** Closed first, because the question for proof is a dialog too. */
  async function removeIt() {
    const which = removing;
    removing = undefined;
    if (!which) return;
    const worked = await remove.run(undefined, async () => {
      const gone = await desk.call(async () => (await api.removePasskey(which.id), true));
      if (gone) toast("Passkey removed. Your other sessions have ended.");
    });
    if (worked) await load();
  }
</script>

<section aria-labelledby="passkeys">
  <h2 id="passkeys">Your passkeys</h2>
  <p>
    A passkey signs you in with your fingerprint, face or PIN, in place of your password and a code.
    Those keep working too.
  </p>
  {#if loading.problem}<Notice look="problem">{loading.problem}</Notice>{/if}
  {#if remove.problem}<Notice look="problem">{remove.problem}</Notice>{/if}
  {#if passkeys?.length}
    <Rows label="Your passkeys" items={passkeys}>
      {#snippet row(passkey)}
        <span>Added {day(passkey.created_at)}</span>
        <span class="when">
          {passkey.last_used_at === null ? "Not used yet" : `Last used ${day(passkey.last_used_at)}`}
        </span>
        <Button
          small
          look="danger"
          aria-label="Remove the passkey added {day(passkey.created_at)}"
          busy={remove.busy}
          onclick={() => (removing = passkey)}>Remove</Button
        >
      {/snippet}
    </Rows>
  {/if}
  {#if adding.problem}<Notice look="problem">{adding.problem}</Notice>{/if}
  <div>
    {#if passkeysWork}
      <Button icon="key" busy={adding.busy} onclick={add}>Add a passkey</Button>
    {:else}
      <p>This browser is too old for passkeys, or the page is not opened over https.</p>
    {/if}
  </div>
</section>

<Dialog
  title="Remove this passkey?"
  open={removing !== undefined}
  onclose={() => (removing = undefined)}
>
  <p>
    It no longer signs you in, and your other sessions end. Your device may go on listing it until
    you delete it there too.
  </p>
  {#snippet actions()}
    <Button onclick={() => (removing = undefined)}>Keep</Button>
    <Button look="danger" onclick={removeIt}>Remove</Button>
  {/snippet}
</Dialog>

<style>
  section {
    display: grid;
    gap: 14px;
  }
</style>
