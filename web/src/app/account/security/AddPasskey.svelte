<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import { toast } from "../../../ui/toasts.svelte.ts";
  import { orSignedOut } from "../account.svelte";
  import { Sending } from "../form.svelte";
  import { type NewPasskey, newPasskey } from "./change";
  import type { FormProps } from "./form";
  import { deviceName } from "./names.svelte";
  import { Who } from "./proof.svelte";
  import WhoFields from "./WhoFields.svelte";
  import { proofWords } from "./words";

  /** `onadded` hears about every change to the list. */
  let { account, passkey, names, onclose, onadded }: FormProps & { onadded: () => void } = $props();

  const who = new Who(untrack(() => account));
  let made = $state.raw<NewPasskey>();
  let onlySignsIn = $state(false);
  let gone = false;
  const sending = new Sending(() => ({
    ...proofWords(who, account.authenticator),
    too_large: "You have as many passkeys as an account can hold. Remove one first.",
    ...(made && { confirm_needed: "That took too long. Remove this passkey and add it again." }),
  }));

  // Holds what can unlock, until the passkey has been tried.
  onDestroy(() => {
    gone = true;
    made?.drop();
  });

  async function make() {
    const next = await orSignedOut(() => newPasskey(account, who));
    who.clear();
    if (!next) return;
    // Known by this name, and by the id that lets it be tried later on.
    const { id, credential } = next;
    const name = `Passkey made with ${deviceName()}`;
    await names.set(id, { name, credential }).catch(() => {});
    if (gone) return next.drop();
    made = next;
    onadded();
  }

  async function test() {
    const opens = await orSignedOut(async () => made?.test());
    if (opens === undefined) return;
    onadded();
    if (!opens) {
      if (made) await names.set(made.id, { only_signs_in: true }).catch(() => {});
      onlySignsIn = true;
      return;
    }
    toast("Your passkey is ready");
    onclose();
  }
</script>

{#if onlySignsIn}
  <Notice>
    This passkey signs you in, but it can't open your stories. After it, you still need your
    password or your recovery code. A passkey from another device or password manager may do both.
  </Notice>
  <div><Button onclick={onclose}>Done</Button></div>
{:else}
  <form onsubmit={(event) => sending.run(event, made ? test : make)}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    {#if made}
      <p>
        Your passkey is made. Use it once now, so that we know it opens your stories and not only
        signs you in.
      </p>
      <div class="actions">
        <Button look="main" icon="key" type="submit" busy={sending.busy}>Try the passkey</Button>
        <Button disabled={sending.busy} onclick={onclose}>Later</Button>
      </div>
    {:else}
      <WhoFields {account} {who} {passkey} />
      <div class="actions">
        <Button look="main" type="submit" busy={sending.busy}>
          {sending.busy ? "Waiting for your device…" : "Make a passkey"}
        </Button>
        <Button disabled={sending.busy} onclick={onclose}>Cancel</Button>
      </div>
    {/if}
  </form>
{/if}
