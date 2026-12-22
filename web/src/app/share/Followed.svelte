<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import type { Inside } from "../shell/screens";
  import { followed } from "./link.svelte";
  import Receive from "./Receive.svelte";

  let { data }: Inside = $props();
</script>

<!-- Asks about a private link that was followed, on whatever screen it finds. -->
{#if followed.secret}
  {#key followed.secret}
    <Receive {data} secret={followed.secret} onclose={() => (followed.secret = undefined)} />
  {/key}
{:else if followed.broken}
  <Dialog open title="This link is not whole" onclose={() => (followed.broken = false)}>
    <p>A part of it is missing or was changed on the way. Ask for it again, or copy all of it.</p>
    {#snippet actions()}
      <Button look="main" onclick={() => (followed.broken = false)}>Close</Button>
    {/snippet}
  </Dialog>
{/if}
