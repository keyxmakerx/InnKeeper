<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../../../ui/Button.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import { toast } from "../../../ui/toasts.svelte.ts";
  import { orSignedOut } from "../account.svelte";
  import { Sending } from "../form.svelte";
  import type { FormProps } from "./form";
  import { proving, Who } from "./proof.svelte";
  import WhoFields from "./WhoFields.svelte";
  import { proofWords } from "./words";

  type Props = FormProps & {
    /** What happens, in a sentence or two. */
    about: string;
    button: string;
    look?: "main" | "danger";
    done: string;
    work: () => Promise<unknown>;
  };

  /** For one step that only needs to know who is there, such as removing a passkey. */
  let { account, passkey, onclose, about, button, look = "danger", done, work }: Props = $props();

  const who = new Who(untrack(() => account));
  const sending = new Sending(() => ({
    ...proofWords(who, account.authenticator),
    conflict: "This is the last way to open your stories, besides your recovery code. Add another first.",
  }));

  async function go() {
    // The work can change what these words are made from.
    const said = done;
    await orSignedOut(async () => {
      await proving(account, who, work);
      toast(said);
      onclose();
    });
  }
</script>

<form onsubmit={(event) => sending.run(event, go)}>
  {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
  <p>{about}</p>
  <WhoFields {account} {who} {passkey} />
  <div class="actions">
    <Button {look} type="submit" busy={sending.busy}>{button}</Button>
    <Button disabled={sending.busy} onclick={onclose}>Cancel</Button>
  </div>
</form>
