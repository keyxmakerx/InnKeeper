<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Switch from "../../../ui/Switch.svelte";
  import { toast } from "../../../ui/toasts.svelte.ts";
  import { orSignedOut } from "../account.svelte";
  import { ApiFailure, mayHaveWorked } from "../api";
  import CodeCard from "../CodeCard.svelte";
  import { Sending } from "../form.svelte";
  import { type NewCode, newCode } from "./change";
  import type { FormProps } from "./form";
  import { proving, Who } from "./proof.svelte";
  import WhoFields from "./WhoFields.svelte";
  import { proofWords } from "./words";

  let { account, passkey, onclose }: FormProps = $props();

  const who = new Who(untrack(() => account));
  let made = $state.raw<NewCode>();
  let saved = $state(false);
  /** The code was sent, but no answer came. From then on either code may be the right one. */
  let unsure = $state(false);
  let askAgain = $state(false);
  const sending = new Sending(() => ({
    ...proofWords(who, account.authenticator),
    confirm_needed: unsure
      ? "That took too long. Show again that it is you."
      : "That took too long, so the code you just saw does not count. Get another one.",
  }));

  async function make() {
    made = await orSignedOut(() => newCode(account, who));
    who.clear();
  }

  async function save() {
    const next = made;
    if (!next) return;
    try {
      await orSignedOut(async () => {
        await (askAgain ? proving(account, who, next.save) : next.save());
        toast("The new recovery code works from now on");
        onclose();
      });
    } catch (error) {
      if (mayHaveWorked(error)) unsure = true;
      else if (error instanceof ApiFailure && error.code === "confirm_needed") {
        if (unsure) askAgain = true;
        else made = undefined;
        saved = unsure;
      }
      throw error;
    } finally {
      who.clear();
    }
  }
</script>

<form onsubmit={(event) => sending.run(event, made ? save : make)}>
  {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
  {#if made}
    {#if unsure}
      <Notice look="warning" title="Keep both codes for now">
        We could not tell whether the new code counts already. Throw neither away until this has
        worked.
      </Notice>
    {:else}
      <p>Save this code. Your old one works until you press the button below.</p>
    {/if}
    <CodeCard code={made.code} />
    <Switch
      look="box"
      label="I have saved this code"
      hint="It is not shown again."
      required
      bind:checked={saved}
    />
    {#if askAgain}<WhoFields {account} {who} {passkey} />{/if}
    <div class="actions">
      <Button look="main" type="submit" busy={sending.busy}>
        {unsure ? "Try again" : "Use the new code"}
      </Button>
      {#if !unsure}
        <Button disabled={sending.busy} onclick={onclose}>Keep the old one</Button>
      {/if}
    </div>
  {:else}
    <WhoFields {account} {who} {passkey} />
    <div class="actions">
      <Button look="main" type="submit" busy={sending.busy}>
        {sending.busy ? "Making a code…" : "Show me a new code"}
      </Button>
      <Button disabled={sending.busy} onclick={onclose}>Cancel</Button>
    </div>
  {/if}
</form>
