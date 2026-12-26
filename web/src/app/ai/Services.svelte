<script lang="ts">
  import { onDestroy } from "svelte";
  import WayBack from "../../ui/WayBack.svelte";
  import { sessionEnded } from "../account";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import AiPage from "./AiPage.svelte";
  import { Models } from "./mine.svelte";
  import { Uses } from "./uses.svelte";

  let { data }: Inside = $props();

  // The app opens one store, and this screen goes when that closes.
  // svelte-ignore state_referenced_locally
  const models = new Models(data);
  // svelte-ignore state_referenced_locally
  const uses = new Uses(data);
  onDestroy(() => {
    models.close();
    uses.close();
  });

  $effect(() => {
    if (models.offerProblem === "signed_out") void sessionEnded();
  });
</script>

{#if !models.closed}
  <div><WayBack label="Settings" href={address.settings} /></div>
  <AiPage {models} {uses} />
{/if}
