<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { acceptVault, signOut } from "./account.svelte";
  import Doorstep from "./Doorstep.svelte";
  import SignOutFailed from "./SignOutFailed.svelte";

  let { signOutFailed = false }: { signOutFailed?: boolean } = $props();
</script>

<Doorstep title="Your account has changed">
  {#if signOutFailed}<SignOutFailed />{/if}
  <Notice look="warning">
    The lock on your stories is not the one this device knows. That is normal only if you chose
    to start fresh or changed your lock on another device.
  </Notice>
  <p>
    If you did not, sign out, write nothing here and ask whoever runs this server whether it was
    put back from an old backup.
  </p>
  <div class="actions">
    <Button look="main" onclick={signOut}>Sign out</Button>
    <Button onclick={acceptVault}>I did that</Button>
  </div>
</Doorstep>
