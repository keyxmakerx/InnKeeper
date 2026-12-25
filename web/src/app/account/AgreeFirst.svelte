<script lang="ts">
  import { onMount, untrack } from "svelte";
  import Agree from "../../ui/Agree.svelte";
  import Button from "../../ui/Button.svelte";
  import { Data } from "../data";
  import { accountChanged, orSignedOut, signOut } from "./account.svelte";
  import { type Account, agree, passkeys } from "./api";
  import Doorstep from "./Doorstep.svelte";
  import { Sending } from "./form.svelte";
  import { passkeysWork } from "./passkeys";
  import DeleteAccount from "./security/DeleteAccount.svelte";

  /** For an account from before there were terms, or from before they changed. */
  let { account }: { account: Account } = $props();
  let deleting = $state(false);
  let passkey = $state(false);
  const sending = new Sending();

  // Read now, because deleting the account takes this page and its props away.
  const user = untrack(() => account.user);
  const data = { forget: () => Data.forgetFor(user) };

  onMount(async () => {
    // If this fails, the password still works.
    passkey = passkeysWork() && (await passkeys().catch(() => [])).some(({ unlocks }) => unlocks);
  });

  const yes = () =>
    orSignedOut(async () => {
      await agree();
      await accountChanged();
    });
</script>

{#if deleting}
  <Doorstep title="Delete my account">
    <DeleteAccount
      {account}
      {passkey}
      {data}
      onclose={() => (deleting = false)}
    />
    <div class="actions"><Button icon="back" onclick={() => (deleting = false)}>Back</Button></div>
  </Doorstep>
{:else}
  <Doorstep title="Before you go on">
    <p>
      This server asks everybody to read and agree to these terms once. Your stories are still here,
      and open as soon as you agree.
    </p>
    <Agree
      label="Agree and go on"
      busy={sending.busy}
      problem={sending.problem}
      onagree={(event) => sending.run(event, yes)}
    >
      <Button disabled={sending.busy} onclick={signOut}>Sign out</Button>
      <Button disabled={sending.busy} onclick={() => (deleting = true)}>Delete my account</Button>
    </Agree>
  </Doorstep>
{/if}
