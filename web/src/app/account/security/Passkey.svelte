<script lang="ts">
  import { untrack } from "svelte";
  import type { PasskeyInfo } from "../../../protocol/PasskeyInfo";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import { toast } from "../../../ui/toasts.svelte.ts";
  import { orSignedOut } from "../account.svelte";
  import { ApiFailure, removePasskey } from "../api";
  import { Sending } from "../form.svelte";
  import { tryPasskey } from "./change";
  import type { FormProps } from "./form";
  import { proving, Who } from "./proof.svelte";
  import TakeAway from "./TakeAway.svelte";
  import WhoFields from "./WhoFields.svelte";
  import { proofWords } from "./words";

  /** One passkey, unfolded. `onchange` hears that the list is different. */
  let {
    one,
    onchange,
    ...form
  }: FormProps & { one: PasskeyInfo; onchange: () => Promise<void> } = $props();

  const { account, names } = $derived(form);
  const known = $derived(names.of(one.id));
  let name = $state(untrack(() => names.of(one.id)?.name ?? ""));
  let removing = $state(false);
  const who = new Who(untrack(() => form.account));
  const sending = new Sending(() => proofWords(who, account.authenticator));

  const naming = new Sending();
  async function rename() {
    await names.set(one.id, { name: name.trim() });
    toast("The name is saved");
  }

  async function test() {
    const credential = known?.credential;
    if (!credential) return;
    const passkey = { id: one.id, credential };
    const opens = await orSignedOut(() =>
      proving(account, who, (proof) => tryPasskey(account, proof, passkey)),
    );
    if (opens === undefined) return;
    if (!opens) await names.set(one.id, { only_signs_in: true });
    toast(opens ? "Your passkey is ready" : "This passkey can't open your stories");
    await onchange();
  }

  async function remove() {
    await removePasskey(one.id).catch((error: unknown) => {
      // It is gone already. The answer to an earlier try may have been lost.
      if (!(error instanceof ApiFailure) || error.code !== "not_found") throw error;
    });
    await onchange();
  }
</script>

{#if !one.unlocks}
  {#if known?.credential && !known.only_signs_in}
    <form onsubmit={(event) => sending.run(event, test)}>
      {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
      <p>Use it once, to be sure that it opens your stories and does not only sign you in.</p>
      <WhoFields {account} {who} passkey={form.passkey} />
      <div class="actions">
        <Button look="main" icon="key" type="submit" busy={sending.busy}>Try the passkey</Button>
      </div>
    </form>
  {:else}
    <p>
      It signs you in, but you still need your password or your recovery code after it. To let it
      open your stories, remove it here and on your device, and add it again.
    </p>
  {/if}
{/if}
<form onsubmit={(event) => naming.run(event, rename)}>
  {#if naming.problem}<Notice look="problem">{naming.problem}</Notice>{/if}
  <TextField label="Name" maxlength={80} autocomplete="off" bind:value={name} />
  <div class="actions">
    <Button type="submit" busy={naming.busy}>Save name</Button>
    {#if !removing}
      <Button icon="remove" onclick={() => (removing = true)}>Remove this passkey</Button>
    {/if}
  </div>
</form>
{#if removing}
  <TakeAway
    {...form}
    onclose={() => (removing = false)}
    about="It stops working here, and you are signed out on all your other devices. Delete it from your device or password manager as well."
    button="Remove passkey"
    done="The passkey is removed"
    work={remove}
  />
{/if}
