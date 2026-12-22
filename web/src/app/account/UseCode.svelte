<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { signOut, unlockWithCode } from "./account.svelte";
  import Doorstep from "./Doorstep.svelte";
  import { Sending } from "./form.svelte";
  import SignOutFailed from "./SignOutFailed.svelte";

  let { signOutFailed = false }: { signOutFailed?: boolean } = $props();

  let code = $state("");
  const sending = new Sending();
</script>

<Doorstep title="Use your recovery code">
  <p>
    Your password signs you in, but it does not open your stories. The recovery code you saved
    when you joined does.
  </p>
  {#if signOutFailed}<SignOutFailed />{/if}
  <form onsubmit={(event) => sending.run(event, () => unlockWithCode(code))}>
    {#if sending.problem}<Notice look="problem">{sending.problem}</Notice>{/if}
    <TextField
      label="Recovery code"
      hint="Capital letters and dashes don't matter."
      autocomplete="off"
      autocapitalize="characters"
      spellcheck="false"
      required
      bind:value={code}
    />
    <div class="actions">
      <Button look="main" icon="key" type="submit" busy={sending.busy}>
        {sending.busy ? "Unlocking…" : "Unlock"}
      </Button>
      <Button onclick={signOut}>Sign out</Button>
    </div>
  </form>
</Doorstep>
