<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import type { Inside } from "../shell/screens";
  import { followed, putAside } from "./link.svelte";
  import Receive from "./Receive.svelte";

  let { data }: Inside = $props();
</script>

<!-- What a private link leads to, in place of the screen that was there. -->
{#if followed.broken}
  <div class="broken">
    <h1>This link is not whole</h1>
    <p>A part of it is missing or was changed on the way. Ask for it again, or copy all of it.</p>
    <div><Button look="main" onclick={putAside}>Close</Button></div>
  </div>
{:else}
  {#key followed.secret ?? followed.kept}
    <Receive {data} secret={followed.secret} kept={followed.kept} onclose={putAside} />
  {/key}
{/if}

<style>
  .broken {
    display: grid;
    gap: 16px;
    max-width: 62ch;
  }
</style>
